import { classify, rankLabel } from './engine.js';
import { hasPhoneticNegation, normalizePhoneticCommand } from './phonetic.js';

const rankNames = { 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, j: 11, 杰克: 11, 勾: 11, 钩: 11, q: 12, 圈: 12, 皮蛋: 12, k: 13, 老k: 13, a: 14, s: 14, ace: 14, 艾斯: 14, 爱司: 14, 诶斯: 14, 尖: 14, 二: 15, 两: 15, '2': 15, 小王: 16, 大王: 17 };
const rankPattern = '大王|小王|皮蛋|老k|ace|艾斯|爱司|诶斯|杰克|10|[3-9jqkas三四五六七八九十勾钩圈尖二两2]';
const rankValue = value => rankNames[value] ?? Number(value);
const counts = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, '0': 0, '1': 1, '2': 2, '3': 3, '4': 4 };
const incompleteRanks = '牌面没说完整，请补全后重说，例如“出对七”“三带一八带九”或“顺子三到七”。';
const politePrefix = '(?:请帮我|麻烦帮我|帮我|请|麻烦|我)?';

// 只允许同一个完整控制词重复，不删除牌点，也不合并混合指令。
function repeatedControl(text, pattern) {
  return text.match(new RegExp(`^${politePrefix}(${pattern})\\1*(?:了|吧)?$`))?.[1];
}

function readRanks(text, allowLeadingConnector = false) {
  const result = [];
  let remaining = text;
  const token = new RegExp(`^(?:([一二两三四1-4])(?:个|张)(${rankPattern})|(?:一?对|对子)(${rankPattern})|(${rankPattern}))`);
  if (!remaining) throw new Error(incompleteRanks);
  while (remaining) {
    if (result.length || allowLeadingConnector) remaining = remaining.replace(/^(?:带|和|加|的)/, '');
    if (!remaining) throw new Error(incompleteRanks);
    // “两个”中的“两”也是合法牌点，必须先识别缺少牌点的数量短语。
    if (/^(?:一?对|对子|[一二两三四1-4](?:个|张))$/.test(remaining)) throw new Error(incompleteRanks);
    const match = remaining.match(token);
    if (!match) {
      if (/^[一二两三四1-4]$/.test(remaining)) throw new Error(incompleteRanks);
      throw new Error('没听清完整牌面，请重说“出对七”或“三个八带一个九”。');
    }
    const count = match[1] ? counts[match[1]] : match[3] ? 2 : 1;
    const rank = rankValue(match[2] || match[3] || match[4]);
    result.push(...Array(count).fill(rank));
    remaining = remaining.slice(match[0].length);
    allowLeadingConnector = false;
  }
  return result;
}

function parseLiteralIntent(text, snapshot, selectedIds) {
  if (!text) throw new Error('请先说出或输入指令。');
  if (repeatedControl(text, '帮助|语音帮助|怎么说|怎么出牌')) return { type: 'help' };
  if (repeatedControl(text, '提示|给个提示|提示一下|帮我选牌|推荐出牌')) return { type: 'hint' };
  if (repeatedControl(text, '取消|取消选择|取消选牌|清空选择')) return { type: 'clear' };
  if (repeatedControl(text, '读牌|读手牌|我的牌|读一下手牌|读一下我的牌|我有什么牌')) return { type: 'read' };
  if (snapshot.phase === 'finished') throw new Error('本局已结束，请点击“再来一局”。');
  const selfSeat = Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0;
  if (snapshot.current !== selfSeat) throw new Error('还没轮到你，请等对手出牌。');
  if (snapshot.phase === 'bidding') {
    if (repeatedControl(text, '不叫|不抢|过|不叫地主')) return { type: 'bid', score: 0 };
    const bidText = repeatedControl(text, '(?:叫|抢)?[零一二两三0123]分?');
    const bid = bidText?.match(/^(?:叫|抢)?([零一二两三0123])分?$/);
    if (bid) return { type: 'bid', score: counts[bid[1]] };
    if (repeatedControl(text, '叫地主|抢地主')) return { type: 'bid', score: 3 };
    throw new Error('现在是叫分阶段，请说“一分”“二分”“三分”或“不叫”。');
  }
  if (repeatedControl(text, '过|不要|不出|要不起|不跟|过牌')) return { type: 'pass' };
  // 否定句不是出牌动作；候选比对时也保留否定意图，避免备选把它反转。
  if (new RegExp(`^${politePrefix}(?:不要|不|别|不能)+(?:出|打出|选择|选中|选)`).test(text)) return { type: 'negated' };
  if (new RegExp(`^${politePrefix}(?:出牌|打出|出|打出选中的牌|出选中的牌|确认出牌)(?:了|吧)?$`).test(text)) {
    if (!selectedIds.length) throw new Error('还没有选牌。请点选手牌，或直接说“出对七”。');
    return { type: 'play', cardIds: selectedIds.slice() };
  }
  // 礼貌前缀必须紧邻明确的出牌/选牌动词，不能从“不要出A”中截取“出A”。
  const prefix = text.match(/^(?:(?:请|麻烦)?帮我|请|麻烦)?(我要出|我出|打出|出|选择|选中|选)/);
  const selectOnly = prefix ? /^(选择|选中|选)$/.test(prefix[1]) : false;
  if (prefix) text = text.slice(prefix[0].length).replace(/(?:了|吧)$/, '');
  let ranks;
  let expected;
  if (/^(王炸|火箭|大小王)$/.test(text)) {
    ranks = [16, 17];
  } else if (/^(炸弹|炸)/.test(text)) {
    const match = text.match(new RegExp(`^(?:炸弹|炸)(?:[四4](?:个|张))?(${rankPattern})$`));
    if (!match) throw new Error('请说出炸弹点数，例如“炸弹九”。');
    ranks = Array(4).fill(rankValue(match[1]));
  } else {
    const sequence = text.match(new RegExp(`^(顺子|连对|飞机带单|飞机带对|飞机)(${rankPattern})(?:到|至)(${rankPattern})(.*)$`));
    if (sequence) {
      expected = sequence[1];
      const start = rankValue(sequence[2]);
      const end = rankValue(sequence[3]);
      if (start > end || end > 14) throw new Error('顺子、连对和飞机不能包含二或王，请从小到大说。');
      const repeat = expected === '顺子' ? 1 : expected === '连对' ? 2 : 3;
      ranks = [];
      for (let rank = start; rank <= end; rank++) ranks.push(...Array(repeat).fill(rank));
      if (sequence[4]) ranks.push(...readRanks(sequence[4], true));
    } else {
      if (/^(?:顺子|连对|飞机)/.test(text) && /到|至/.test(text)) throw new Error(incompleteRanks);
      const prefix = text.match(/^(三带一对|三带一|三带二|三带对|四带二单|四带二对|四带两对|四带二|顺子|连对|飞机带单|飞机带对|飞机|单张|单牌|单|三张)/);
      if (prefix) {
        expected = prefix[1];
        text = text.slice(prefix[0].length);
      }
      const shorthand = text.match(new RegExp(`^(${rankPattern})带(${rankPattern})$`));
      if (shorthand && /^三带/.test(expected || '')) {
        ranks = [...Array(3).fill(rankValue(shorthand[1])), ...Array(expected === '三带一' ? 1 : 2).fill(rankValue(shorthand[2]))];
      } else if (expected === '三张' && new RegExp(`^(${rankPattern})$`).test(text)) {
        ranks = Array(3).fill(rankValue(text));
      } else ranks = readRanks(text);
    }
  }
  return { type: selectOnly ? 'select' : 'play', ranks, expected };
}

function parseIntent(input, snapshot, selectedIds) {
  const text = String(input).toLowerCase()
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, word => ({ zero: '零', one: '一', two: '二', three: '三', four: '四', five: '五', six: '六', seven: '七', eight: '八', nine: '九', ten: '十' }[word]))
    .replace(/[\s，。！？、,.!?：:；;“”"']/g, '');
  try {
    return parseLiteralIntent(text, snapshot, selectedIds);
  } catch (error) {
    const normalized = normalizePhoneticCommand(text);
    try {
      if (normalized === text) throw error;
      return parseLiteralIntent(normalized, snapshot, selectedIds);
    } catch (failure) {
      if (snapshot.current === (Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0) && snapshot.phase === 'playing' && hasPhoneticNegation(text)) return { type: 'negated' };
      throw failure;
    }
  }
}

export function parseCommand(input, snapshot, selectedIds = []) {
  const intent = parseIntent(input, snapshot, selectedIds);
  if (intent.type === 'negated') throw new Error('听到否定出牌指令，未出牌。请重说“不要”或完整的出牌指令。');
  if (!intent.ranks) return intent;
  const available = snapshot.hand.slice();
  const cards = intent.ranks.map(rank => {
    const index = available.findIndex(card => card.rank === rank);
    if (index < 0) throw new Error(`你的手牌里没有足够的${rankLabel(rank)}。`);
    return available.splice(index, 1)[0];
  });
  const combo = classify(cards);
  if (!combo) throw new Error('这些牌不能组成合法牌型，请重新选牌。');
  const expectedTypes = {
    三带一: ['triple_single'], 三带二: ['triple_pair'], 三带对: ['triple_pair'], 三带一对: ['triple_pair'],
    四带二: ['four_two_single'], 四带二单: ['four_two_single'], 四带两对: ['four_two_pair'], 四带二对: ['four_two_pair'],
    顺子: ['straight'], 连对: ['pair_straight'], 飞机: ['airplane', 'airplane_single', 'airplane_pair'],
    飞机带单: ['airplane_single'], 飞机带对: ['airplane_pair'], 单张: ['single'], 单牌: ['single'], 单: ['single'], 三张: ['triple']
  };
  if (expectedTypes[intent.expected] && !expectedTypes[intent.expected].includes(combo.type)) throw new Error('识别的牌面与指定牌型不一致，请重新说完整牌面。');
  return { type: intent.type, cardIds: cards.map(card => card.id) };
}

function intentKey(intent, snapshot) {
  let ranks = intent.ranks;
  if (!ranks && intent.cardIds) {
    const cards = intent.cardIds.map(id => snapshot.hand.find(card => card.id === id));
    if (cards.every(Boolean)) ranks = cards.map(card => card.rank);
    else return JSON.stringify({ type: intent.type, cardIds: [...intent.cardIds].sort() });
  }
  return ranks ? JSON.stringify({ type: intent.type, ranks: [...ranks].sort((a, b) => a - b) }) : JSON.stringify(intent);
}

export function parseVoiceCommand(input, snapshot, selectedIds = [], alternatives = []) {
  const intents = new Set();
  const actions = new Set();
  let firstAction;
  let primaryError;
  for (const [index, text] of [input, ...alternatives].entries()) {
    try {
      // 先比较语义：候选缺牌也保留其牌点意图，不能按“有哪张牌”猜另一张。
      intents.add(intentKey(parseIntent(text, snapshot, selectedIds), snapshot));
      const action = parseCommand(text, snapshot, selectedIds);
      actions.add(JSON.stringify(action.cardIds ? { type: action.type, cardIds: [...action.cardIds].sort() } : action));
      if (!firstAction) firstAction = action;
    } catch (error) {
      if (index === 0) primaryError = error;
    }
  }
  if (!firstAction) throw primaryError;
  if (intents.size > 1 || actions.size > 1) throw new Error('语音候选存在歧义，识别到不同指令或牌面，请重新说一条完整指令。');
  return firstAction;
}

export const voiceExamples = ['出对七', '三带一，八带九', '顺子三到七', '连对三到五', '飞机三到四带五和六', '炸弹九', '王炸', '提示', '出牌', '不要', '读手牌'];
