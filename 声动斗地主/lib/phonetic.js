import { pinyin } from './vendor/pinyin-pro.js';

const vocabulary = [
  '帮助', '语音帮助', '怎么说', '怎么出牌', '提示', '给个提示', '提示一下', '帮我选牌', '推荐出牌',
  '取消', '取消选择', '取消选牌', '清空选择', '读牌', '读手牌', '我的牌', '读一下手牌', '读一下我的牌', '我有什么牌',
  '不叫', '不抢', '过', '不叫地主', '叫地主', '抢地主', '不要', '不出', '要不起', '不跟', '过牌',
  '出牌', '打出', '出', '打出选中的牌', '出选中的牌', '确认出牌', '我要出', '我出', '选择', '选中', '选',
  '王炸', '火箭', '大小王', '炸弹', '炸', '三带一对', '三带一', '三带二', '三带对', '四带二单', '四带二对', '四带两对', '四带二',
  '顺子', '连对', '飞机带单', '飞机带对', '飞机', '单张', '单牌', '单', '三张',
  '请帮我', '麻烦帮我', '帮我', '请', '麻烦', '我', '不', '别', '不能',
  '三', '四', '五', '六', '七', '八', '九', '十', '勾', '圈', '皮蛋', '老k', '杰克', '艾斯', '诶斯', '尖', '二', '两', '小王', '大王',
  '零', '一', '叫', '抢', '分', '个', '张', '一对', '对子', '对', '带', '和', '加', '的', '到', '至'
];

function syllables(text) {
  return pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' });
}

const tokens = new Map();
let maxTokenLength = 0;
for (const [spoken, canonical] of [...vocabulary.map(word => [word, word]), ['顺纸', '顺子']]) {
  const parts = syllables(spoken);
  const key = parts.join('/');
  if (!tokens.has(key)) tokens.set(key, canonical);
  maxTokenLength = Math.max(maxTokenLength, parts.length);
}

export function hasPhoneticNegation(text) {
  return /^(?:(?:qing|ma\/fan)\/(?:bang\/wo\/)?|bang\/wo\/|wo\/)?(?:(?:bu\/yao|bu\/neng|bu|bie)\/)+(?:chu|da\/chu|xuan\/ze|xuan\/zhong|xuan)(?:\/|$)/.test(syllables(text).join('/'));
}

export function normalizePhoneticCommand(text) {
  const details = pinyin(text, { toneType: 'none', type: 'all', nonZh: 'consecutive' });
  const parts = details.map(part => part.isZh ? part.pinyin : part.origin);
  let normalized = '';
  for (let index = 0; index < parts.length;) {
    // Generating a courtesy suffix could erase 八 and commit previously selected cards.
    if (details[index].origin === '吧' || details[index].origin === '了') {
      normalized += details[index++].origin;
      continue;
    }
    let matched = false;
    for (let length = Math.min(maxTokenLength, parts.length - index); length > 0; length--) {
      const word = tokens.get(parts.slice(index, index + length).join('/'));
      if (!word) continue;
      normalized += word;
      index += length;
      matched = true;
      break;
    }
    if (matched) continue;
    if (/^[a-z0-9]+$/.test(parts[index])) { normalized += parts[index++]; continue; }
    return text;
  }
  return normalized;
}
