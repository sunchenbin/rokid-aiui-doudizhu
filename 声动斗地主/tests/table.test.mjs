import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as engine from '../lib/engine.js';
import { parseCommand, parseVoiceCommand } from '../lib/commands.js';

const root = new URL('../', import.meta.url);
const ink = await readFile(new URL('pages/table/index.ink', root), 'utf8');
const sources = await Promise.all(['match', 'native-voice', 'background-music', 'wallet'].map(name => readFile(new URL(`lib/${name}.js`, root), 'utf8')));
const flush = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };

function setup({ voiceReady = false } = {}) {
  let time = 10000;
  let nextId = 0;
  const timers = new Map();
  const tasks = [];
  const players = [];
  const speechPlayers = [];
  const later = (fn, delay, interval = 0) => {
    timers.set(++nextId, { fn, at: time + delay, interval });
    return nextId;
  };
  const advance = ms => {
    const end = time + ms;
    while (true) {
      const entries = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at);
      if (!entries.length) break;
      const [id, timer] = entries[0];
      time = timer.at;
      if (timer.interval) timer.at += timer.interval; else timers.delete(id);
      timer.fn();
    }
    time = end;
  };
  class SpeechAudioPlayer {
    constructor(task) {
      speechPlayers.push(this);
      task.player = this;
      this.audioPlayer = { onEnded: fn => { this.ended = fn; }, onError: fn => { this.error = fn; } };
    }
    play() { this.playing = true; }
    stop() { this.playing = false; }
    destroy() { this.destroyed = true; }
    emitEnded() { if (this.ended) this.ended(); }
    emitError() { if (this.error) this.error(new Error('audio unavailable')); }
  }
  class SpeechRecognition {
    start() { this.started = true; }
    abort() { this.aborted = true; }
  }
  class AudioPlayer {
    constructor() {
      players.push(this);
      this._volume = 0;
      this._playing = false;
    }
    onError(fn) { this._onError = fn; }
    set src(value) { this._src = value; }
    set loop(value) { this._loop = value; }
    set volume(value) { this._volume = value; }
    get volume() { return this._volume; }
    play() { this._playing = true; this.playCalls = (this.playCalls || 0) + 1; }
    pause() { this._playing = false; this.pauseCalls = (this.pauseCalls || 0) + 1; }
    destroy() { this.destroyed = true; }
  }
  const context = vm.createContext({
    console, ...engine, parseCommand, parseVoiceCommand, AudioPlayer, SpeechAudioPlayer, SpeechRecognition,
    Date: class extends Date { static now() { return time; } },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { synthesize(utterance) {
      let resolve;
      const task = { text: utterance.text, finished: new Promise(done => { resolve = done; }), resolve: () => resolve(), abort() { this.aborted = true; } };
      tasks.push(task);
      return Promise.resolve(task);
    } },
    setTimeout: (fn, delay) => later(fn, delay), clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => later(fn, delay, delay), clearInterval: id => timers.delete(id)
  });
  for (const [index, name] of ['createMatch', 'NativeVoice', 'BackgroundMusic', 'BeanWallet'].entries()) {
    const source = sources[index].replace(/^import .*;\n/gm, '').replace(/export (class|function|const)/g, '$1');
    vm.runInContext(`(() => { ${source}\nthis.${name} = ${name}; })();`, context);
  }
  vm.runInContext(ink.match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .*;\n/gm, '').replace('export default', 'this.page ='), context);
  const page = context.page;
  page.data = structuredClone(page.data);
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad();
  page.startGame();
  if (voiceReady) {
    page.setData({ voiceReady: true });
    page.scheduleListening();
  }
  const key = (code, repeat = false, kind = 'onKeyUp') => {
    let prevented = false;
    page[kind]({ code, repeat, preventDefault() { prevented = true; } });
    return prevented;
  };
  return { page, advance, key, tasks, timers, players, speechPlayers };
}

function result(...texts) {
  return Object.assign(texts.map(transcript => ({ transcript })), { isFinal: true });
}

test('模式页不渲染牌桌控制区，单机入口才创建牌局', () => {
  assert.match(ink, /class="header \{\{gameMode === 'online' \? 'online-header' : 'local-header'\}\}" ink:if="\{\{appView === 'table'\}\}"/);
  assert.match(ink, /class="notice-bar" ink:if="\{\{gameMode === 'online'\}\}"/);
  assert.match(ink, /\.local-header \{ height: 57px; \}/);
  assert.match(ink, /\.mode-panel \{[^}]*width: min\(420px, calc\(100% - 24px\)\)[^}]*box-sizing: border-box/);
  assert.match(ink, /class="room-list-page"/);
  assert.match(ink, /class="mode-panel online-lobby-panel"/);
  assert.match(ink, /\.online-lobby-panel \{[^}]*width: 66\.66vw[^}]*height: 260px/);
  assert.match(ink, /class="room-wait-page"/);
  assert.match(ink, /\.room-list-page \{[^}]*width: 100%/);
  assert.match(ink, /\.room-grid \{[^}]*gap: 14px/);
  assert.match(ink, /\.room-list-page \.room-card \{[^}]*height: 64px/);
  assert.match(ink, /\.room-wait-page \{[^}]*width: 66%/);
  assert.match(ink, /\.room-grid \{[^}]*grid-template-columns: repeat\(4, 1fr\)[^}]*overflow-y: scroll/);
  assert.match(ink, /\.room-list-page \.room-card \{[^}]*width: auto[^}]*box-sizing: border-box/);
  assert.doesNotMatch(ink, /id="send-chat"/);
  assert.match(ink, /id="exit-room"/);
  assert.match(ink, /const ONLINE_HTTP = 'https:\/\/530285jxdh76\.vicp\.fun\/doudizhu'/);
  assert.match(ink, /const ONLINE_WS = 'wss:\/\/530285jxdh76\.vicp\.fun\/doudizhu\/v1\/ws'/);
  assert.doesNotMatch(ink, /doudizhu-test/);
  assert.match(ink, /class="mode-header" ink:if="\{\{appView !== 'table'\}\}"/);
  assert.match(ink, /class="control-dock" ink:if="\{\{appView === 'table' && !showHelp && !confirmRestart\}\}"/);
  assert.doesNotMatch(ink, /id="online-match"/);
  assert.doesNotMatch(ink, /class="checkin-hint"/);
  assert.match(ink, /class="settings-grid"[\s\S]*id="check-in"/);
  assert.match(ink, /id="back-mode-select" bindtap="showModeSelect"/);
  assert.match(ink, /class="settings-overlay" ink:if="\{\{appView === 'table' && showSettings\}\}"/);
  assert.match(ink, /\.settings-grid \{[^}]*grid-template-columns: 1fr 1fr/);
  assert.match(ink, /\.header \{[^}]*height: 80px[^}]*box-sizing: border-box/);
  assert.doesNotMatch(ink, /滑动换项 · 确认执行/);
  assert.match(ink, /\.top-row \{[^}]*height: 36px/);
  assert.doesNotMatch(ink, /chatPressTimer = setTimeout/);
  assert.match(ink, /id="replay" ink:if="\{\{finished\}\}" bindtap="replayGame"/);
  assert.doesNotMatch(ink, /id="exit-agent"/);
  assert.match(ink, /\.replay-button \{[^}]*width: 76px[^}]*height: 22px/);
  assert.match(ink, /id="cancel-match" bindtap="backOnlineLobby"/);
  assert.match(ink, /this\.match\?\.listLobby\(\)/);
  assert.match(ink, /id="replay" ink:if="\{\{finished\}\}" bindtap="replayGame"/);
  assert.doesNotMatch(ink, /id="exit-agent"/);
  assert.doesNotMatch(ink, /滑动确认执行/);
  assert.doesNotMatch(ink, /ROKID CARD TABLE/);
  assert.match(ink, /\.header-tools \{[^}]*position: absolute[^}]*right: 0/);
  assert.match(ink, /\.tool-button \{[^}]*width: 44px[^}]*height: 24px[^}]*font-size: 10px/);
  assert.match(ink, /\.brand-block \{[^}]*width: 96px/);
  assert.match(ink, /\.header-tools \.status \{ display: none; \}/);
  assert.match(ink, /\.table-layout \{[^}]*background-color: transparent/);
  assert.match(ink, /button \{[^}]*background-color: transparent[^}]*box-shadow: none/);
  assert.match(ink, /\.primary \{ background-color: transparent/);
  assert.match(ink, /\.settings-overlay \{[^}]*background-color: #00000099/);
  assert.match(ink, /\.settings-dialog \{[^}]*background-color: #10200f/);
  assert.match(ink, /\.hand \{[^}]*background-color: transparent/);
  assert.match(ink, /\.card \{[^}]*width: 33px[^}]*height: 36px[^}]*background-color: transparent[^}]*font-size: 15px[^}]*box-shadow: none/);
  assert.match(ink, /const labels = \{[^}]*10: '10'/);
  assert.match(ink, /rank-ten \{ font-size: 11px/);
  assert.match(ink, /\.card-face \{[^}]*font-size: 13px/);
  assert.match(ink, /\.selected \{[^}]*background-color: transparent[^}]*box-shadow: none/);
  assert.match(ink, /\.table-surface \{[^}]*height: 62px[^}]*flex-direction: row/);
  assert.match(ink, /\.message \{[^}]*height: 15px[^}]*white-space: nowrap/);
  assert.match(ink, /id="turn-countdown-button" ink:if="\{\{gameMode === 'online' && myTurn\}\}"/);
  assert.match(ink, /id="turn-countdown-button"/);
  assert.match(ink, /\.turn-countdown-button \{[^}]*width: 26px[^}]*max-width: 26px[^}]*height: 26px[^}]*max-height: 26px/);
  const { page } = setup();
  page.showModeSelect();
  assert.equal(page.data.appView, 'mode-select');
  assert.deepEqual(Array.from(page.getFocusTargets(), target => target.id), ['start-local', 'start-online']);
  page.startGame();
  assert.equal(page.data.appView, 'table');
  assert.ok(page.getFocusTargets().some(target => target.id === 'settings'));
  assert.equal(page.getFocusTargets().some(target => target.id === 'restart'), false);
  page.toggleSettings();
  assert.equal(page.data.showSettings, true);
  assert.ok(page.getFocusTargets().some(target => target.id === 'restart'));
  assert.ok(page.getFocusTargets().some(target => target.id === 'back-mode-select'));
  page.showModeSelect();
  assert.equal(page.data.appView, 'mode-select');
  page.onUnload();
});

test('联网欢乐豆使用服务端钱包，签到不改本地钱包', async () => {
  const { page } = setup();
  let walletCalls = 0;
  let checkInCalls = 0;
  page.setData({ gameMode: 'online', checkInReady: true });
  let serverBeans = 13900;
  page.match = { wallet: async () => { walletCalls++; return { beans: serverBeans, canCheckIn: serverBeans === 13900, nextCheckInAt: Date.now() }; }, checkIn: async () => { checkInCalls++; serverBeans = 14900; return { claimed: true, beans: serverBeans, canCheckIn: false, nextCheckInAt: Date.now() + 3600000 }; }, close() {} };
  await page.syncWallet();
  assert.equal(page.data.beans, 13900);
  await page.checkIn();
  assert.equal(page.data.beans, 14900);
  assert.equal(walletCalls, 1);
  assert.equal(checkInCalls, 1);
  page.onUnload();
});

test('聊天入口、收音发送和播报已移除，游戏语音仍可使用', () => {
  const { page } = setup();
  assert.doesNotMatch(ink, /startChatComposer|sendChat|receiveChat|id="start-chat"|id="retry-chat"/);
  assert.equal(typeof page.command, 'function');
  assert.equal(page.startChatComposer, undefined);
  page.onUnload();
});

test('首次打开默认开启自动语音，轮到玩家时自动启动收音', () => {
  const { page, advance } = setup();
  assert.equal(page.data.voiceReady, true);
  assert.equal(page.data.autoVoice, true);
  assert.equal(page.voice.active, false);
  page.setData({ voiceTranscript: '上一句' });
  advance(400);
  assert.equal(page.data.voiceTranscript, '');
  assert.equal(page.voice.active, true);
  assert.equal(page.voice.recognition.started, true);
  page.onUnload();
});

test('一次滑动的两个keyup只移动一项，正常连续滑动仍可逐项操作', () => {
  const { page, advance, key } = setup();
  assert.equal(page.data.focusId, 'bid-0');
  key('ArrowRight', false, 'onKeyDown');
  key('ArrowRight');
  assert.equal(page.data.focusId, 'bid-1');
  advance(70); key('ArrowRight');
  assert.equal(page.data.focusId, 'bid-1');
  advance(330); key('ArrowRight');
  assert.equal(page.data.focusId, 'bid-2');
  advance(400); key('ArrowRight', true);
  assert.equal(page.data.focusId, 'bid-2');
  advance(400); key('ArrowLeft');
  assert.equal(page.data.focusId, 'bid-1');
  assert.equal(page.data.focusElementId, '');
  page.onUnload();
});

test('镜腿仅在选中语音按钮时切换，同次 GlobalHook 与 tap 只执行一次', () => {
  const { page, advance, key } = setup({ voiceReady: true });
  page.cancelListening();
  assert.equal(page.data.autoVoice, true);
  assert.equal(page.voice.active, false);

  // 非语音按钮焦点的镜腿操作不改变模式。
  page.syncFocus('bid-1');
  key('GlobalHook');
  advance(500);
  assert.equal(page.data.autoVoice, true);

  // 聚焦“关闭语音”后，镜腿切换一次；随后宿主补发的 tap 被合并。
  page.syncFocus('listen');
  key('GlobalHook');
  advance(300);
  assert.equal(page.data.autoVoice, false);
  page.listen();
  assert.equal(page.data.autoVoice, false);

  // 超过合并窗口后，下一次已聚焦的镜腿操作重新开启。
  advance(700);
  key('GlobalHook');
  advance(300);
  assert.equal(page.data.autoVoice, true);
  page.onUnload();
});

test('对话框、重开、后台和退出不会遗留定时状态；普通返回仍交给系统', () => {
  for (const action of ['toggleHelp', 'restart', 'startGame', 'onHide', 'onUnload']) {
    const { page, advance, key, timers } = setup();
    assert.equal(key('Backspace'), false);
    page[action](); advance(800);
    assert.equal(page.data.autoVoice, true, action);
    if (action === 'toggleHelp' || action === 'restart') {
      assert.equal(key('Backspace'), true);
      assert.equal(page.data.showHelp || page.data.confirmRestart, false);
    }
    page.onUnload();
    assert.equal(timers.size, 0);
  }
});

test('实际收音事件驱动状态，识别候选进入页面且未收完整不提交', async () => {
  const { page, advance } = setup({ voiceReady: true });
  advance(400);
  const recognition = page.voice.recognition;
  assert.equal(page.voice.active, true);
  recognition.onstart();
  recognition.onaudiostart();
  assert.equal(page.voice.active, true);
  assert.equal(page.data.voiceInputVisible, true);
  assert.equal(page.data.voiceInputText, '请说出语音出牌指令...');
  const first = result('三分三分', '叫三分');
  recognition.onresult({ resultIndex: 0, results: [first] });
  assert.equal(page.data.voiceTranscript, '三分三分');
  assert.equal(page.data.voiceInputText, '三分三分');
  assert.equal(page.voice.active, true);
  const revision = page.snapshot.revision;
  advance(449); assert.equal(page.snapshot.revision, revision);
  advance(1); await flush();
  assert.equal(page.snapshot.phase, 'playing');
  assert.equal(page.snapshot.landlord, 0);
  assert.equal(page.voice.speaking, true);
  page.onUnload();
});

test('无法解析的语音在错误播报期间保留原始转写，重新收音后恢复提示', async () => {
  const { page, advance, tasks, speechPlayers } = setup({ voiceReady: true });
  advance(400);
  const recognition = page.voice.recognition;
  recognition.onaudiostart();
  recognition.onresult({ resultIndex: 0, results: [result('初队')] });
  recognition.onend();
  await flush();
  assert.equal(page.data.voiceTranscript, '初队');
  assert.equal(page.data.voiceInputVisible, true);
  assert.equal(page.data.voiceInputText, '初队');
  assert.equal(page.voice.speaking, true);
  tasks.at(-1).resolve();
  await flush();
  speechPlayers.at(-1).emitEnded();
  await flush();
  advance(400);
  assert.equal(page.voice.active, true);
  assert.equal(page.data.voiceInputVisible, true);
  assert.equal(page.data.voiceInputText, '请说出语音出牌指令...');
  page.onUnload();
});

test('叫分、提示、确认出牌不改变安全边界，错误指令不提交', async () => {
  const { page } = setup({ voiceReady: true });
  page.setAutoVoice(false); page.toggleMute();
  await page.command('三分三分');
  assert.equal(page.snapshot.phase, 'playing');
  const revision = page.snapshot.revision;
  await page.command('提示提示');
  assert.equal(page.snapshot.revision, revision);
  assert.ok(page.selected.size);
  assert.equal(page.data.focusId, 'play');
  await page.command('出对');
  assert.equal(page.snapshot.revision, revision);
  assert.match(page.data.message, /补全/);
  await page.command('不要出A');
  assert.equal(page.snapshot.revision, revision);
  await page.command('出牌', revision - 1);
  assert.equal(page.snapshot.revision, revision);
  const count = page.snapshot.hand.length;
  await page.command('出牌');
  assert.equal(page.snapshot.revision, revision + 1);
  assert.ok(page.snapshot.hand.length < count);
  const opponentRevision = page.snapshot.revision;
  await page.command('出S');
  assert.equal(page.snapshot.revision, opponentRevision);
  assert.match(page.data.message, /还没轮到你/);
  page.onUnload();
});

test('拼音容错贯通收音到出牌，否定、候选冲突和缺失牌面不提交', async () => {
  const { page, advance } = setup({ voiceReady: true });
  page.toggleMute();
  await page.command('叫地煮');
  assert.equal(page.snapshot.phase, 'playing');
  const card = page.snapshot.hand.find(card => card.rank !== 13);
  const spoken = { 3: '叁', 4: '肆', 5: '伍', 6: '陆', 7: '期', 8: '巴', 9: '久', 10: '拾', 11: '杰客', 12: '全', 14: '间', 15: '贰', 16: '小汪', 17: '大汪' }[card.rank];
  const literal = engine.rankLabel(card.rank);
  const revision = page.snapshot.revision;
  page.selectCard({ currentTarget: { id: card.id } });
  await page.command(`步要初${spoken}`, revision, [`出${literal}`]);
  assert.equal(page.snapshot.revision, revision);
  assert.match(page.data.message, /歧义/);
  await page.command(`布要初${spoken}还有杂音`, revision, [`出${literal}`]);
  assert.equal(page.snapshot.revision, revision);
  assert.match(page.data.message, /歧义/);
  await page.command('初队');
  assert.equal(page.snapshot.revision, revision);
  assert.match(page.data.message, /补全/);
  await page.command('取笑选择');
  assert.equal(page.selected.size, 0);
  advance(400);
  const recognition = page.voice.recognition;
  recognition.onaudiostart();
  recognition.onspeechstart();
  recognition.onresult({ resultIndex: 0, results: [result(`初${spoken}`, `出${literal}`)] });
  assert.equal(page.snapshot.revision, revision);
  recognition.onspeechend();
  advance(450); await flush();
  assert.equal(page.snapshot.revision, revision + 1);
  assert.equal(page.snapshot.lastPlay.cards.length, 1);
  assert.equal(page.snapshot.lastPlay.cards[0].rank, card.rank);
  page.onUnload();
});

test('背景音乐自动播放，合成、实际播报、等待开麦和收音只降音不暂停', async () => {
  const { page, advance, tasks, players, speechPlayers } = setup();
  const music = players[0];
  page.setAutoVoice(false);
  advance(500);
  assert.equal(music.playCalls, 1);
  assert.equal(music.volume, 0.15);
  assert.equal(music.pauseCalls || 0, 0);
  page.listen();
  assert.equal(page.data.voiceReady, true);
  assert.equal(page.voice.active, true);
  assert.equal(music.volume, 0.03);
  const recognition = page.voice.recognition;
  recognition.onresult({ resultIndex: 0, results: [result('三分')] });
  recognition.onend();
  await flush();
  assert.equal(page.snapshot.phase, 'playing');
  assert.equal(page.voice.speaking, true);
  assert.equal(music.volume, 0.03);
  assert.equal(music.pauseCalls || 0, 0);
  tasks[0].resolve();
  await flush();
  speechPlayers.at(-1).emitEnded();
  await flush();
  advance(400);
  assert.equal(page.voice.speaking, false);
  assert.equal(page.voice.active, true);
  assert.equal(music.volume, 0.03);
  assert.equal(music.pauseCalls || 0, 0);
  page.setAutoVoice(false);
  advance(500);
  assert.equal(music.volume, 0.15);
  assert.equal(music.pauseCalls || 0, 0);
  page.onUnload();
});

test('欢乐豆结算复用引擎单人分，按牌局 ID 去重并更新页面余额', () => {
  const { page } = setup();
  const before = page.data.beans;
  const won = {
    ...page.snapshot,
    matchId: 'wallet-win',
    phase: 'finished',
    landlord: 0,
    result: { winningSide: 'landlord', scores: [6, -3, -3] }
  };
  page.settleBeans(won);
  assert.equal(page.data.beans, before + 600);
  assert.equal(page.data.settlementText, '本局+600欢乐豆');
  page.settleBeans(won);
  assert.equal(page.data.beans, before + 600);

  const lost = {
    ...won,
    matchId: 'wallet-loss',
    landlord: 1,
    result: { winningSide: 'landlord', scores: [-3, 6, -3] }
  };
  page.settleBeans(lost);
  assert.equal(page.data.beans, before + 300);
  assert.equal(page.data.settlementText, '本局-300欢乐豆');
  page.onUnload();
});

test('机器人状态卡固定两行高度，长动作文本截断而不挤压牌桌', () => {
  assert.match(ink, /class="opponent-title"/);
  assert.match(ink, /class="muted opponent-action"/);
  assert.match(ink, /\.opponent \{[^}]*height: 42px[^}]*overflow: hidden/);
  assert.match(ink, /\.opponent-title, \.opponent-action \{[^}]*white-space: nowrap[^}]*text-overflow: ellipsis/);
  assert.match(ink, /\.notice-bar \{[^}]*height: 20px[^}]*overflow: hidden/);
  assert.match(ink, /\.notice-text \{[^}]*white-space: nowrap[^}]*text-overflow: ellipsis/);
});

test('高频按钮常驻，低频设置收纳进弹框且不在滚动区域', () => {
  const scroll = ink.match(/<scroll-view[\s\S]*?<\/scroll-view>/)[0];
  assert.doesNotMatch(scroll, /id="(?:bid-[0-3]|play|pass|hint|close-help|confirm-restart|cancel-restart|music)"/);
  for (const id of ['bid-0', 'bid-1', 'bid-2', 'bid-3', 'play', 'pass', 'hint', 'close-help', 'music']) {
    assert.ok(ink.includes(`id="${id}"`), id);
  }
  assert.match(ink, /\.header \{[^}]*height: 80px[^}]*flex-shrink: 0/);
  assert.match(ink, /\.control-dock \{ flex-shrink: 0/);
  assert.doesNotMatch(ink, /id="voice-banner"/);
  for (const id of ['play', 'listen']) {
    const tag = ink.match(new RegExp(`<button id="${id}"[^>]*>`))[0];
    assert.doesNotMatch(tag, /primary/);
  }
  const { page } = setup();
  const ids = page.getFocusTargets().map(target => target.id);
  assert.equal(ids[ids.length - 1], 'settings');
  assert.equal(ids.includes('help'), false);
  page.toggleSettings();
  assert.ok(page.getFocusTargets().some(target => target.id === 'help'));
  page.toggleSettings();
  page.toggleHelp();
  assert.deepEqual(Array.from(page.getFocusTargets(), target => target.id), ['close-help']);
  assert.equal(page.data.focusElementId, '');
  page.onUnload();
});


test('终局联网快照立即更新顶部余额，设置焦点不越界且签到反馈在弹框内', async () => {
  const { page } = setup();
  page.setAutoVoice(false);
  const localBalance = page.wallet.snapshot().balance;
  const snapshot = structuredClone(page.snapshot);
  Object.assign(snapshot, { mode: 'online', selfSeat: 2, current: 2, landlord: 0, winner: 0, phase: 'finished', revision: 99,
    result: { scores: [24, -12, -12], winningSide: 'landlord' }, wallet: { beans: 4200, canCheckIn: true, nextCheckInAt: 0 } });
  page.setData({ gameMode: 'online', beans: 5400 });
  page.receive(snapshot);
  assert.equal(page.data.beans, 4200);
  assert.equal(page.wallet.snapshot().balance, localBalance);
  page.toggleSettings();
  const ids = Array.from(page.getFocusTargets(), t => t.id);
  assert.equal(ids.includes('start-chat'), false);
  page.syncFocus('read'); page.moveFocus(1);
  assert.equal(page.data.focusId, 'check-in');
  page.match = { checkIn: async () => ({ claimed: true, beans: 5200, canCheckIn: false, nextCheckInAt: 3600000 }), close() {} };
  await page.activateFocus();
  assert.equal(page.data.beans, 5200);
  assert.match(page.data.checkInFeedback, /签到成功/);
  assert.equal(page.wallet.snapshot().balance, localBalance);
  page.onUnload();
});

test('从联网模式切回单机牌局时立即重读本地欢乐豆', () => {
  const { page } = setup();
  page.wallet = { snapshot: () => ({ balance: 17000, canCheckIn: true, nextCheckInAt: Date.now() }) };
  page.setData({ gameMode: 'online', beans: 11000 });
  page.match = { close() {} };
  page.startGame();
  assert.equal(page.data.gameMode, 'local');
  assert.equal(page.data.beans, 17000);
  page.onUnload();
});

test('联网钱包不可用时禁止降级签到本地钱包', async () => {
  const { page } = setup();
  const before = page.wallet.snapshot();
  page.setData({ gameMode: 'online' });
  page.match = { close() {} };
  await page.checkIn();
  assert.match(page.data.checkInFeedback, /联网钱包尚未连接/);
  assert.equal(page.wallet.snapshot().balance, before.balance);
  page.onUnload();
});

test('牌桌消息绑定牌局状态而非加入房间的旧提示', () => {
  assert.match(ink, /settlementText \|\| status/);
  assert.doesNotMatch(ink, /settlementText \|\| onlineStatus/);
  const { page } = setup();
  page.setAutoVoice(false);
  page.setData({ gameMode: 'online', onlineStatus: '正在加入房间…', appView: 'online-matching' });
  page.receive({ ...page.snapshot, mode: 'online', selfSeat: 0 });
  assert.equal(page.data.appView, 'table');
  assert.equal(page.data.onlineStatus, '已进入联网牌局');
  assert.match(page.data.status, /叫地主/);
  page.onUnload();
});
