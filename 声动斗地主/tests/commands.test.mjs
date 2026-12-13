import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, parseVoiceCommand } from '../lib/commands.js';
import { applyAction, classify, createGame } from '../lib/engine.js';

const suits = ['spade', 'heart', 'club', 'diamond'];
const card = (rank, suit = 'spade') => ({ id: `${rank}-${suit}`, rank, suit });
const hand = Array.from({ length: 13 }, (_, index) => index + 3)
  .flatMap(rank => suits.map(suit => card(rank, suit)))
  .concat([card(16, 'joker'), card(17, 'joker')]);
const snapshot = (overrides = {}) => ({ phase: 'playing', current: 0, hand, ...overrides });
const idsFor = (rank, count = 1) => hand.filter(item => item.rank === rank).slice(0, count).map(item => item.id);
const play = (rank, count = 1) => ({ type: 'play', cardIds: idsFor(rank, count) });

function errorMessage(text, state, selectedIds = []) {
  assert.throws(() => parseCommand(text, state, selectedIds));
  try { parseCommand(text, state, selectedIds); } catch (error) { return error.message; }
}

test('A / 尖 / S / ace 及中文别名，均支持明确数量和选择', () => {
  for (const alias of ['A', 'a', 'S', 's', 'ace', 'ACE', '艾斯', '爱司', '诶斯', '尖']) {
    for (const text of [alias, `出${alias}`, `出一张${alias}`, `出one 张 ${alias}`]) {
      assert.deepEqual(parseCommand(text, snapshot()), play(14), text);
    }
    for (const text of [`出对${alias}`, `出两张${alias}`, `出2个${alias}`, `出two 张 ${alias}`]) {
      assert.deepEqual(parseCommand(text, snapshot()), play(14, 2), text);
    }
    for (const text of [`出三个${alias}`, `出三张${alias}`, `出3张${alias}`]) {
      assert.deepEqual(parseCommand(text, snapshot()), play(14, 3), text);
    }
    assert.deepEqual(parseCommand(`出4张${alias}`, snapshot()), play(14, 4), alias);
    assert.deepEqual(parseCommand(`选择对${alias}`, snapshot()), { type: 'select', cardIds: idsFor(14, 2) }, alias);
  }
});

test('少量明确前后缀，不改变出牌或只选牌的含义', () => {
  for (const text of ['帮我出A', '请帮我出尖', '麻烦帮我出S', '我出A', '我要出A', '出一张A吧', '请出A']) {
    assert.deepEqual(parseCommand(text, snapshot()), play(14), text);
  }
  assert.deepEqual(parseCommand('帮我选择对七', snapshot()), { type: 'select', cardIds: idsFor(7, 2) });
});

test('真实重复牌点必须保留，包括别名混用', () => {
  for (const text of ['出AA', '出AS', '出aceACE', '出尖艾斯', '出A，A']) {
    assert.deepEqual(parseCommand(text, snapshot()), play(14, 2), text);
  }
  for (const count of [2, 3, 4]) {
    assert.deepEqual(parseCommand(`出${'七'.repeat(count)}`, snapshot()), play(7, count));
    assert.deepEqual(parseCommand(`出${'A'.repeat(count)}`, snapshot()), play(14, count));
  }
  assert.throws(() => parseCommand('出AAAAA', snapshot()), /没有足够的A/);
  assert.throws(() => parseCommand('出七七八八', snapshot()), /合法牌型/);
  assert.throws(() => parseCommand('出七出七', snapshot()), /重说/);
});

test('重复过牌和礼貌形式只返回一次 pass', () => {
  for (const text of ['不要不要', '不要，不要', '过过', '过牌过牌', '不出不出', '要不起要不起', '我不要了', '请不要吧', '我不要不要了']) {
    assert.deepEqual(parseCommand(text, snapshot(), idsFor(14)), { type: 'pass' }, text);
  }
});

test('重复叫分、不叫及礼貌形式保持原叫分值', () => {
  const state = snapshot({ phase: 'bidding' });
  for (const text of ['不叫不叫', '不叫，不叫', '不抢不抢', '不叫地主不叫地主', '过过', '我不叫了']) {
    assert.deepEqual(parseCommand(text, state), { type: 'bid', score: 0 }, text);
  }
  for (const [text, score] of [['一分一分', 1], ['两分两分', 2], ['two 分 two 分', 2], ['三分三分', 3], ['叫三分叫三分', 3], ['请叫三分吧', 3], ['叫地主叫地主', 3]]) {
    assert.deepEqual(parseCommand(text, state), { type: 'bid', score }, text);
  }
});

test('辅助控制词重复，仍保留原有非本轮可用行为', () => {
  const state = snapshot({ current: 1, phase: 'finished' });
  for (const [text, type] of [['提示提示', 'hint'], ['请提示一下吧', 'hint'], ['帮助帮助', 'help'], ['取消选择取消选择', 'clear'], ['读手牌读手牌', 'read']]) {
    assert.deepEqual(parseCommand(text, state), { type }, text);
  }
});

test('否定出牌句绝不执行已选牌或截取其中的 A', () => {
  for (const text of ['不要出A', '不要出牌', '不出A', '别出A', '不能出A', '不出对七', '请不要出A', '我不要出A', '帮我不要出A', '不要，不要出A', '不要选择七']) {
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), /重说/, text);
  }
});

test('混合不同控制词和额外内容不按子串执行', () => {
  for (const text of ['不要过', '过不要', '提示不要', '提示出A', '出A不要', '出A提示', '请帮我随便出A', '帮我出最好那张', '我不要A了']) {
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), undefined, text);
  }
  for (const text of ['三分二分', '不叫三分', '不叫叫三分', '三分不叫', '一分两分']) {
    assert.throws(() => parseCommand(text, snapshot({ phase: 'bidding' })), /叫分阶段/, text);
  }
});

test('非本人回合、结算和叫分阶段的校验不放松', () => {
  for (const text of ['出S', '选择对七', '不要不要', '出牌']) {
    assert.throws(() => parseCommand(text, snapshot({ current: 1 }), idsFor(14)), /还没轮到你/, text);
    assert.throws(() => parseCommand(text, snapshot({ phase: 'finished' }), idsFor(14)), /本局已结束/, text);
    assert.throws(() => parseCommand(text, snapshot({ phase: 'bidding' }), idsFor(14)), /叫分阶段/, text);
  }
  assert.throws(() => parseCommand('三分三分', snapshot({ phase: 'bidding', current: 2 })), /还没轮到你/);
});

test('缺牌和数量不足不改猜其他牌，也不复用同一张牌', () => {
  const state = snapshot({ hand: [card(7), card(14)] });
  for (const text of ['出S', '出尖']) assert.deepEqual(parseCommand(text, state), { type: 'play', cardIds: [card(14).id] });
  for (const text of ['出AA', '出对尖', '出两张S']) assert.throws(() => parseCommand(text, state), /没有足够的A/, text);
  assert.throws(() => parseCommand('出对七', state), /没有足够的七/);
  assert.throws(() => parseCommand('出Q', state), /没有足够的Q/);
});

test('不完整牌面必须补全重说，不能提交已读出的部分或已选牌', () => {
  for (const text of ['出对', '出对子', '三带一', '三带二', '顺子三到', '顺子', '连对三至', '三张', '单张', '七带', '出七和', '出七加', '出七的', '飞机三到四带', '出一张', '出两个']) {
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), /补全.*重说/, text);
  }
  for (const text of ['出带七', '出七带带八', '出七和和八']) {
    assert.throws(() => parseCommand(text, snapshot()), /重说/, text);
  }
});

test('原有组合牌、连接词和顺子别名端点仍可解析', () => {
  for (const [text, type] of [
    ['三带一八带九', 'triple_single'], ['三带一对八带九', 'triple_pair'],
    ['三个八带一个九', 'triple_single'], ['三个八和一个九', 'triple_single'],
    ['顺子三到七', 'straight'], ['顺子十到S', 'straight'],
    ['连对三到五', 'pair_straight'], ['飞机三到四带五和六', 'airplane_single'],
    ['炸弹九', 'bomb'], ['王炸', 'rocket'], ['出杰克', 'single'],
  ]) {
    const action = parseCommand(text, snapshot());
    assert.equal(classify(action.cardIds.map(id => hand.find(item => item.id === id))).type, type, text);
  }
});

test('非法牌型、指定牌型不符及非法序列仍被拒绝', () => {
  for (const text of ['出A七', '顺子三到六', '连对三到四', '单张七七', '三带一八八八九九']) {
    assert.throws(() => parseCommand(text, snapshot()), /合法牌型|牌型不一致/, text);
  }
  for (const text of ['顺子三到二', '顺子七到三', '飞机三到小王']) {
    assert.throws(() => parseCommand(text, snapshot()), /不能包含二或王|从小到大/, text);
  }
});

test('解析不修改 snapshot 或 selectedIds，出牌仍提交选择的副本', () => {
  const state = snapshot();
  const selectedIds = idsFor(14);
  const before = structuredClone(state);
  const action = parseCommand('出牌', state, selectedIds);
  assert.deepEqual(action, { type: 'play', cardIds: selectedIds });
  assert.notEqual(action.cardIds, selectedIds);
  parseCommand('出对七', state);
  assert.deepEqual(state, before);
  assert.deepEqual(selectedIds, idsFor(14));
  assert.throws(() => parseCommand('出牌', state), /还没有选牌/);
});

test('语音候选别名、数量写法和重复控制词全部等价时返回原动作', () => {
  assert.deepEqual(parseVoiceCommand('出A', snapshot(), [], ['出S', '出ace', '出一张尖']), play(14));
  assert.deepEqual(parseVoiceCommand('出AA', snapshot(), [], ['出对S', '出两张爱司']), play(14, 2));
  assert.deepEqual(parseVoiceCommand('不要不要', snapshot(), [], ['不要，不要', '我不要了', '过过']), { type: 'pass' });
  assert.deepEqual(parseVoiceCommand('三分三分', snapshot({ phase: 'bidding' }), [], ['叫三分', '抢地主']), { type: 'bid', score: 3 });
  assert.deepEqual(parseVoiceCommand('提示提示', snapshot(), [], ['给个提示']), { type: 'hint' });
  assert.deepEqual(parseVoiceCommand('出牌', snapshot(), idsFor(14), ['出A']), play(14));
});

test('相同牌集合的不同叙述顺序不造成候选歧义', () => {
  const expected = parseCommand('三带一八带九', snapshot());
  assert.deepEqual(parseVoiceCommand('三带一八带九', snapshot(), [], ['九和三个八']), expected);
  const selected = [...expected.cardIds].reverse();
  assert.deepEqual(parseVoiceCommand('出牌', snapshot(), selected, ['三带一八带九']), { type: 'play', cardIds: selected });
});

test('不同可解析意图必须重说，包括牌点、数量和选牌/出牌', () => {
  for (const [primary, alternatives] of [
    ['出A', ['出Q']], ['出A', ['出AA']], ['出七', ['出七七']],
    ['选择对七', ['出对七']], ['不要', ['出A']], ['提示', ['读手牌']],
  ]) {
    assert.throws(() => parseVoiceCommand(primary, snapshot(), [], alternatives), /歧义.*重.*说/, primary);
  }
  assert.throws(() => parseVoiceCommand('三分', snapshot({ phase: 'bidding' }), [], ['不叫']), /歧义/);
  assert.throws(() => parseVoiceCommand('出牌', snapshot(), [card(14, 'heart').id], ['出A']), /歧义/);
});

test('缺牌的可解析候选也参与歧义比较，不能按持牌情况猜牌', () => {
  const state = snapshot({ hand: [card(12)] });
  assert.throws(() => parseVoiceCommand('出A', state, [], ['出Q']), /歧义/);
  assert.throws(() => parseVoiceCommand('出Q', state, [], ['出尖']), /歧义/);
  assert.throws(() => parseVoiceCommand('出Q', state, [], ['出两张S']), /歧义/);
});

test('语音主文本无法解析时，可使用唯一等价的成功备选', () => {
  assert.deepEqual(parseVoiceCommand('出未知牌', snapshot(), [], ['出尖', '出一张S']), play(14));
  assert.deepEqual(parseVoiceCommand('', snapshot(), [], ['出对七', '七七']), play(7, 2));
  assert.deepEqual(parseVoiceCommand('听不清', snapshot(), [], ['提示提示']), { type: 'hint' });
  assert.throws(() => parseVoiceCommand('听不清', snapshot(), [], ['出A', '出Q']), /歧义/);
});

test('否定语音不能被肯定候选反转为出牌', () => {
  assert.throws(() => parseVoiceCommand('不要出A', snapshot(), [], ['出A']), /歧义/);
  assert.throws(() => parseVoiceCommand('出A', snapshot(), [], ['不要出A']), /歧义/);
  assert.throws(() => parseVoiceCommand('不要出A', snapshot(), [], ['别出A']), /否定出牌.*重说/);
});

test('语音均失败时保留主文本错误，而不是最后一个候选错误', () => {
  const noAce = snapshot({ hand: [card(7)] });
  for (const [primary, state, alternatives] of [
    ['出未知牌', snapshot(), ['']],
    ['出A', noAce, ['出S', '出未知牌']],
    ['出A', noAce, ['出K']],
    ['出对', snapshot(), ['顺子三到']],
    ['出S', snapshot({ current: 1 }), ['出Q', '不要不要']],
    ['出A', snapshot({ phase: 'finished' }), ['出Q']],
  ]) {
    const expected = errorMessage(primary, state);
    assert.throws(() => parseVoiceCommand(primary, state, [], alternatives), error => error.message === expected, primary);
  }
  assert.deepEqual(parseVoiceCommand('出A', snapshot()), play(14));
});

test('语音开关控制仍留给页面，不新增解析动作', () => {
  for (const text of ['关闭语音出牌', '停止语音', '开启语音出牌']) {
    assert.throws(() => parseCommand(text, snapshot()), undefined, text);
  }
});

test('引擎最终提交继续校验轮次、持牌、重复 ID、牌型和压过上家', () => {
  const state = {
    ...createGame(() => 0.5), phase: 'playing', current: 0, landlord: 0, highBid: 2,
    hands: [[card(3), card(3, 'heart'), card(4), card(14)], [card(13, 'heart')], [card(15, 'heart')]],
    bottom: [], lastPlay: null,
  };
  const before = structuredClone(state);
  const own = snapshot({ hand: state.hands[0] });
  assert.throws(() => applyAction(state, 0, parseCommand('不要不要', own)), /领出玩家不能不出/);
  assert.throws(() => applyAction({ ...state, current: 1 }, 0, parseCommand('出A', own)), /还没有轮到/);
  assert.throws(() => applyAction(state, 0, parseCommand('出牌', own, ['not-owned'])), /自己持有的牌/);
  assert.throws(() => applyAction(state, 0, parseCommand('出牌', own, [card(3).id, card(3).id])), /重复选择/);
  assert.throws(() => applyAction(state, 0, parseCommand('出牌', own, [card(3).id, card(4).id])), /合法牌型/);
  const target = [card(13, 'heart')];
  const following = { ...state, lastPlay: { player: 1, cards: target, combo: classify(target) } };
  assert.throws(() => applyAction(following, 0, parseCommand('出三', own)), /不能压过/);
  assert.deepEqual(state, before);
});

test('引擎最终提交仍拒绝不高于最高分的重复叫分', () => {
  const state = { ...createGame(() => 0.5), highBid: 2, highestBidder: 1, bids: [null, 2, null] };
  const action = parseCommand('两分两分', snapshot({ phase: 'bidding' }));
  assert.throws(() => applyAction(state, 0, action), /必须高于当前最高分/);
});

const idsForRanks = ranks => {
  const used = new Map();
  return ranks.map(rank => {
    const index = used.get(rank) ?? 0;
    used.set(rank, index + 1);
    return idsFor(rank, index + 1)[index];
  });
};

for (const [text, ranks, type] of [
  ['对齐', [7, 7], 'pair'],
  ['间', [14], 'single'],
  ['初对期', [7, 7], 'pair'],
  ['出两章间', [14, 14], 'pair'],
  ['三代一八代九', [8, 8, 8, 9], 'triple_single'],
  ['连队三到五', [3, 3, 4, 4, 5, 5], 'pair_straight'],
  ['飞鸡三到四带五和六', [3, 3, 3, 4, 4, 4, 5, 6], 'airplane_single'],
  ['王乍', [16, 17], 'rocket'],
  ['扎丹九', [9, 9, 9, 9], 'bomb'],
]) {
  test(`受限拼音完整指令：${text}`, () => {
    const action = parseCommand(text, snapshot(), idsFor(14));
    assert.deepEqual(action, { type: 'play', cardIds: idsForRanks(ranks) }, text);
    assert.equal(classify(action.cardIds.map(id => hand.find(item => item.id === id))).type, type, text);
  });
}

test('初排只提交已有选择的副本，无选择必须报错', () => {
  const selectedIds = [card(14, 'heart').id];
  const state = snapshot();
  const before = structuredClone(state);
  const action = parseCommand('初排', state, selectedIds);
  assert.deepEqual(action, { type: 'play', cardIds: selectedIds });
  assert.notEqual(action.cardIds, selectedIds);
  assert.throws(() => parseCommand('初排', state), /还没有选牌/);
  assert.deepEqual(state, before);
  assert.deepEqual(selectedIds, [card(14, 'heart').id]);
});

for (const [alias, rank] of [
  ['叁', 3], ['寺', 4], ['午', 5], ['溜', 6], ['期', 7], ['叭', 8],
  ['久', 9], ['石', 10], ['沟', 11], ['洁客', 11], ['全', 12], ['批旦', 12],
  ['烙K', 13], ['间', 14], ['艾思', 14], ['诶思', 14], ['儿', 15], ['凉', 15],
  ['晓亡', 16], ['达亡', 17],
]) {
  test(`同音牌点 ${alias} 只对应 ${rank}`, () => {
    for (const text of [alias, `出${alias}`, `初${alias}`, `初一章${alias}`]) {
      assert.deepEqual(parseCommand(text, snapshot(), idsFor(5)), play(rank), text);
    }
    assert.deepEqual(parseCommand(`宣择${alias}`, snapshot()), { type: 'select', cardIds: idsFor(rank) });
    if (rank < 16) {
      for (const text of [`初对${alias}`, `初两章${alias}`, `初${alias}${alias}`]) {
        assert.deepEqual(parseCommand(text, snapshot(), idsFor(5)), play(rank, 2), text);
      }
    }
  });
}

for (const text of ['初八', '初叭']) {
  test(`${text} 必须出八，不能退化为提交选中的 A`, () => {
    assert.deepEqual(parseCommand(text, snapshot(), idsFor(14)), play(8));
    assert.deepEqual(parseCommand(text, snapshot()), play(8));
    assert.throws(() => parseCommand(text, snapshot({ hand: [card(14)] }), idsFor(14)), /没有足够的八/);
  });
}

test('四 si 与十 shi 的同音、数量和序列端点严格区分', () => {
  for (const [text, rank] of [['初寺', 4], ['初石', 10], ['初四', 4], ['初十', 10]]) {
    assert.deepEqual(parseCommand(text, snapshot()), play(rank), text);
    const other = rank === 4 ? 10 : 4;
    assert.throws(() => parseCommand(text, snapshot({ hand: [card(other)] }), [card(other).id]), /没有足够的/, text);
  }
  assert.deepEqual(parseCommand('初寺章期', snapshot()), play(7, 4));
  assert.throws(() => parseCommand('初石章期', snapshot(), idsFor(14)), /重说/);
  assert.deepEqual(parseCommand('顺纸石到间', snapshot()), {
    type: 'play', cardIds: idsForRanks([10, 11, 12, 13, 14]),
  });
  assert.deepEqual(parseCommand('飞鸡叁到寺', snapshot()), {
    type: 'play', cardIds: idsForRanks([3, 3, 3, 4, 4, 4]),
  });
});

test('重复布要只过牌，重复步叫只不叫，二者不能互换阶段', () => {
  const bidding = snapshot({ phase: 'bidding' });
  for (const text of ['布要', '布要布要', '布要，布要', '步要布要', '请布要布要吧']) {
    assert.deepEqual(parseCommand(text, snapshot(), idsFor(14)), { type: 'pass' }, text);
    assert.throws(() => parseCommand(text, bidding, idsFor(14)), /叫分阶段/, text);
  }
  for (const text of ['步叫', '步叫步叫', '步叫，步叫', '布叫步叫', '请步叫步叫吧']) {
    assert.deepEqual(parseCommand(text, bidding), { type: 'bid', score: 0 }, text);
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), /重说/, text);
  }
});

test('同音叫分保留分值与重复，山及山分不能近音为三分', () => {
  const state = snapshot({ phase: 'bidding' });
  for (const [text, score] of [['衣芬衣芬', 1], ['凉芬凉芬', 2], ['叁芬叁芬', 3], ['叫叁芬叫叁芬', 3]]) {
    assert.deepEqual(parseCommand(text, state), { type: 'bid', score }, text);
  }
  for (const text of ['山', '山分', '山分山分', '叫山分', '寺分', '石分']) {
    assert.throws(() => parseCommand(text, state), /叫分阶段/, text);
  }
  for (const text of ['山', '初山', '初对山', '初珊']) {
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), /重说/, text);
  }
});

for (const [text, type] of [['提事', 'hint'], ['独排', 'read'], ['取笑', 'clear']]) {
  test(`同音辅助词 ${text} 保持 ${type}，最长完整词不能拆成牌点`, () => {
    const state = snapshot({ current: 1, phase: 'finished' });
    for (const phrase of [text, text.repeat(2), `请${text}吧`]) {
      assert.deepEqual(parseCommand(phrase, state, idsFor(14)), { type }, phrase);
    }
    assert.throws(() => parseCommand(`${text}初间`, snapshot(), idsFor(14)), /重说/);
    assert.throws(() => parseCommand(`初间${text}`, snapshot(), idsFor(14)), /重说/);
  });
}

test('拼音整句中的未知音节不能从前、中、后或组合牌中删除', () => {
  const state = snapshot();
  const selectedIds = idsFor(14);
  const before = structuredClone(state);
  for (const text of [
    '喵初间', '初喵间', '初间喵', '初对蓝莓期', '初对期蓝莓',
    '连队叁到蓝莓午', '飞鸡三到四带喵五和六', '蓝莓提事', '独排喵',
    '初zzz间', '初对期xyz', '请帮我随便初间', '初对山', '顺词三到七',
  ]) {
    assert.throws(() => parseCommand(text, state, selectedIds), undefined, text);
  }
  assert.deepEqual(state, before);
  assert.deepEqual(selectedIds, idsFor(14));
});

for (const text of ['初队', '三代一', '顺纸三到', '期代', '初一章']) {
  test(`不完整同音 ${text} 必须补全，不能出选中牌`, () => {
    for (const selectedIds of [[], idsFor(14)]) {
      assert.throws(() => parseCommand(text, snapshot(), selectedIds), /补全.*重说/, text);
    }
    assert.throws(() => parseVoiceCommand(text, snapshot(), idsFor(14), []), /补全.*重说/);
  });
}

test('正常 literal 的八、重复八、组合牌和选牌不被拼音重写', () => {
  for (const [text, ranks, type] of [
    ['八', [8], 'play'], ['出八', [8], 'play'], ['出八八', [8, 8], 'play'],
    ['三带一八带九', [8, 8, 8, 9], 'play'], ['选择对八', [8, 8], 'select'],
  ]) {
    assert.deepEqual(parseCommand(text, snapshot(), idsFor(14)), { type, cardIds: idsForRanks(ranks) }, text);
  }
});

test('literal 缺牌、非法牌型和指定牌型不符保留原错误，不猜牌或提交选择', () => {
  const noEight = snapshot({ hand: [card(14), card(14, 'heart')] });
  for (const text of ['八', '出八', '出八八', '出对八', '出两张八']) {
    assert.throws(() => parseCommand(text, noEight, idsFor(14)), /没有足够的八/, text);
  }
  for (const [text, pattern] of [
    ['出八九', /合法牌型/], ['出八八九九', /合法牌型/], ['顺子三到六', /合法牌型/],
    ['单张八八', /牌型不一致/], ['三带一八八八九九', /牌型不一致/],
  ]) {
    assert.throws(() => parseCommand(text, snapshot(), idsFor(14)), pattern, text);
  }
});

test('literal 非法序列顺子八到七保留端点错误，不重写八', () => {
  assert.throws(() => parseCommand('顺子八到七', snapshot(), idsFor(14)), /不能包含二或王.*从小到大/);
});

test('同音缺牌和数量不足不改猜其他牌或提交已选牌', () => {
  const state = snapshot({ hand: [card(7), card(14)] });
  for (const [text, pattern] of [
    ['初全', /没有足够的Q/], ['初对期', /没有足够的七/], ['出两章间', /没有足够的A/],
    ['初间间', /没有足够的A/], ['扎丹九', /没有足够的九/], ['王乍', /没有足够的小王/],
  ]) {
    assert.throws(() => parseCommand(text, state, idsFor(14)), pattern, text);
  }
  assert.throws(() => parseCommand('初间间间间间', snapshot(), idsFor(14)), /没有足够的A/);
  assert.throws(() => parseCommand('初期期午午', snapshot(), idsFor(14)), /合法牌型/);
});

test('同音出牌、选择和过牌仍校验回合、结算和叫分阶段', () => {
  for (const text of ['初排', '初对期', '宣择对期', '布要布要']) {
    assert.throws(() => parseCommand(text, snapshot({ current: 1 }), idsFor(14)), /还没轮到你/, text);
    assert.throws(() => parseCommand(text, snapshot({ phase: 'finished' }), idsFor(14)), /本局已结束/, text);
    assert.throws(() => parseCommand(text, snapshot({ phase: 'bidding' }), idsFor(14)), /叫分阶段/, text);
  }
  for (const text of ['步叫步叫', '叁芬叁芬']) {
    assert.throws(() => parseCommand(text, snapshot({ phase: 'bidding', current: 2 })), /还没轮到你/, text);
    assert.throws(() => parseCommand(text, snapshot({ phase: 'finished' })), /本局已结束/, text);
  }
});

test('同音叫分最终提交仍遵守最低叫分，零分不受最低分限制', () => {
  const state = {
    ...createGame(() => 0.5), highBid: 2, highestBidder: 1,
    bids: [null, 2, null], bidsTaken: 1,
  };
  const before = structuredClone(state);
  const bidding = snapshot({ phase: 'bidding' });
  for (const text of ['衣芬衣芬', '凉芬凉芬']) {
    assert.throws(() => applyAction(state, 0, parseCommand(text, bidding)), /必须高于当前最高分/, text);
  }
  assert.equal(applyAction(state, 0, parseCommand('步叫步叫', bidding)).bids[0], 0);
  const raised = applyAction(state, 0, parseCommand('叁芬叁芬', bidding));
  assert.equal(raised.highBid, 3);
  assert.equal(raised.landlord, 0);
  assert.deepEqual(state, before);
});

test('同音动作不能绕过引擎轮次、阶段、持牌、重复 ID、牌型或压制检查', () => {
  const state = {
    ...createGame(() => 0.5), phase: 'playing', current: 0, landlord: 0, highBid: 2,
    hands: [[card(3), card(3, 'heart'), card(4), card(14)], [card(13, 'heart')], [card(15, 'heart')]],
    bottom: [], lastPlay: null,
  };
  const before = structuredClone(state);
  const own = snapshot({ hand: state.hands[0] });
  const action = parseCommand('初间', own);
  assert.throws(() => applyAction(state, 0, parseCommand('布要布要', own)), /领出玩家不能不出/);
  assert.throws(() => applyAction({ ...state, current: 1 }, 0, action), /还没有轮到/);
  assert.throws(() => applyAction({ ...state, phase: 'finished' }, 0, action), /本局已经结束/);
  assert.throws(() => applyAction({ ...state, phase: 'bidding' }, 0, action), /叫分阶段只能叫分或不叫/);
  assert.throws(() => applyAction(state, 0, parseCommand('初排', own, ['not-owned'])), /自己持有的牌/);
  assert.throws(() => applyAction(state, 0, parseCommand('初排', own, [card(3).id, card(3).id])), /重复选择/);
  assert.throws(() => applyAction(state, 0, parseCommand('初排', own, [card(3).id, card(4).id])), /合法牌型/);
  const target = [card(13, 'heart')];
  const following = { ...state, lastPlay: { player: 1, cards: target, combo: classify(target) } };
  assert.throws(() => applyAction(following, 0, parseCommand('初叁', own)), /不能压过/);
  const next = applyAction(state, 0, action);
  assert.equal(next.hands[0].some(item => item.id === card(14).id), false);
  assert.deepEqual(state, before);
});

test('同音 ASR 牌点、数量、组合牌和辅助词的等价候选返回同一动作', () => {
  for (const [primary, alternatives, expected] of [
    ['初间', ['出A', '间', '初一章艾思'], play(14)],
    ['初对期', ['对齐', '出七七', '初两章期'], play(7, 2)],
    ['出两章间', ['初间间', '出对S'], play(14, 2)],
    ['宣择对期', ['选择七七', '选中两张七'], { type: 'select', cardIds: idsFor(7, 2) }],
    ['连队三到五', ['连对三到五'], { type: 'play', cardIds: idsForRanks([3, 3, 4, 4, 5, 5]) }],
    ['王乍', ['王炸', '大小王'], { type: 'play', cardIds: idsForRanks([16, 17]) }],
    ['扎丹九', ['炸弹九', '出九九九九'], play(9, 4)],
    ['提事', ['提示提示', '给个提示'], { type: 'hint' }],
    ['独排', ['读牌', '读手牌读手牌'], { type: 'read' }],
    ['取笑', ['取消选择', '取消取消'], { type: 'clear' }],
  ]) {
    assert.deepEqual(parseVoiceCommand(primary, snapshot(), [], alternatives), expected, primary);
  }
  assert.deepEqual(parseVoiceCommand('布要布要', snapshot(), idsFor(14), ['步要', '不要不要', '过牌']), { type: 'pass' });
  assert.deepEqual(parseVoiceCommand('步叫步叫', snapshot({ phase: 'bidding' }), [], ['不叫', '布叫布叫']), { type: 'bid', score: 0 });
  assert.deepEqual(parseVoiceCommand('叁芬叁芬', snapshot({ phase: 'bidding' }), [], ['三分', '叫三分']), { type: 'bid', score: 3 });
});

test('同音 ASR 组合牌等价时保留主候选或已选牌的 ID 顺序', () => {
  const expected = { type: 'play', cardIds: idsForRanks([3, 3, 3, 4, 4, 4, 5, 6]) };
  const phrase = '飞鸡三到四带五和六';
  assert.deepEqual(parseVoiceCommand(phrase, snapshot(), [], ['飞机三到四带六和五']), expected);
  const selectedIds = [...expected.cardIds].reverse();
  assert.deepEqual(parseVoiceCommand('初排', snapshot(), selectedIds, [phrase]), { type: 'play', cardIds: selectedIds });
  assert.deepEqual(parseVoiceCommand('初排', snapshot(), idsFor(14), ['初间', '出A']), play(14));
});

for (const [primary, alternatives, selectedIds] of [
  ['初间', ['初对间'], []],
  ['初期', ['初期期'], []],
  ['初间', ['初全'], []],
  ['初寺', ['初石'], []],
  ['宣择对期', ['初对期'], []],
  ['初排', ['初间'], idsFor(7)],
  ['宣择间', ['初排'], idsFor(14)],
  ['初排', ['初间'], [card(14, 'heart').id]],
  ['提事', ['独排'], []],
  ['布要布要', ['初间'], idsFor(14)],
]) {
  test(`同音 ASR 数量、点数、选择或提交冲突：${primary} / ${alternatives.join(' / ')}`, () => {
    assert.throws(() => parseVoiceCommand(primary, snapshot(), selectedIds, alternatives), /歧义.*重.*说/);
    assert.throws(() => parseVoiceCommand(alternatives[0], snapshot(), selectedIds, [primary]), /歧义.*重.*说/);
  });
}

test('同音 ASR 不叫和叫分冲突不能按主候选或分数自动决定', () => {
  const state = snapshot({ phase: 'bidding' });
  assert.throws(() => parseVoiceCommand('步叫步叫', state, [], ['叁芬']), /歧义/);
  assert.throws(() => parseVoiceCommand('叁芬', state, [], ['步叫步叫']), /歧义/);
  assert.throws(() => parseVoiceCommand('衣芬', state, [], ['凉芬']), /歧义/);
});

test('同音 ASR 缺牌及数量不足候选仍参与歧义，不按手牌猜点数', () => {
  const noAce = snapshot({ hand: [card(12)] });
  for (const [primary, alternatives] of [
    ['初间', ['初全']], ['初全', ['初间']], ['初全', ['出两章间']],
  ]) {
    assert.throws(() => parseVoiceCommand(primary, noAce, [], alternatives), /歧义/, primary);
  }
  const oneAce = snapshot({ hand: [card(14)] });
  assert.throws(() => parseVoiceCommand('初间', oneAce, [], ['出两章间']), /歧义/);
  assert.throws(() => parseVoiceCommand('出两章间', oneAce, [], ['初间']), /歧义/);
  assert.throws(() => parseVoiceCommand('初全', noAce, [], ['初寺', '初石']), /歧义/);
});

for (const text of ['步要初间', '布要布要初间', '步要布要初间', '请步要初间', '步要宣择期']) {
  test(`否定同音 ${text} 不能提交已选牌或被肯定 ASR 候选反转`, () => {
    for (const selectedIds of [[], idsFor(14)]) {
      assert.throws(() => parseCommand(text, snapshot(), selectedIds), /否定出牌.*重说/, text);
      assert.throws(() => parseVoiceCommand(text, snapshot(), selectedIds, ['初间']), /歧义/);
      assert.throws(() => parseVoiceCommand('初间', snapshot(), selectedIds, [text]), /歧义/);
      assert.throws(() => parseVoiceCommand(text, snapshot(), selectedIds, ['不要出尖', '布要布要初间']), /否定出牌.*重说/);
    }
  });
}

test('非命令句中的不或别不形成否定出牌，可使用唯一等价备选', () => {
  const state = snapshot();
  const selectedIds = idsFor(14);
  const before = structuredClone(state);
  for (const text of ['听不清', '识别不了', '不太清楚', '衣服布料']) {
    assert.throws(() => parseCommand(text, state, selectedIds), error => !/否定出牌/.test(error.message), text);
    assert.deepEqual(parseVoiceCommand(text, state, selectedIds, ['提事', '提示']), { type: 'hint' }, text);
    assert.deepEqual(parseVoiceCommand(text, state, selectedIds, ['初对期', '对齐']), play(7, 2), text);
    assert.deepEqual(parseVoiceCommand('初对期', state, selectedIds, [text, '对齐']), play(7, 2), text);
  }
  assert.deepEqual(state, before);
  assert.deepEqual(selectedIds, idsFor(14));
});

test('否定同音命令即使含未知尾部也不能由肯定备选反转', () => {
  const state = snapshot();
  const before = structuredClone(state);
  for (const text of [
    '布要初间还有杂音', '布要布要初间还有杂音', '请帮我布要初间还有杂音',
    '麻烦布能打初间还有杂音', '别宣择期还有杂音', '步初间还有杂音', '我布要宣中间还有杂音',
  ]) {
    for (const selectedIds of [[], idsFor(14)]) {
      assert.throws(() => parseCommand(text, state, selectedIds), /否定出牌.*重说/, text);
      assert.throws(() => parseVoiceCommand(text, state, selectedIds, ['初间']), /歧义/, text);
      assert.throws(() => parseVoiceCommand('初间', state, selectedIds, [text]), /歧义/, text);
      assert.throws(() => parseCommand(text, snapshot({ current: 1 }), selectedIds), /还没轮到你/, text);
      assert.throws(() => parseCommand(text, snapshot({ phase: 'bidding' }), selectedIds), /叫分阶段/, text);
      assert.throws(() => parseCommand(text, snapshot({ phase: 'finished' }), selectedIds), /本局已结束/, text);
    }
  }
  assert.deepEqual(state, before);
});

test('同音 ASR 无成功动作时保留主文本的缺牌、阶段和不完整错误', () => {
  const noAce = snapshot({ hand: [card(7)] });
  for (const [primary, state, selectedIds, alternatives] of [
    ['初间', noAce, [], ['出A', '初艾思']],
    ['初队', snapshot(), idsFor(14), ['三代一', '顺纸三到']],
    ['初对期', snapshot({ current: 1 }), [], ['初间', '布要布要']],
    ['初间', snapshot({ phase: 'finished' }), [], ['初全']],
    ['布要', snapshot({ phase: 'bidding' }), [], ['初间']],
    ['初对蓝莓期', snapshot(), idsFor(14), ['喵初间']],
  ]) {
    const expected = errorMessage(primary, state, selectedIds);
    assert.throws(() => parseVoiceCommand(primary, state, selectedIds, alternatives), error => error.message === expected, primary);
  }
  assert.deepEqual(parseVoiceCommand('听不清', snapshot(), [], ['初对期', '对齐']), play(7, 2));
});
