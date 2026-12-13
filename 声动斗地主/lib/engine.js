const SUITS = ['spade', 'heart', 'club', 'diamond'];
const LABELS = {
  single: '单张', pair: '对子', triple: '三张',
  triple_single: '三带一', triple_pair: '三带一对',
  straight: '顺子', pair_straight: '连对', airplane: '飞机',
  airplane_single: '飞机带单', airplane_pair: '飞机带对',
  four_two_single: '四带二单', four_two_pair: '四带二对',
  bomb: '炸弹', rocket: '王炸',
};
const RANK_LABELS = ['三', '四', '五', '六', '七', '八', '九', '十', 'J', 'Q', 'K', 'A', '二', '小王', '大王'];

export function rankLabel(rank) {
  if (!Number.isInteger(rank) || rank < 3 || rank > 17) throw new Error('牌点必须为三到大王');
  return RANK_LABELS[rank - 3];
}

function compareCards(a, b) {
  return a.rank - b.rank || SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
}

function validCards(cards) {
  if (!Array.isArray(cards) || cards.length > 54) return false;
  const ids = new Set();
  const faces = new Set();
  for (const card of cards) {
    if (!card || typeof card.id !== 'string' || !card.id ||
        !Number.isInteger(card.rank) || card.rank < 3 || card.rank > 17 ||
        (card.rank >= 16 ? card.suit !== 'joker' : !SUITS.includes(card.suit))) return false;
    const face = `${card.rank}:${card.suit}`;
    if (ids.has(card.id) || faces.has(face)) return false;
    ids.add(card.id);
    faces.add(face);
  }
  return true;
}

function groupCards(cards) {
  const groups = new Map();
  for (const card of [...cards].sort(compareCards)) {
    if (!groups.has(card.rank)) groups.set(card.rank, []);
    groups.get(card.rank).push(card);
  }
  return groups;
}

function makeCombo(type, main, size, bodyRanks = [main]) {
  return { type, main, size, length: bodyRanks.length, label: LABELS[type], bodyRanks };
}

function consecutive(ranks) {
  return ranks.length > 0 && ranks[ranks.length - 1] <= 14 &&
    ranks.every((rank, index) => index === 0 || rank === ranks[index - 1] + 1);
}

function classifyCounts(counts, size) {
  const ranks = [...counts.keys()].sort((a, b) => a - b);
  const all = count => ranks.every(rank => counts.get(rank) === count);
  const ofCount = count => ranks.filter(rank => counts.get(rank) === count);
  if (size === 1) return makeCombo('single', ranks[0], size);
  if (size === 2 && counts.has(16) && counts.has(17)) return makeCombo('rocket', 17, size);
  if (ranks.length === 1) {
    const type = { 2: 'pair', 3: 'triple', 4: 'bomb' }[size];
    return type ? makeCombo(type, ranks[0], size) : null;
  }
  if (size === 4 && ofCount(3).length === 1) return makeCombo('triple_single', ofCount(3)[0], size);
  if (size === 5 && ofCount(3).length === 1 && ofCount(2).length === 1) {
    return makeCombo('triple_pair', ofCount(3)[0], size);
  }
  if (size >= 5 && all(1) && consecutive(ranks)) return makeCombo('straight', ranks.at(-1), size, ranks);
  if (size >= 6 && all(2) && consecutive(ranks)) return makeCombo('pair_straight', ranks.at(-1), size, ranks);
  // Prefer a pure airplane to an ambiguous interpretation with triple single-wings.
  if (size >= 6 && all(3) && consecutive(ranks)) return makeCombo('airplane', ranks.at(-1), size, ranks);
  for (const [type, unit] of [['airplane_single', 4], ['airplane_pair', 5]]) {
    const length = size / unit;
    if (!Number.isInteger(length) || length < 2 || length > 12) continue;
    // Among ambiguous bodies of the same type, use the highest one.
    for (let high = 14; high >= length + 2; high--) {
      const body = Array.from({ length }, (_, index) => high - length + 1 + index);
      if (!body.every(rank => counts.get(rank) === 3)) continue;
      const wings = ranks.filter(rank => !body.includes(rank));
      if (type === 'airplane_single') {
        if (counts.has(16) && counts.has(17)) continue;
        if (wings.some(rank => counts.get(rank) > 3)) continue;
        if (wings.reduce((total, rank) => total + counts.get(rank), 0) !== length) continue;
      } else if (wings.length !== length || wings.some(rank => counts.get(rank) !== 2)) {
        continue;
      }
      return makeCombo(type, high, size, body);
    }
  }
  const quads = ofCount(4);
  if (quads.length === 1) {
    if (size === 6 && !(counts.has(16) && counts.has(17))) return makeCombo('four_two_single', quads[0], size);
    if (size === 8 && ofCount(2).length === 2) return makeCombo('four_two_pair', quads[0], size);
  }
  return null;
}

export function classify(cards) {
  if (!validCards(cards) || cards.length === 0) return null;
  const counts = new Map([...groupCards(cards)].map(([rank, group]) => [rank, group.length]));
  return classifyCounts(counts, cards.length);
}

function validCombo(combo) {
  return combo && Object.hasOwn(LABELS, combo.type) && Number.isInteger(combo.main) &&
    combo.main >= 3 && combo.main <= 17 && Number.isInteger(combo.size) && combo.size > 0 &&
    Number.isInteger(combo.length) && combo.length > 0;
}

export function canBeat(combo, targetCombo) {
  if (!validCombo(combo)) return false;
  if (targetCombo == null) return true;
  if (!validCombo(targetCombo) || targetCombo.type === 'rocket') return false;
  if (combo.type === 'rocket') return true;
  if (combo.type === 'bomb') return targetCombo.type !== 'bomb' || combo.main > targetCombo.main;
  if (targetCombo.type === 'bomb') return false;
  return combo.type === targetCombo.type && combo.size === targetCombo.size &&
    combo.length === targetCombo.length && combo.main > targetCombo.main;
}

function combinations(items, count, visit, start = 0, chosen = []) {
  if (count === 0) {
    visit(chosen.slice());
    return;
  }
  for (let index = start; index <= items.length - count; index++) {
    chosen.push(items[index]);
    combinations(items, count - 1, visit, index + 1, chosen);
    chosen.pop();
  }
}

// Enumerate rank-count patterns first, then expand suit choices. No hand powerset.
// All distinct physical-card subsets are returned, not only rank representatives.
export function getLegalPlays(hand, targetCards = null) {
  if (!validCards(hand)) throw new Error('手牌无效或包含重复牌');
  if (targetCards !== null && !Array.isArray(targetCards)) throw new Error('目标牌型无效');
  const target = targetCards?.length ? classify(targetCards) : null;
  if (targetCards?.length && !target) throw new Error('目标牌型无效');
  if (target?.type === 'rocket' || hand.length === 0) return [];
  const groups = groupCards(hand);
  const ranks = [...groups.keys()];
  const patterns = [];
  const seen = new Set();
  const wanted = (type, size) => !target || type === 'rocket' || type === 'bomb' ||
    (target.type === type && target.size === size);
  const emit = entries => {
    const sorted = [...entries].sort((a, b) => a[0] - b[0]);
    const key = sorted.map(([rank, count]) => `${rank}:${count}`).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const size = sorted.reduce((total, [, count]) => total + count, 0);
    const combo = classifyCounts(new Map(sorted), size);
    if (canBeat(combo, target)) patterns.push({ entries: sorted, combo });
  };
  const singleWings = (body, count) => {
    const available = ranks.filter(rank => !body.some(([bodyRank]) => bodyRank === rank));
    const capacity = new Array(available.length + 1).fill(0);
    for (let index = available.length - 1; index >= 0; index--) {
      capacity[index] = capacity[index + 1] + Math.min(3, groups.get(available[index]).length);
    }
    const selected = [];
    const visit = (index, remaining, hasSmallJoker) => {
      if (remaining === 0) {
        emit([...body, ...selected]);
        return;
      }
      if (index === available.length || capacity[index] < remaining) return;
      const rank = available[index];
      const max = rank === 17 && hasSmallJoker ? 0 : Math.min(3, remaining, groups.get(rank).length);
      for (let countHere = 0; countHere <= max; countHere++) {
        if (countHere) selected.push([rank, countHere]);
        visit(index + 1, remaining - countHere, hasSmallJoker || (rank === 16 && countHere > 0));
        if (countHere) selected.pop();
      }
    };
    visit(0, count, false);
  };
  const pairWings = (body, count) => {
    const available = ranks.filter(rank => groups.get(rank).length >= 2 &&
      !body.some(([bodyRank]) => bodyRank === rank));
    combinations(available, count, wings => emit([...body, ...wings.map(rank => [rank, 2])]));
  };
  for (const rank of ranks) {
    const count = groups.get(rank).length;
    if (wanted('single', 1)) emit([[rank, 1]]);
    if (count >= 2 && wanted('pair', 2)) emit([[rank, 2]]);
    if (count >= 3) {
      if (wanted('triple', 3)) emit([[rank, 3]]);
      if (wanted('triple_single', 4)) {
        for (const wing of ranks) if (wing !== rank) emit([[rank, 3], [wing, 1]]);
      }
      if (wanted('triple_pair', 5)) pairWings([[rank, 3]], 1);
    }
    if (count === 4) {
      emit([[rank, 4]]);
      if (wanted('four_two_single', 6)) singleWings([[rank, 4]], 2);
      if (wanted('four_two_pair', 8)) pairWings([[rank, 4]], 2);
    }
  }
  if (groups.has(16) && groups.has(17)) emit([[16, 1], [17, 1]]);
  for (const [copies, minimum, type] of [[1, 5, 'straight'], [2, 3, 'pair_straight'], [3, 2, 'airplane']]) {
    for (let low = 3; low <= 14; low++) {
      const body = [];
      for (let high = low; high <= 14 && (groups.get(high)?.length ?? 0) >= copies; high++) {
        body.push([high, copies]);
        const length = body.length;
        if (length < minimum) continue;
        if (wanted(type, copies * length)) emit(body);
        if (copies === 3) {
          if (4 * length <= hand.length && wanted('airplane_single', 4 * length)) singleWings(body, length);
          if (5 * length <= hand.length && wanted('airplane_pair', 5 * length)) pairWings(body, length);
        }
      }
    }
  }
  const priority = combo => combo.type === 'rocket' ? 2 : combo.type === 'bomb' ? 1 : 0;
  patterns.sort((a, b) => priority(a.combo) - priority(b.combo) || b.combo.size - a.combo.size ||
    a.combo.main - b.combo.main || a.combo.type.localeCompare(b.combo.type));
  const choiceCache = new Map();
  const result = [];
  for (const { entries } of patterns) {
    const choices = entries.map(([rank, count]) => {
      const key = `${rank}:${count}`;
      if (!choiceCache.has(key)) {
        const subsets = [];
        combinations(groups.get(rank), count, subset => subsets.push(subset));
        choiceCache.set(key, subsets);
      }
      return choiceCache.get(key);
    });
    const cards = [];
    const expand = index => {
      if (index === choices.length) {
        result.push(cards.slice());
        return;
      }
      for (const choice of choices[index]) {
        cards.push(...choice);
        expand(index + 1);
        cards.length -= choice.length;
      }
    };
    expand(0);
  }
  return result;
}

function describeGroups(cards) {
  return [...groupCards(cards)].map(([rank, group]) => {
    const prefix = { 1: '', 2: '对', 3: '三个', 4: '四个' }[group.length];
    return `${prefix}${rankLabel(rank)}`;
  }).join('、');
}

export function describeCards(cards) {
  if (Array.isArray(cards) && cards.length === 0) return '不出';
  const combo = classify(cards);
  if (!combo) return '无效牌型';
  const main = rankLabel(combo.main);
  const range = `${rankLabel(combo.bodyRanks[0])}到${main}`;
  const wings = () => describeGroups(cards.filter(card => !combo.bodyRanks.includes(card.rank)));
  switch (combo.type) {
    case 'single': return main;
    case 'pair': return `对${main}`;
    case 'triple': return `三个${main}`;
    case 'triple_single': return `三带一，三个${main}带${wings()}`;
    case 'triple_pair': return `三带一对，三个${main}带${wings()}`;
    case 'straight': return `顺子，${range}`;
    case 'pair_straight': return `连对，${range}`;
    case 'airplane': return `飞机，${range}`;
    case 'airplane_single': return `飞机带单，${range}带${wings()}`;
    case 'airplane_pair': return `飞机带对，${range}带${wings()}`;
    case 'four_two_single': return `四带二单，四个${main}带${wings()}`;
    case 'four_two_pair': return `四带二对，四个${main}带${wings()}`;
    case 'bomb': return `炸弹，四个${main}`;
    case 'rocket': return '王炸';
    default: return '无效牌型';
  }
}

function handStrength(hand) {
  const groups = groupCards(hand);
  let score = 0;
  for (const [rank, cards] of groups) {
    score += cards.length * ({ 13: 0.4, 14: 1.2, 15: 2.3, 16: 4, 17: 5 }[rank] ?? 0);
    score += ({ 2: 0.4, 3: 1.4, 4: 6 }[cards.length] ?? 0);
  }
  if (groups.has(16) && groups.has(17)) score += 6;
  return score;
}

function record(state, player, text, type) {
  const event = { player, text, type };
  state.history = [...state.history, event].slice(-100);
  state.lastEvent = event;
}

export function createGame(rng = Math.random) {
  if (typeof rng !== 'function') throw new Error('随机数生成器必须是函数');
  const deck = [];
  for (let rank = 3; rank <= 15; rank++) {
    for (const suit of SUITS) deck.push({ id: `${rank}-${suit}`, rank, suit });
  }
  deck.push({ id: 'joker-small', rank: 16, suit: 'joker' }, { id: 'joker-big', rank: 17, suit: 'joker' });
  for (let index = deck.length - 1; index > 0; index--) {
    const value = rng();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('随机数必须大于等于零且小于一');
    const other = Math.floor(value * (index + 1));
    [deck[index], deck[other]] = [deck[other], deck[index]];
  }
  const hands = [[], [], []];
  for (let index = 0; index < 51; index++) hands[index % 3].push(deck[index]);
  hands.forEach(hand => hand.sort(compareCards));
  const state = {
    phase: 'bidding', hands, bottom: deck.slice(51).sort(compareCards), current: 0,
    landlord: null, highBid: 0, bidsTaken: 0, bids: [null, null, null],
    lastPlay: null, passCount: 0, multiplier: 1, winner: null,
    history: [], lastEvent: null, revision: 0,
    highestBidder: null, autoLandlord: false, playedCards: [],
    playCounts: [0, 0, 0], bombCount: 0, rocketCount: 0,
  };
  record(state, 0, '发牌完成，玩家1先叫分', 'deal');
  return state;
}

const copyCards = cards => cards.map(card => ({ ...card }));
const copyCombo = combo => ({ ...combo, bodyRanks: [...combo.bodyRanks] });
function copyState(state) {
  return {
    ...state,
    hands: state.hands.map(copyCards), bottom: copyCards(state.bottom),
    bids: [...state.bids], playCounts: [...state.playCounts], playedCards: copyCards(state.playedCards),
    history: state.history.map(event => ({ ...event })), lastEvent: { ...state.lastEvent },
    lastPlay: state.lastPlay ? {
      ...state.lastPlay, cards: copyCards(state.lastPlay.cards), combo: copyCombo(state.lastPlay.combo),
    } : null,
    ...(state.result ? { result: { ...state.result, scores: [...state.result.scores], winners: [...state.result.winners] } } : {}),
  };
}

function requireTurn(state, player) {
  if (!state || !['bidding', 'playing', 'finished'].includes(state.phase)) throw new Error('游戏状态无效');
  if (!Number.isInteger(player) || player < 0 || player > 2) throw new Error('玩家编号无效');
  if (state.phase === 'finished') throw new Error('本局已经结束');
  if (state.current !== player) throw new Error('还没有轮到该玩家');
}

function startPlaying(state) {
  if (state.highestBidder === null) {
    // Player 0 is human; the all-pass fallback chooses only computer seats 1 and 2.
    state.landlord = handStrength(state.hands[1]) >= handStrength(state.hands[2]) ? 1 : 2;
    state.highBid = 1;
    state.autoLandlord = true;
  } else {
    state.landlord = state.highestBidder;
  }
  state.hands[state.landlord].push(...copyCards(state.bottom));
  state.hands[state.landlord].sort(compareCards);
  state.current = state.landlord;
  state.phase = 'playing';
  return `${state.autoLandlord ? '三家都不叫，自动指定持牌最强电脑' : '地主为'}玩家${state.landlord + 1}，` +
    `${state.highBid}分，收取三张底牌并先出牌`;
}

function finish(state, player) {
  state.phase = 'finished';
  state.winner = player;
  const landlordWon = player === state.landlord;
  const farmers = [0, 1, 2].filter(seat => seat !== state.landlord);
  let spring = null;
  if (landlordWon && farmers.every(seat => state.playCounts[seat] === 0)) spring = 'spring';
  if (!landlordWon && state.playCounts[state.landlord] === 1) spring = 'anti-spring';
  if (spring) state.multiplier *= 2;
  const unitScore = state.highBid * state.multiplier;
  state.result = {
    winner: player, winningSide: landlordWon ? 'landlord' : 'farmers',
    winners: landlordWon ? [state.landlord] : farmers, landlord: state.landlord,
    bid: state.highBid, bombCount: state.bombCount, rocketCount: state.rocketCount,
    spring, springMultiplier: spring ? 2 : 1, multiplier: state.multiplier, unitScore,
    scores: [0, 1, 2].map(seat => (seat === state.landlord ? 2 : -1) * (landlordWon ? 1 : -1) * unitScore),
  };
  return `${landlordWon ? '地主' : '农民'}获胜${spring ? `，${spring === 'spring' ? '春天' : '反春天'}翻倍` : ''}，共${state.multiplier}倍`;
}

export function applyAction(state, player, action) {
  requireTurn(state, player);
  if (!action || typeof action !== 'object') throw new Error('动作无效');
  if (state.phase === 'bidding') {
    if (action.type !== 'bid') throw new Error('叫分阶段只能叫分或不叫');
    if (!Number.isInteger(action.score) || action.score < 0 || action.score > 3) throw new Error('叫分只能为零、一、二或三分');
    if (action.score !== 0 && action.score <= state.highBid) throw new Error('叫分必须高于当前最高分');
    if (state.bids[player] !== null) throw new Error('该玩家已经叫过分');
    const next = copyState(state);
    next.bids[player] = action.score;
    next.bidsTaken++;
    let text = action.score ? `叫${action.score}分` : '不叫';
    if (action.score > next.highBid) {
      next.highBid = action.score;
      next.highestBidder = player;
    }
    if (action.score === 3 || next.bidsTaken === 3) text += `；${startPlaying(next)}`;
    else next.current = (player + 1) % 3;
    next.revision++;
    record(next, player, text, 'bid');
    return next;
  }
  if (action.type === 'pass') {
    if (!state.lastPlay || state.lastPlay.player === player) throw new Error('领出玩家不能不出');
    const next = copyState(state);
    next.passCount++;
    next.current = (player + 1) % 3;
    let text = '不要';
    if (next.passCount === 2) {
      next.current = next.lastPlay.player;
      next.lastPlay = null;
      next.passCount = 0;
      text += `；两家不要，玩家${next.current + 1}重新领出`;
    }
    next.revision++;
    record(next, player, text, 'pass');
    return next;
  }
  if (action.type !== 'play') throw new Error('出牌阶段只能出牌或不出');
  if (!Array.isArray(action.cardIds) || action.cardIds.length === 0 ||
      action.cardIds.some(id => typeof id !== 'string')) throw new Error('请选择要出的牌');
  if (new Set(action.cardIds).size !== action.cardIds.length) throw new Error('不能重复选择同一张牌');
  const owned = new Map(state.hands[player].map(card => [card.id, card]));
  if (action.cardIds.some(id => !owned.has(id))) throw new Error('只能出自己持有的牌');
  const cards = action.cardIds.map(id => owned.get(id)).sort(compareCards);
  const combo = classify(cards);
  if (!combo) throw new Error('所选牌不符合合法牌型');
  if (!canBeat(combo, state.lastPlay?.combo)) throw new Error('所选牌不能压过上家的牌');
  const next = copyState(state);
  const selectedIds = new Set(action.cardIds);
  next.hands[player] = next.hands[player].filter(card => !selectedIds.has(card.id));
  next.lastPlay = { player, cards: copyCards(cards), combo };
  next.playedCards.push(...copyCards(cards));
  next.playCounts[player]++;
  next.passCount = 0;
  let text = describeCards(cards);
  if (combo.type === 'bomb' || combo.type === 'rocket') {
    next.multiplier *= 2;
    next[combo.type === 'bomb' ? 'bombCount' : 'rocketCount']++;
    text += '，倍率翻倍';
  }
  const finished = next.hands[player].length === 0;
  if (finished) text += `；${finish(next, player)}`;
  else next.current = (player + 1) % 3;
  next.revision++;
  record(next, player, text, finished ? 'win' : 'play');
  return next;
}

function selectPlay(state, player, allowStrategicPass = true) {
  // Never inspect opponents' cards: only our cards, public plays, roles and counts.
  const hand = state.hands[player];
  const remaining = state.hands.map(cards => cards.length);
  const target = state.lastPlay;
  // A cleared lastPlay means this player is leading a new trick; do not
  // search only for plays that beat a stale previous target.
  const legal = getLegalPlays(hand, target ? target.cards : null);
  if (legal.length === 0) return [];
  const finishing = legal.find(cards => cards.length === hand.length);
  if (finishing) return finishing;
  if (allowStrategicPass && target && player !== state.landlord && target.player !== state.landlord &&
      (remaining[target.player] <= remaining[player] || target.combo.main >= 12 || target.combo.size >= 5)) return [];
  const enemies = player === state.landlord ? [0, 1, 2].filter(seat => seat !== player) : [state.landlord];
  const enemyCount = Math.min(...enemies.map(seat => remaining[seat]));
  const original = groupCards(hand);
  const patternScores = new Map();
  let best = legal[0];
  let bestScore = -Infinity;
  for (const cards of legal) {
    const groups = groupCards(cards);
    const key = [...groups].map(([rank, group]) => `${rank}:${group.length}`).join(',');
    let score = patternScores.get(key);
    if (score === undefined) {
      const combo = classifyCounts(new Map([...groups].map(([rank, group]) => [rank, group.length])), cards.length);
      score = cards.length * 6 - combo.main * 0.25;
      if (combo.type === 'bomb') score -= enemyCount <= 2 ? 8 : 35;
      if (combo.type === 'rocket') score -= enemyCount <= 2 ? 12 : 50;
      for (const [rank, group] of groups) {
        const total = original.get(rank).length;
        if (group.length < total) score -= ({ 2: 2.5, 3: 3, 4: 12 }[total] ?? 0);
        if (rank >= 15) score -= group.length * 0.4;
      }
      if ((enemyCount === 1 && combo.type === 'single') || (enemyCount <= 2 && combo.type === 'pair')) {
        score += combo.main * 2;
      }
      patternScores.set(key, score);
    }
    if (score > bestScore) {
      bestScore = score;
      best = cards;
    }
  }
  return best;
}

export function getHint(state, player) {
  if (!state || state.phase !== 'playing' || state.current !== player ||
      !Number.isInteger(player) || player < 0 || player > 2) return [];
  // A hint exposes an available play even when the bot would let its teammate lead.
  return selectPlay(state, player, false);
}

export function chooseBotAction(state, player) {
  requireTurn(state, player);
  if (state.phase === 'bidding') {
    const strength = handStrength(state.hands[player]);
    const score = strength >= 21 ? 3 : strength >= 15 ? 2 : strength >= 9 ? 1 : 0;
    return { type: 'bid', score: score > state.highBid ? score : 0 };
  }
  const cards = selectPlay(state, player);
  return cards.length ? { type: 'play', cardIds: cards.map(card => card.id) } : { type: 'pass' };
}
