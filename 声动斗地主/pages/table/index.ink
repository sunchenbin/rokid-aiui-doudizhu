<script def>
{
  "navigationBarTitleText": "声动牌桌 · 单机斗地主"
}
</script>

<script setup>
import { createMatch } from '../../lib/match.js';
import { classify, describeCards, rankLabel } from '../../lib/engine.js';
import { parseCommand, parseVoiceCommand } from '../../lib/commands.js';
import { NativeVoice } from '../../lib/native-voice.js';
import { BackgroundMusic } from '../../lib/background-music.js';
import { BeanWallet } from '../../lib/wallet.js';
import { OnlineMatch } from '../../lib/online-match.js';
import { AudioPlayer } from 'audio';
import { createOpenAPI } from 'open';

const labels = { 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2', 16: '小王', 17: '大王' };
const SWIPE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const SWIPE_BURST_MS = 200;
const SWIPE_STEP_MS = 350;
const TAP_DELAY_MS = 300;
const TAP_MERGE_MS = 650;
const SWIPE_TAP_GUARD_MS = 350;
const ONLINE_HTTP = 'https://530285jxdh76.vicp.fun/doudizhu';
const ONLINE_WS = 'wss://530285jxdh76.vicp.fun/doudizhu/v1/ws';

export default {
  data: {
    appView: 'mode-select',
    status: '请选择游戏模式',
    message: '单机模式无需网络；联网模式使用 Rokid 账号标识进入房间。',
    onlineLoading: false,
    onlineError: '',
    lobbyRooms: [],
    lobbyActiveGames: 0,
    waitingPlayers: [],
    profileName: '',
    profileAvatar: '',
    cards: [],
    opponents: [],
    bottomText: '底牌：待揭晓',
    deskText: '等待叫地主',
    selectionText: '滑动或点击选牌，再确认出牌',
    myTurn: true,
    bidding: true,
    finished: false,
    canPass: false,
    canPlay: false,
    bidOne: true,
    bidTwo: true,
    bidThree: true,
    listening: false,
    voicePhase: 'starting',
    voicePrompt: '准备收音，请稍候。',
    voiceTranscript: '',
    voiceTranscriptSticky: false,
    voiceInputVisible: false,
    voiceInputText: '',
    autoVoice: true,
    voiceReady: false,
    voiceBlocked: false,
    muted: false,
    musicEnabled: true,
    musicError: '',
    beans: 10000,
    checkInReady: true,
    checkInText: '签到领1000',
    checkInFeedback: '',
    settlementText: '',
    gameMode: 'local',
    onlineMatchMode: '',
    onlineRoomId: '',
    onlineStatus: '单机练习可离线畅玩',
    role: '待定',
    showHelp: false,
    confirmRestart: false,
    showSettings: false,
    focusId: '',
    focusElementId: '',
    focusLabel: '',
    turnSecondsLeft: 0,
    voiceText: '自动语音已开启，轮到你时会自动聆听。'
  },

  onLoad() {
    this.selected = new Set();
    this.wallet = new BeanWallet();
    this.syncWallet();
    this.initMusic();
    this.voice = new NativeVoice((text, active, phase, transcript = '') => {
      if (this.disposed) return;
      const startedListening = phase === 'listening';
      const receivedTranscript = transcript !== '';
      this.setData({
        ...(text ? { voiceText: text } : {}),
        ...(phase === 'starting' || startedListening ? { voiceTranscript: '', voiceTranscriptSticky: false } : {}),
        ...(receivedTranscript ? { voiceTranscript: transcript, voiceTranscriptSticky: false } : {}),
        listening: active,
        voiceBlocked: this.voice.blocked
      });
      this.updateVoicePrompt();
      if (this.snapshot) this.syncFocus();
    }, () => this.syncSpeechTurn(), () => this.syncMusic());
    this.setData({ voiceReady: true });
    this.syncFocus();
  },

  applyWallet(state, mode) {
    if (this.disposed || this.data.gameMode !== mode) return;
    const balance = mode === 'online' ? state.beans : state.balance;
    if (!Number.isFinite(balance)) throw new Error('欢乐豆余额数据无效。');
    const minutes = Math.max(1, Math.ceil((state.nextCheckInAt - Date.now()) / 60000));
    this.setData({ beans: balance, checkInReady: state.canCheckIn,
      checkInText: state.canCheckIn ? '签到送1000豆' : `${minutes}分后签到` });
  },

  async syncWallet() {
    const mode = this.data.gameMode;
    if (mode === 'online') {
      const match = this.match;
      if (!match?.wallet) return;
      try {
        const state = await match.wallet();
        if (match === this.match) this.applyWallet(state, mode);
      } catch (error) { if (mode === this.data.gameMode) this.setData({ onlineStatus: error.message }); }
      return;
    }
    const state = this.wallet.snapshot();
    this.applyWallet(state, 'local');
    if (this.checkInTimer != null) clearTimeout(this.checkInTimer);
    this.checkInTimer = null;
    if (!state.canCheckIn) this.checkInTimer = setTimeout(() => this.syncWallet(), Math.max(0, state.nextCheckInAt - Date.now()));
  },

  async checkIn() {
    if (this.checkInPending) return;
    this.checkInPending = true;
    const mode = this.data.gameMode;
    const match = this.match;
    this.setData({ checkInFeedback: '正在签到…' });
    try {
      let result;
      if (mode === 'online') {
        if (!match?.checkIn) throw new Error('联网钱包尚未连接，请稍后重试。');
        result = await match.checkIn();
        if (match !== this.match || mode !== this.data.gameMode) return;
        this.applyWallet(result, 'online');
      } else {
        result = this.wallet.checkIn();
        this.applyWallet(this.wallet.snapshot(), 'local');
      }
      this.setData({ checkInFeedback: result.claimed ? '签到成功，获得1000欢乐豆。' : '本周期已签到。' });
    } catch (error) {
      if (mode === this.data.gameMode) this.setData({ checkInFeedback: error.message || '签到失败，请稍后重试。' });
    } finally {
      this.checkInPending = false;
      if (!this.disposed) this.syncFocus();
    }
  },

  settleBeans(snapshot) {
    if (snapshot.phase !== 'finished' || !snapshot.result) return;
    const settlement = this.wallet.settle(snapshot.matchId, snapshot.result.scores[Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0]);
    if (!settlement.applied) return;
    const direction = settlement.delta >= 0 ? '+' : '';
    this.setData({ settlementText: `本局${direction}${settlement.delta}欢乐豆`, message: `${snapshot.result.winningSide === (snapshot.landlord === 0 ? 'landlord' : 'farmers') ? '获胜' : '失利'}，${direction}${settlement.delta}欢乐豆。` });
    this.syncWallet();
  },

  initMusic() {
    this.music = new BackgroundMusic(AudioPlayer, message => {
      if (this.disposed) return;
      this.setData({ musicEnabled: false, musicError: `音乐不可用：${message}` });
      if (this.snapshot) this.syncFocus();
    });
  },

  updateVoicePrompt() {
    if (!this.voice || this.hidden || this.disposed) return;
    let phase = 'idle';
    let prompt = this.data.finished ? '本局结束，可再来一局。' : '等待对手，暂不收音。';
    if (this.data.showHelp || this.data.confirmRestart) prompt = '收音已暂停，返回牌桌后恢复。';
    else if (this.voice.speaking) { phase = 'speaking'; prompt = '正在播报 · 结束后再说'; }
    else if (this.voice.active) {
      phase = this.voice.phase;
      prompt = phase === 'listening' ? (this.data.bidding ? '请说话：一分 / 二分 / 三分 / 不叫' : '请说话：出对七 / 提示 / 不要') : phase === 'processing' ? '正在识别 · 请稍候' : '准备收音 · 等“请说话”再开口';
    } else if (this.pendingCommands) { phase = 'processing'; prompt = '正在处理指令 · 请稍候'; }
    else if (!this.data.voiceReady) { phase = 'off'; prompt = '轻触镜腿或点击“开启语音”启用自动语音。'; }
    else if (!this.data.autoVoice) { phase = 'off'; prompt = '语音已关闭 · 轻触镜腿开启'; }
    else if (this.voice.blocked) { phase = 'error'; prompt = this.data.voiceText; }
    else if (this.listenTimer != null) { phase = 'starting'; prompt = '准备收音 · 等“请说话”再开口'; }
    const receivingInput = this.voice.active && ['starting', 'listening', 'processing'].includes(this.voice.phase);
    const keepRejectedInputVisible = this.voice.speaking && this.data.voiceTranscriptSticky && !!this.data.voiceTranscript;
    this.setData({
      voicePhase: phase,
      voicePrompt: prompt,
      voiceInputVisible: receivingInput || keepRejectedInputVisible,
      voiceInputText: this.data.voiceTranscript || '请说出语音出牌指令...'
    });
  },

  syncMusic() {
    if (!this.music || !this.voice) return;
    const voiceBusy = this.voice.speaking || this.voice.active || this.listenTimer != null || !!this.pendingCommands;
    this.music.setPlaying(this.data.musicEnabled && !this.hidden && !this.disposed, voiceBusy ? 0.03 : 0.15);
    this.updateVoicePrompt();
  },

  exitAgent() {
    this.showModeSelect();
    if (typeof this.finish === 'function') this.finish();
  },

  toggleSettings() {
    if (this.hidden || this.disposed || this.data.confirmRestart || this.data.showHelp) return;
    const open = !this.data.showSettings;
    if (open) this.setData({ checkInFeedback: '' });
    if (open) this.cancelListening();
    this.setData({ showSettings: open });
    this.syncFocus(open ? 'read' : 'settings');
    if (!open) this.scheduleListening();
  },

  toggleMusic() {
    const enabled = !this.data.musicEnabled;
    if (enabled && this.data.musicError) { this.music.destroy(); this.initMusic(); }
    this.setData({ musicEnabled: enabled, musicError: '' });
    this.syncMusic();
    this.syncFocus();
  },

  replayGame() {
    if (this.data.gameMode === 'online' && this.onlineProfile) return this.startOnline(this.data.onlineMatchMode || 'match.bot-practice');
    return this.startGame();
  },

  startGame() {
    if (this.hidden || this.disposed) return;
    this.clearTap();
    if (this.unsubscribe) this.unsubscribe();
    if (this.match) this.match.close();
    this.cancelListening();
    this.voice.close();
    this.selected.clear();
    this.lastRevision = -1;
    this.setData({ confirmRestart: false, showHelp: false, showSettings: false, focusId: '', settlementText: '' });
    this.setData({ appView: 'table', gameMode: 'local', onlineStatus: '', });
    this.syncWallet();
    this.match = createMatch({ botDelay: 3000 });
    this.unsubscribe = this.match.subscribe(snapshot => this.receive(snapshot));
  },

  showModeSelect() {
    if (this.match) { this.match.close(); this.match = null; }
    if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null; }
    this.cancelListening();
    this.selected.clear();
    this.snapshot = null;
    this.setData({ appView: 'mode-select', status: '请选择游戏模式', message: '单机模式无需网络；联网模式使用 Rokid 账号标识进入房间。', onlineLoading: false, onlineError: '', showSettings: false, focusId: '' });
    this.syncFocus();
  },

  async prepareOnlineLobby() {
    if (this.hidden || this.disposed || this.data.onlineLoading) return;
    this.setData({ onlineLoading: true, onlineError: '', onlineStatus: '正在检查网络和 Rokid 账号…' });
    try {
      // navigator.onLine may be stale while AIUI forwards HTTPS through the phone.
      // The registration request below is the authoritative connectivity check.
      const api = await createOpenAPI();
      const profile = await api.account.getProfile();
      if (!profile?.accountId) throw new Error('未获取到 Rokid 账号标识，暂时无法进入联网模式。');
      const response = await fetch(`${ONLINE_HTTP}/v1/register?account=${encodeURIComponent(profile.accountId)}&name=${encodeURIComponent(profile.userName || 'Rokid玩家')}`, { method: 'POST' });
      if (!response.ok) throw new Error('联机服务暂不可用，请稍后再试。');
      const registration = await response.json();
      this.onlineProfile = { accountId: profile.accountId, name: profile.userName || 'Rokid玩家' };
      this.setData({ appView: 'online-lobby', onlineLoading: false, onlineStatus: `已注册为 ${registration.displayName}，请选择匹配方式。`, profileName: registration.displayName, profileAvatar: profile.headIcon || '', beans: registration.wallet.beans, checkInReady: registration.wallet.canCheckIn, focusId: '' });
      this.syncFocus();
    } catch (error) {
      this.setData({ onlineLoading: false, onlineError: error.message || '联网检查失败。', onlineStatus: error.message || '联网检查失败。' });
      this.syncFocus();
    }
  },

  startOnline(mode) {
    if (!this.onlineProfile || this.hidden || this.disposed) return;
    if (this.unsubscribe) this.unsubscribe();
    if (this.match) this.match.close();
    this.cancelListening();
    this.selected.clear();
    this.lastRevision = -1;
    const matching = mode === 'match.join';
    this.setData({ appView: matching ? 'online-matching' : 'table', gameMode: 'online', onlineMatchMode: mode, onlineStatus: mode === 'match.bot-practice' ? '已进入机器人陪练房' : '正在匹配真人玩家…', status: mode === 'match.bot-practice' ? '机器人陪练' : '真人匹配中', settlementText: '', focusId: '' });
    this.match = new OnlineMatch({ endpoint: ONLINE_WS, accountId: this.onlineProfile.accountId, name: this.onlineProfile.name, onStatus: text => this.setData({ onlineStatus: text }) });
    this.match.onLobby = lobby => this.receiveLobby(lobby);
    this.match.onRoom = room => this.receiveWaitingRoom(room);
    this.unsubscribe = this.match.subscribe(snapshot => this.receive(snapshot));
    this.match.connect(mode);
    this.syncWallet();
    this.syncFocus();
  },

  startBotPractice() { this.startOnline('match.bot-practice'); },
  startPlayerMatch() {
    if (!this.onlineProfile || this.hidden || this.disposed) return;
    this.setData({ appView: 'online-matching', gameMode: 'online', onlineMatchMode: 'match.join', onlineStatus: '正在连接房间大厅…', focusId: '' });
    if (!this.match) {
      this.match = new OnlineMatch({ endpoint: ONLINE_WS, accountId: this.onlineProfile.accountId, name: this.onlineProfile.name, onStatus: text => this.setData({ onlineStatus: text }) });
      this.unsubscribe = this.match.subscribe(snapshot => this.receive(snapshot));
      this.match.onLobby = lobby => this.receiveLobby(lobby);
      this.match.onRoom = room => this.receiveWaitingRoom(room);
      this.match.connect('match.join');
    } else {
      this.match.onLobby = lobby => this.receiveLobby(lobby);
      this.match.onRoom = room => this.receiveWaitingRoom(room);
      this.match.connect('match.join');
    }
    this.syncFocus();
  },
  receiveLobby(lobby) {
    this.setData({ lobbyRooms: lobby.rooms || [], lobbyActiveGames: lobby.activeGames || 0 });
    if (this.data.appView !== 'online-matching') return;
    const current = (lobby.rooms || []).find(room => room.roomId === this.data.onlineRoomId);
    if (current) this.receiveWaitingRoom(current);
    else if (!this.data.onlineRoomId) this.setData({ onlineStatus: `等待房 ${lobby.rooms?.length || 0} 个 · 进行中 ${lobby.activeGames || 0} 个` });
    this.syncFocus();
  },
  receiveWaitingRoom(room) {
    if (this.data.appView !== 'online-matching') return;
    this.setData({ onlineRoomId: room.roomId, waitingPlayers: room.players || [], onlineStatus: `房间 ${room.roomId} 等待中：${room.members}/3` });
    this.syncFocus();
  },
  createOnlineRoom() { this.match?.createRoom(); this.setData({ onlineStatus: '正在创建房间…' }); },
  joinOnlineRoom(eventOrRoomId) {
    const roomId = typeof eventOrRoomId === 'string' ? eventOrRoomId : eventOrRoomId?.currentTarget?.id?.replace(/^join-room-/, '');
    if (!roomId) return;
    this.match?.joinRoom(roomId);
    this.setData({ onlineStatus: '正在加入房间…' });
  },
  backOnlineLobby() {
    this.match?.leave();
    this.setData({ appView: 'online-lobby', gameMode: 'online', onlineRoomId: '', waitingPlayers: [], lobbyRooms: [], lobbyActiveGames: 0, settlementText: '', message: '请选择机器人陪练或真人匹配。', status: '联网大厅', onlineStatus: '已连接联网大厅', focusId: '' });
    this.syncFocus();
  },
  cancelOnlineMatch() {
    if (this.match?.leave) this.match.leave();
    this.setData({ appView: 'online-matching', onlineRoomId: '', waitingPlayers: [], onlineStatus: '正在刷新等待房间…', lobbyRooms: [], focusId: '' });
    this.match?.listLobby();
    this.syncFocus();
  },

  receive(snapshot) {
    if (this.disposed) return;
    const changed = snapshot.revision !== this.lastRevision;
    this.snapshot = snapshot;
    if (snapshot.mode === 'online') this.setData({ appView: 'table', onlineRoomId: '', waitingPlayers: [], onlineStatus: '已进入联网牌局' });
    if (changed) { this.selected.clear(); this.cancelListening(); }
    const mySeat = Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0;
    const myTurn = snapshot.current === mySeat;
    this.syncTurnCountdown(snapshot.turnDeadlineAt);
    let status = snapshot.phase === 'bidding' ? '叫地主' : snapshot.phase === 'finished' ? '本局结束' : `${snapshot.players[snapshot.current].name}的回合`;
    let deskText = snapshot.lastPlay ? `${snapshot.players[snapshot.lastPlay.player].name}：${describeCards(snapshot.lastPlay.cards)}` : '新一轮，自由出牌';
    let message = myTurn ? '轮到你。说提示选牌，再说出牌确认。' : '电脑正在思考，你可以先选好牌。';
    if (snapshot.phase === 'bidding') { deskText = `当前最高叫分：${snapshot.highBid}`; message = myTurn ? '请说一分、二分、三分或不叫。' : '等待电脑叫分。'; }
    if (snapshot.phase === 'finished') {
      const myScore = snapshot.result?.scores?.[mySeat] ?? 0;
      const won = myScore > 0;
      const beansDelta = snapshot.mode === 'online' ? myScore * 100 : myScore * 100;
      deskText = `${snapshot.winner === snapshot.landlord ? '地主' : '农民'}获胜，最终${snapshot.multiplier}倍`;
      message = `${won ? '你赢了' : myScore < 0 ? '你输了' : '本局平局'} · ${beansDelta >= 0 ? '+' : ''}${beansDelta}欢乐豆`;
      this.setData({ settlementText: `本局${beansDelta >= 0 ? '+' : ''}${beansDelta}欢乐豆` });

    }
    this.setData({
      status: `${status} · ${snapshot.multiplier}倍 · ${snapshot.mode === 'online' ? '联机' : '单机'}`, 
      bottomText: snapshot.bottom.length ? `底牌：${snapshot.bottom.map(card => rankLabel(card.rank)).join('、')}` : '底牌：待揭晓',
      opponents: snapshot.players.filter(player => player.id !== mySeat).map(player => ({ ...player, active: snapshot.current === player.id })),
      role: snapshot.players[mySeat].role,
      deskText, message, myTurn,
      bidding: snapshot.phase === 'bidding',
      finished: snapshot.phase === 'finished',
      canPass: snapshot.phase === 'playing' && myTurn && !!snapshot.lastPlay,
      bidOne: myTurn && snapshot.highBid < 1,
      bidTwo: myTurn && snapshot.highBid < 2,
      bidThree: myTurn && snapshot.highBid < 3
    });
    this.updateCards();
    if (changed && this.lastRevision >= 0 && snapshot.lastEvent) {
      const event = snapshot.lastEvent;
      let text = `${snapshot.players[event.player] ? snapshot.players[event.player].name : '牌桌'}，${event.text}`;
      if (snapshot.phase === 'finished') text += `。${deskText}`;
      else if (myTurn) text += snapshot.phase === 'bidding' ? '。轮到你叫分' : '。轮到你出牌';
      this.voice.say(text);
    }
    this.lastRevision = snapshot.revision;
    if (snapshot.mode !== 'online') this.settleBeans(snapshot);
    if (snapshot.mode === 'online' && snapshot.wallet) this.applyWallet(snapshot.wallet, 'online');
    if (!myTurn || snapshot.phase === 'finished') this.setData({ voiceText: !this.data.voiceReady ? '轻触镜腿或点击“开启语音”，之后轮到你时会自动聆听。' : this.data.autoVoice ? (snapshot.phase === 'finished' ? '本局结束，语音将在下一局自动开启。' : '自动语音已开启，轮到你时自动聆听。') : '语音出牌已关闭，轻触镜腿可开启。' });
    this.syncSpeechTurn();
  },

  syncTurnCountdown(deadline) {
    if (this.turnTicker != null) clearInterval(this.turnTicker);
    this.turnTicker = null;
    const update = () => {
      const seconds = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0;
      this.setData({ turnSecondsLeft: seconds });
      if (!seconds && this.turnTicker != null) { clearInterval(this.turnTicker); this.turnTicker = null; }
    };
    update();
    if (deadline) this.turnTicker = setInterval(update, 1000);
  },

  updateCards() {
    const chosen = this.snapshot.hand.filter(card => this.selected.has(card.id));
    const combo = chosen.length ? classify(chosen) : null;
    this.setData({
      cards: this.snapshot.hand.map(card => ({ ...card, label: this.selected.has(card.id) ? `[${card.rank === 16 ? '小' : card.rank === 17 ? '大' : labels[card.rank] || card.rank}]` : labels[card.rank] || String(card.rank), selected: this.selected.has(card.id), className: 'card' })),
      selectionText: chosen.length ? `已选${chosen.length}张：${combo ? describeCards(chosen) : '尚未组成合法牌型'}` : '滑动或点击选牌，再确认出牌',
      canPlay: this.snapshot.phase === 'playing' && this.snapshot.current === (Number.isInteger(this.snapshot.selfSeat) ? this.snapshot.selfSeat : 0) && !!combo
    });
    this.syncFocus();
  },

  getFocusTargets() {
    if (this.data.appView === 'mode-select') return [{ id: 'start-local', label: '单机练习' }, { id: 'start-online', label: '联网模式' }];
    if (this.data.appView === 'online-lobby') return [{ id: 'online-bots', label: '机器人陪练' }, { id: 'online-players', label: '真人匹配' }, { id: 'back-mode-select', label: '返回模式选择' }];
    if (this.data.appView === 'online-matching') {
      if (this.data.onlineRoomId) return [{ id: 'exit-room', label: '退出房间' }, { id: 'cancel-match', label: '返回大厅' }];
      return [{ id: 'create-room', label: '创建房间' }, ...this.data.lobbyRooms.slice(0, 12).map(room => ({ id: `join-room-${room.roomId}`, label: `${room.hostName}的房间 ${room.members}/3` })), { id: 'cancel-match', label: '返回大厅' }];
    }
    if (this.data.confirmRestart) return [{ id: 'cancel-restart', label: '继续本局' }, { id: 'confirm-restart', label: '确认重开' }];
    if (this.data.showHelp) return [{ id: 'close-help', label: '返回牌桌' }];
    if (this.data.showSettings) {
      const settings = [{ id: 'read', label: '读手牌' }];
      
      settings.push({ id: 'check-in', label: this.data.checkInText });
      settings.push({ id: 'mute', label: this.data.muted ? '开启播报' : '关闭播报' }, { id: 'music', label: this.data.musicEnabled ? '关闭音乐' : '开启音乐' }, { id: 'restart', label: this.snapshot.phase === 'finished' ? '再来一局' : '重新发牌' }, { id: 'help', label: '帮助' }, { id: 'back-mode-select', label: '返回模式选择' }, { id: 'close-settings', label: '关闭设置' });
      return settings;
    }
    if (this.data.finished) return [{ id: 'replay', label: '再来一局' }, { id: 'settings', label: '设置' }];
    const snapshot = this.snapshot;
    const targets = [];
    if (snapshot.phase === 'bidding' && snapshot.current === (Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0)) {
      for (const score of [0, 1, 2, 3]) {
        if (score === 0 || score > snapshot.highBid) targets.push({ id: `bid-${score}`, label: score ? `叫${score}分` : '不叫' });
      }
    }
    if (snapshot.phase === 'playing') {
      snapshot.hand.forEach((card, index) => targets.push({ id: card.id, label: `第${index + 1}张 ${rankLabel(card.rank)}${this.selected.has(card.id) ? '，已选' : '，未选'}` }));
      if (snapshot.current === (Number.isInteger(snapshot.selfSeat) ? snapshot.selfSeat : 0)) {
        if (this.data.canPass) targets.push({ id: 'pass', label: '不要' });
        targets.push({ id: 'hint', label: '提示选牌' });
        if (this.data.canPlay) targets.push({ id: 'play', label: '确认出牌' });
      }
    }
    targets.push({ id: 'listen', label: !this.data.voiceReady || !this.data.autoVoice ? '开启语音出牌' : this.data.voiceBlocked ? '重试语音' : '关闭语音出牌' }, { id: 'settings', label: '设置' });
    return targets;
  },

  syncFocus(preferred = this.data.focusId) {
    const targets = this.getFocusTargets();
    const target = targets.find(item => item.id === preferred) || targets[0];
    const hand = this.snapshot?.hand || [];
    this.setData({
      focusId: target.id,
      focusElementId: hand.some(card => card.id === target.id) ? 'hand' : target.id === 'read' ? 'read' : '',
      focusLabel: target.label,
      cards: this.data.cards.map(card => ({ ...card, className: `card${card.selected ? ' selected' : ''}${card.id === target.id ? ' focused' : ''}` }))
    });
  },

  moveFocus(step) {
    const targets = this.getFocusTargets();
    if (!targets.length) return;
    const index = targets.findIndex(item => item.id === this.data.focusId);
    const target = targets[(index + step + targets.length) % targets.length];
    this.syncFocus(target.id);
  },

  activateFocus() {
    const id = this.data.focusId;
    if (!this.getFocusTargets().some(item => item.id === id)) { this.syncFocus(); return; }
    if (id.startsWith('bid-')) return this.bid({ currentTarget: { id } });
    if (this.snapshot?.hand?.some(card => card.id === id)) return this.selectCard({ currentTarget: { id } });
    const actions = { replay: 'replayGame', 'create-room': 'createOnlineRoom', 'exit-room': 'cancelOnlineMatch', 'start-local': 'startGame', 'start-online': 'prepareOnlineLobby', 'online-bots': 'startBotPractice', 'online-players': 'startPlayerMatch', 'back-mode-select': 'showModeSelect', 'cancel-match': 'backOnlineLobby', pass: 'pass', hint: 'hint', play: 'play', read: 'readHand', 'check-in': 'checkIn', settings: 'toggleSettings', 'close-settings': 'toggleSettings', listen: 'listen', mute: 'toggleMute', music: 'toggleMusic', restart: 'restart', help: 'toggleHelp', 'close-help': 'toggleHelp', 'cancel-restart': 'cancelRestart', 'confirm-restart': 'startGame' };
    if (id.startsWith('join-room-')) return this.joinOnlineRoom(id.slice('join-room-'.length));
    return this[actions[id]]();
  },

  clearTap() {
    if (this.tapTimer != null) clearTimeout(this.tapTimer);
    this.tapTimer = null;
  },

  noteSwipe() {
    this.lastSwipeAt = Date.now();
    this.clearTap();
  },

  queueTap() {
    const now = Date.now();
    if (now - (this.lastSwipeAt ?? -Infinity) < SWIPE_TAP_GUARD_MS || now - (this.lastTapAt ?? -Infinity) < TAP_MERGE_MS) return;
    this.lastTapAt = now;
    this.clearTap();
    this.tapTimer = setTimeout(() => {
      this.tapTimer = null;
      if (Date.now() - (this.lastSwipeAt ?? -Infinity) >= SWIPE_TAP_GUARD_MS) this.listen();
    }, TAP_DELAY_MS);
  },

  canToggleVoiceFromTemple() {
    return !this.data.showHelp && !this.data.confirmRestart && this.data.focusId === 'listen';
  },

  onKeyDown(event) {
    if (this.hidden || this.disposed) return;
    if (event.code === 'GlobalHook') {
      event.preventDefault();
      return;
    }
    if (!SWIPE_KEYS.includes(event.code)) return;
    event.preventDefault();
    this.noteSwipe();
  },

  onKeyUp(event) {
    if (this.hidden || this.disposed) return;
    if (event.code === 'Backspace') {
      if (!this.data.confirmRestart && !this.data.showHelp) return;
      event.preventDefault();
      this.clearTap();
      if (this.data.confirmRestart) this.cancelRestart(); else this.toggleHelp();
      return;
    }
    if (!['GlobalHook', 'Enter', ...SWIPE_KEYS].includes(event.code)) return;
    event.preventDefault();
    if (SWIPE_KEYS.includes(event.code)) {
      const now = Date.now();
      this.noteSwipe();
      const gap = now - (this.lastSwipeUpAt ?? -Infinity);
      this.lastSwipeUpAt = now;
      if (event.repeat || gap < SWIPE_BURST_MS || now - (this.lastSwipeStepAt ?? -Infinity) < SWIPE_STEP_MS) return;
      this.lastSwipeStepAt = now;
      this.moveFocus(event.code === 'ArrowUp' || event.code === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.repeat) return;
    if (event.code === 'GlobalHook') {
      const now = Date.now();
      if (now - (this.lastGlobalHookAt ?? -Infinity) < 450) {
        this.lastGlobalHookAt = -Infinity;
        this.clearTap();
        this.toggleSettings();
        return;
      }
      this.lastGlobalHookAt = now;
      // A temple touch only toggles voice after the voice button is focused.
      // queueTap merges a duplicate bindtap dispatched for the same touch.
      if (this.canToggleVoiceFromTemple()) this.queueTap();
      return;
    }
    this.clearTap();
    this.activateFocus();
  },

  onVoiceWakeup(event) {
    if (this.hidden || this.disposed || !this.snapshot) return;
    event.preventDefault();
    this.clearTap();
    if (this.data.showHelp || this.data.confirmRestart) return;
    this.setAutoVoice(true, true);
  },

  selectCard(event) {
    if (this.hidden || this.disposed || this.data.confirmRestart || this.data.showHelp || this.snapshot.phase === 'finished') return;
    const id = event.currentTarget.id;
    if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
    this.updateCards();
  },

  async command(text, revision = this.snapshot.revision, alternatives = []) {
    if (this.hidden || this.disposed || this.data.confirmRestart || this.data.showHelp) return;
    this.pendingCommands = (this.pendingCommands || 0) + 1;
    this.cancelListening();
    const match = this.match;
    try {
      if (revision !== this.snapshot.revision) throw new Error('牌局已更新，请重新确认指令。');
      const control = String(text).replace(/[\s，。！？、,.!?]/g, '');
      if (/^(关闭|停止|退出|取消)语音(出牌|模式)?$/.test(control)) { this.setAutoVoice(false); return; }
      if (/^(开启|打开|启用)语音(出牌|模式)?$/.test(control)) { this.setAutoVoice(true); return; }
      const command = alternatives.length ? parseVoiceCommand(text, this.snapshot, Array.from(this.selected), alternatives) : parseCommand(text, this.snapshot, Array.from(this.selected));
      if (command.type === 'help') { this.toggleHelp(); return; }
      if (command.type === 'clear') { this.selected.clear(); this.updateCards(); this.voice.say('已取消选择，请继续说指令。'); return; }
      if (command.type === 'read') { this.readHand(); return; }
      if (command.type === 'hint') {
        const ids = await match.suggest();
        if (this.hidden || this.disposed || this.data.confirmRestart || this.data.showHelp || match !== this.match || revision !== this.snapshot.revision) return;
        this.selected = new Set(ids);
        this.updateCards();
        this.syncFocus(ids.length ? 'play' : 'pass');
        const message = ids.length ? `建议${describeCards(this.snapshot.hand.filter(card => this.selected.has(card.id)))}。说出牌或按确认键。` : (!this.snapshot.lastPlay ? '你现在是领出，可以选择任意合法牌。' : '没有能压过的牌，请说不要。');
        this.setData({ message });
        this.voice.say(message);
        return;
      }
      if (command.type === 'select') {
        this.selected = new Set(command.cardIds);
        this.updateCards();
        this.syncFocus('play');
        const message = `${this.data.selectionText}。说出牌确认，或继续选牌。`;
        this.setData({ message });
        this.voice.say(message);
        return;
      }
      await match.send(command, revision);
    } catch (error) {
      if (this.hidden || this.disposed || match !== this.match) return;
      this.setData({ message: error.message, voiceTranscriptSticky: !!this.data.voiceTranscript });
      this.voice.say(error.message);
    } finally {
      this.pendingCommands--;
      this.syncSpeechTurn();
    }
  },

  // Ink 0.18 still dispatches taps on disabled buttons.
  bid(event) {
    const score = Number(event.currentTarget.id.slice(4));
    if (this.snapshot.phase !== 'bidding' || this.snapshot.current !== (Number.isInteger(this.snapshot.selfSeat) ? this.snapshot.selfSeat : 0) || (score !== 0 && score <= this.snapshot.highBid)) return;
    this.command(score === 0 ? '不叫' : `${score}分`);
  },
  play() { if (this.data.canPlay) this.command('出牌'); },
  pass() { if (this.data.canPass) this.command('不要'); },
  hint() { if (this.snapshot.phase === 'playing' && this.snapshot.current === (Number.isInteger(this.snapshot.selfSeat) ? this.snapshot.selfSeat : 0)) this.command('提示'); },
  syncSpeechTurn() {
    if (!this.match || this.hidden || this.disposed || this.data.showHelp || this.data.confirmRestart) return;
    // Restart the full viewing interval only after speech has actually finished.
    if (this.voice.speaking && this.snapshot.current !== 0) this.match.pause();
    else if (this.match.paused) this.match.resume();
    this.scheduleListening();
  },
  canListen() {
    return this.data.voiceReady && this.data.autoVoice && !this.hidden && !this.disposed && !this.data.confirmRestart && !this.data.showHelp && this.snapshot && this.snapshot.current === (Number.isInteger(this.snapshot.selfSeat) ? this.snapshot.selfSeat : 0) && this.snapshot.phase !== 'finished' && !this.pendingCommands && !this.voice.active && !this.voice.speaking && !this.voice.blocked;
  },
  scheduleListening(immediate = false) {
    if (this.listenTimer != null) clearTimeout(this.listenTimer);
    this.listenTimer = null;
    if (!this.canListen()) { this.syncMusic(); return; }
    const start = () => {
      this.listenTimer = null;
      if (!this.canListen()) return;
      const revision = this.snapshot.revision;
      const match = this.match;
      const session = this.listenSession;
      this.voice.listen((text, alternatives) => {
        if (session !== this.listenSession || match !== this.match) return;
        return this.command(text, revision, alternatives);
      });
      this.syncFocus();
    };
    if (immediate) start();
    else this.listenTimer = setTimeout(start, 400);
  },
  cancelListening() {
    if (this.listenTimer != null) clearTimeout(this.listenTimer);
    this.listenTimer = null;
    this.listenSession = (this.listenSession || 0) + 1;
    this.voice.stop();
  },
  setAutoVoice(enabled, immediate = false) {
    this.clearTap();
    this.setData({ autoVoice: enabled, voiceBlocked: false, ...(enabled && immediate ? { voiceReady: true } : {}) });
    this.voice.blocked = false;
    if (!enabled) {
      this.cancelListening();
      this.setData({ voiceText: '语音出牌已关闭，轻触镜腿或说乐奇可重新开启；播报不受影响。' });
    } else {
      if (!this.voice.active) this.setData({ voiceText: this.snapshot.phase === 'finished' ? '自动语音已开启，下一局自动聆听。' : this.snapshot.current === 0 ? '自动语音已开启，播报结束后请直接说指令。' : '自动语音已开启，轮到你时自动聆听。' });
      this.scheduleListening(immediate);
    }
    this.syncFocus();
  },
  listen() {
    if (this.hidden || this.disposed || this.data.confirmRestart || this.data.showHelp) return;
    const now = Date.now();
    // GlobalHook and bindtap can describe one physical temple touch.
    // A direct button tap cancels the queued GlobalHook delivery and becomes
    // the single state transition for that touch.
    if (this.tapTimer != null) this.clearTap();
    if (now - (this.lastVoiceToggleAt ?? -Infinity) < TAP_MERGE_MS) return;
    this.lastVoiceToggleAt = now;
    this.setAutoVoice(!this.data.voiceReady || !this.data.autoVoice || this.voice.blocked, true);
  },
  readHand() {
    this.cancelListening();
    const counts = new Map();
    this.snapshot.hand.forEach(card => counts.set(card.rank, (counts.get(card.rank) || 0) + 1));
    const message = `你的手牌：${Array.from(counts).map(([rank, count]) => `${count}张${rankLabel(rank)}`).join('，')}`;
    this.setData({ message });
    this.voice.say(message);
    this.syncSpeechTurn();
  },
  toggleMute() {
    this.voice.enabled = !this.voice.enabled;
    if (!this.voice.enabled) this.voice.silence();
    this.setData({ muted: !this.voice.enabled });
    this.syncFocus();
    this.syncSpeechTurn();
  },
  restart() {
    this.clearTap();
    this.setData({ showSettings: false });
    if (this.snapshot.phase === 'finished') { this.startGame(); return; }
    this.cancelListening();
    this.voice.close();
    this.match.pause();
    this.setData({ confirmRestart: true, showHelp: false });
    this.syncMusic();
    this.syncFocus('cancel-restart');
  },
  cancelRestart() {
    this.setData({ confirmRestart: false });
    this.syncFocus('restart');
    if (!this.hidden && !this.disposed) this.match.resume();
    this.scheduleListening();
  },
  toggleHelp() {
    this.clearTap();
    this.cancelListening();
    this.voice.close();
    this.setData({ showSettings: false, showHelp: !this.data.showHelp });
    this.syncFocus(this.data.showHelp ? 'close-help' : 'help');
    if (this.data.showHelp) this.match.pause();
    else if (!this.hidden && !this.disposed) this.match.resume();
    this.scheduleListening();
  },
  onShow() {
    if (this.disposed) return;
    this.hidden = false;
    this.syncWallet();
    if (this.match && !this.data.showHelp && !this.data.confirmRestart) this.match.resume();
    this.scheduleListening();
  },
  onHide() { if (this.checkInTimer != null) clearTimeout(this.checkInTimer); this.checkInTimer = null; this.clearTap(); this.hidden = true; this.syncMusic(); if (this.match) this.match.pause(); if (this.voice) { this.cancelListening(); this.voice.close(); } },
  onUnload() { if (this.turnTicker != null) clearInterval(this.turnTicker); this.turnTicker = null; if (this.checkInTimer != null) clearTimeout(this.checkInTimer); this.checkInTimer = null; this.clearTap(); this.disposed = true; if (this.unsubscribe) this.unsubscribe(); if (this.match) this.match.close(); if (this.voice) { this.cancelListening(); this.voice.close(); } if (this.music) this.music.destroy(); }
};
</script>

<page>
  <view class="table-layout">
    <view class="header {{gameMode === 'online' ? 'online-header' : 'local-header'}}" ink:if="{{appView === 'table'}}">
      <view class="top-row"><view class="brand-block"><text class="title">声动牌桌</text></view><view class="header-tools"><button id="listen" class="tool-button {{focusId === 'listen' ? 'focused' : ''}}" bindtap="listen">{{!voiceReady || !autoVoice ? '语音开' : voiceBlocked ? '语音重试' : '语音关'}}</button><button id="settings" bindtap="toggleSettings" class="tool-button {{focusId === 'settings' ? 'focused' : ''}}">设置</button></view></view>
      <view class="wallet-row"><text class="beans">欢乐豆 {{beans}}</text></view>
      <view class="notice-bar" ink:if="{{gameMode === 'online'}}"><text class="notice-label">牌桌消息</text><text class="notice-text">{{settlementText || status}}</text></view>
    </view>
    <view class="mode-header" ink:if="{{appView !== 'table'}}"><text>声动牌桌</text></view>
    <scroll-view class="screen" scroll-y="{{true}}" scroll-into-view="{{focusElementId}}">
      <view class="mode-panel" ink:if="{{appView === 'mode-select'}}">
        <text class="mode-title">选择游戏模式</text>
        <text class="mode-copy">单机练习不需要网络，离线也可畅玩。</text>
        <button id="start-local" bindtap="startGame" class="{{focusId === 'start-local' ? 'focused' : ''}}">单机练习</button>
        <text class="mode-copy">联网模式会读取 Rokid 账号标识与昵称，先检查网络并注册后进入房间。</text>
        <button id="start-online" bindtap="prepareOnlineLobby" disabled="{{onlineLoading}}" class="{{focusId === 'start-online' ? 'focused' : ''}}">{{onlineLoading ? '正在检查…' : '联网模式'}}</button>
        <text class="mode-error" ink:if="{{onlineError}}">{{onlineError}}</text>
      </view>
      <view class="room-list-page" ink:if="{{appView === 'online-matching' && !onlineRoomId}}">
        <text class="room-list-title">真人匹配大厅</text>
        <text class="room-list-status">进行中房间：{{lobbyActiveGames}} 个 · {{onlineStatus}}</text>
        <button id="create-room" bindtap="createOnlineRoom" class="room-list-create {{focusId === 'create-room' ? 'focused' : ''}}">创建房间</button>
        <view class="room-grid" ink:if="{{lobbyRooms.length}}"><button ink:for="{{lobbyRooms}}" ink:key="roomId" id="join-room-{{item.roomId}}" bindtap="joinOnlineRoom" class="room-card {{focusId === 'join-room-' + item.roomId ? 'focused' : ''}}"><text class="round-table">♟ ♙ ♟</text><text>{{item.hostName}} · {{item.members}}/3</text></button></view>
        <text class="room-list-empty" ink:if="{{!lobbyRooms.length}}">暂无未满房间</text>
        <button id="cancel-match" bindtap="backOnlineLobby" class="room-list-back {{focusId === 'cancel-match' ? 'focused' : ''}}">返回</button>
      </view>
      <view class="room-wait-page" ink:if="{{appView === 'online-matching' && onlineRoomId}}">
        <text class="room-wait-title">已进入等待房间</text>
        <text class="room-wait-status">当前人数：{{waitingPlayers.length}}/3 · {{onlineStatus}}</text>
        <view class="waiting-seat-row"><view ink:for="{{waitingPlayers}}" ink:key="seat" class="waiting-seat"><text class="seat-person">♟</text><text>{{item.name}}</text></view><view ink:for="{{[0, 1, 2].slice(waitingPlayers.length)}}" class="waiting-seat empty"><text class="seat-person">○</text><text>等待玩家</text></view></view>
        <button id="exit-room" bindtap="cancelOnlineMatch" class="room-wait-exit {{focusId === 'exit-room' ? 'focused' : ''}}">退出房间</button>
        <button id="cancel-match" bindtap="backOnlineLobby" class="room-wait-back {{focusId === 'cancel-match' ? 'focused' : ''}}">返回</button>
      </view>
      <view class="mode-panel online-lobby-panel" ink:if="{{appView === 'online-lobby'}}">
        <text class="mode-title">联网大厅</text>
        <text class="mode-copy">{{onlineStatus}}</text>
        <text class="mode-copy">当前账号：{{profileName}}</text>
        <button id="online-bots" bindtap="startBotPractice" class="{{focusId === 'online-bots' ? 'focused' : ''}}">机器人陪练</button>
        <button id="online-players" bindtap="startPlayerMatch" class="{{focusId === 'online-players' ? 'focused' : ''}}">真人匹配</button>
        <button id="back-mode-select" bindtap="showModeSelect" class="{{focusId === 'back-mode-select' ? 'focused' : ''}}">返回</button>
      </view>
      <view class="game-stage" ink:if="{{appView === 'table' && !showHelp && !confirmRestart}}">
        <view class="opponents table-edge">
          <view ink:for="{{opponents}}" ink:key="id" class="opponent {{item.active ? 'active' : ''}}">
            <view class="opponent-chip"><text>{{item.name.slice(0, 1)}}</text></view>
            <view class="opponent-copy"><text class="opponent-title">{{item.name}} · {{item.role}} · {{item.count}}张</text><text class="muted opponent-action">{{item.lastAction}}</text></view>
          </view>
        </view>
          <view class="table-surface">
          <text class="bottom">{{bottomText}}</text>
          <view class="table-ring"><text class="desk-text">{{deskText}}</text><text class="message">{{message}}</text><button id="replay" ink:if="{{finished}}" bindtap="replayGame" class="replay-button {{focusId === 'replay' ? 'focused' : ''}}">再来一局</button></view>
        </view>
        <view class="hand-panel"><view class="my-title"><text>我的手牌 · {{role}} · {{cards.length}}张</text></view>
          <view id="hand" class="hand">
            <button ink:for="{{cards}}" ink:key="id" id="{{item.id}}" bindtap="selectCard" class="{{item.className}}"><text class="card-face {{item.rank === 10 ? 'rank-ten' : ''}}">{{item.label}}</text></button>
          </view>
        </view>
        <text ink:if="{{musicError}}" class="music-error">{{musicError}}</text>
      </view>
      <view class="help" ink:if="{{confirmRestart}}"><text>重新发牌将结束当前练习，确定吗？</text></view>
      <view class="help" ink:if="{{showHelp}}">
        <text>首次轻触镜腿或点击“开启语音”后，轮到你时自动收音。顶部显示“请说话”再开口；“准备收音”“正在播报”“正在识别”时请稍候。</text>
        <text>轻触镜腿开关语音，也可说“关闭语音出牌”；说乐奇重新开启。关闭播报不关闭语音。滑动换项，确认键选牌或执行。</text>
        <text>叫分：三分、不叫。出牌：出对七、出A、出尖、顺子三到七、三带一八带九、王炸。不要即过牌，重复说不要也可识别。</text>
        <text>提示和“选择对七”只选牌，再说出牌确认。同音误识别会尝试拼音纠正，如“对齐”识别为“对七”；指令不完整或候选冲突时请重说，不会猜牌。读手牌、取消选择、帮助也可说。</text>
        <text>背景音乐从打开起连续播放，播报和收音时降低音量；底部帮助旁开关音乐。帮助、重开时暂停牌局和收音，返回自动恢复。无筹码、无付费、暂不支持联机；语音可能需要网络和麦克风授权。</text>
      </view>
    </scroll-view>
    <view class="control-dock" ink:if="{{appView === 'table' && !showHelp && !confirmRestart}}">
      <text class="selection" ink:if="{{!bidding && !finished}}">{{selectionText}}{{voiceInputVisible ? ' · 🎙 ' + voiceInputText : ''}}</text>
      <view class="actions game-actions" ink:if="{{bidding}}">
        <button id="bid-0" bindtap="bid" disabled="{{!myTurn}}" class="{{focusId === 'bid-0' ? 'focused' : ''}}">不叫</button>
        <button id="bid-1" bindtap="bid" disabled="{{!bidOne}}" class="{{focusId === 'bid-1' ? 'focused' : ''}}">1分</button>
        <button id="bid-2" bindtap="bid" disabled="{{!bidTwo}}" class="{{focusId === 'bid-2' ? 'focused' : ''}}">2分</button>
        <button id="bid-3" bindtap="bid" disabled="{{!bidThree}}" class="{{focusId === 'bid-3' ? 'focused' : ''}}">3分</button>
      </view>
      <view class="actions game-actions" ink:if="{{!bidding && !finished}}">
        <view id="turn-countdown-button" ink:if="{{gameMode === 'online' && myTurn}}" class="turn-countdown-button"><text>{{turnSecondsLeft}}s</text></view><button id="pass" bindtap="pass" disabled="{{!canPass}}" class="{{focusId === 'pass' ? 'focused' : ''}}">不要</button><button id="hint" bindtap="hint" disabled="{{!myTurn}}" class="{{focusId === 'hint' ? 'focused' : ''}}">提示</button><button id="play" bindtap="play" disabled="{{!canPlay}}" class="{{focusId === 'play' ? 'focused' : ''}}">出牌</button>
      </view>

    </view>
    <view class="settings-overlay" ink:if="{{appView === 'table' && showSettings}}"><view class="settings-dialog"><text class="settings-title">牌桌设置</text><text class="check-in-feedback">{{checkInFeedback}}</text><view class="settings-grid"><button id="read" bindtap="readHand" class="{{focusId === 'read' ? 'focused' : ''}}">读手牌</button><button id="check-in" bindtap="checkIn" class="{{focusId === 'check-in' ? 'focused' : ''}}">{{checkInText}}</button><button id="mute" bindtap="toggleMute" class="{{focusId === 'mute' ? 'focused' : ''}}">{{muted ? '开启播报' : '关闭播报'}}</button><button id="music" bindtap="toggleMusic" class="{{focusId === 'music' ? 'focused' : ''}}">音乐{{musicEnabled ? '开' : '关'}}</button><button id="restart" bindtap="restart" class="{{focusId === 'restart' ? 'focused' : ''}}">{{finished ? '再来一局' : '重新发牌'}}</button><button id="help" bindtap="toggleHelp" class="{{focusId === 'help' ? 'focused' : ''}}">帮助</button><button id="back-mode-select" bindtap="showModeSelect" class="{{focusId === 'back-mode-select' ? 'focused' : ''}}">返回模式</button><button id="close-settings" bindtap="toggleSettings" class="primary {{focusId === 'close-settings' ? 'focused' : ''}}">关闭</button></view></view></view>
    <view class="actions modal-actions" ink:if="{{appView === 'table' && confirmRestart}}"><button id="cancel-restart" bindtap="cancelRestart" class="{{focusId === 'cancel-restart' ? 'focused' : ''}}">继续本局</button><button id="confirm-restart" class="primary {{focusId === 'confirm-restart' ? 'focused' : ''}}" bindtap="startGame">确认重开</button></view>
    <view class="actions modal-actions" ink:if="{{appView === 'table' && showHelp}}"><button id="close-help" bindtap="toggleHelp" class="{{focusId === 'close-help' ? 'focused' : ''}}">返回牌桌</button></view>
  </view>
</page>

<style>
.table-layout { height: 100%; display: flex; flex-direction: column; background-color: transparent; color: #d8ffc4; }
.header { height: 80px; flex-shrink: 0; box-sizing: border-box; padding: 5px 9px 4px; border-bottom: 1px solid #3b6f3b; background-color: transparent; overflow: hidden; }
.local-header { height: 57px; }
.online-header { height: 80px; }
.mode-header { height: 40px; flex-shrink: 0; box-sizing: border-box; padding: 9px 12px; border-bottom: 1px solid #3b6f3b; background-color: transparent; text-align: center; color: #d8ffc4; font-size: 16px; }
.screen { flex: 1; min-height: 0; box-sizing: border-box; background-color: transparent; color: #d8ffc4; padding: 3px 7px; }
.control-dock { flex-shrink: 0; min-height: 39px; box-sizing: border-box; padding: 3px 7px 5px; border-top: 1px solid #4f8749; background-color: transparent; }
.header-tools { position: absolute; top: 5px; right: 0; height: 26px; display: flex; flex-direction: row; align-items: center; gap: 3px; }
.tool-button { width: 44px; height: 24px; flex-shrink: 0; box-sizing: border-box; padding: 1px 2px; font-size: 10px; overflow: hidden; white-space: nowrap; }
.header-tools .status { display: none; }
.footer { gap: 3px; }
.footer button { font-size: 9px; padding: 2px 5px; }
.game-actions button { min-width: 58px; font-size: 14px; }
.modal-actions { flex-shrink: 0; padding-bottom: 8px; }
button { height: 28px; background-color: transparent; color: #d8ffc4; border: 1px solid #78b66c; border-radius: 3px; font-size: 12px; padding: 4px 9px; margin: 0; box-shadow: none; }
.top-row { height: 36px; position: relative; display: flex; flex-direction: row; align-items: center; }
.brand-block { width: 96px; flex-shrink: 0; overflow: hidden; }
.eyebrow { display: none; }
.wallet-row { height: 22px; display: flex; flex-direction: row; align-items: center; justify-content: space-between; box-sizing: border-box; font-size: 13px; margin-top: 2px; }
.beans { color: #ffffff; }
.wallet-check-in { height: 22px; padding: 1px 6px; font-size: 10px; }
.notice-bar { height: 20px; display: flex; flex-direction: row; align-items: center; box-sizing: border-box; margin-top: 3px; padding: 1px 5px; border-left: 2px solid #baff8a; background-color: transparent; overflow: hidden; }
.notice-label { flex-shrink: 0; font-size: 11px; color: #8fb688; margin-right: 6px; }
.notice-text { min-width: 0; flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13px; color: #e7ffdc; }
.settlement { display: block; text-align: center; font-size: 11px; margin-top: 2px; color: #ffffff; }
.title { display: block; font-size: 21px; font-weight: 600; }
.status { max-width: 42%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; color: #baff8a; }
.game-stage { min-height: 0; }
.table-edge { display: flex; flex-direction: row; gap: 6px; }
.opponent { flex: 1; min-width: 0; height: 42px; display: flex; flex-direction: row; align-items: center; box-sizing: border-box; border: 1px solid #4f8749; border-radius: 3px; padding: 3px; font-size: 13px; background-color: transparent; overflow: hidden; }
.opponent.active { border: 1px solid #d8ffc4; box-shadow: 0 0 0 1px #77b66a55; }
.opponent-chip { width: 23px; height: 23px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; margin-right: 3px; border: 1px solid #8abe68; border-radius: 50%; background-color: transparent; color: #ffffff; }
.opponent-copy { min-width: 0; flex: 1; }
.opponent-title, .opponent-action { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.muted { font-size: 11px; color: #97b88d; margin-top: 1px; }
.opponent-action { line-height: 13px; }
.table-surface { height: 62px; display: flex; flex-direction: row; align-items: center; gap: 6px; margin: 3px 0; padding: 4px 6px; box-sizing: border-box; border: 1px solid #507f49; border-radius: 5px; background-color: transparent; box-shadow: 0 2px 0 #020402; }
.bottom { width: 28%; flex-shrink: 0; display: block; height: 13px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; color: #a6ca9a; }
.table-ring { min-width: 0; flex: 1; display: flex; flex-direction: column; justify-content: center; }
.table-label { display: none; }
.desk-text { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 16px; color: #ffffff; }
.message { display: block; height: 15px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; color: #bbdcb1; margin: 0; }
.turn-countdown { display: none; }
.check-in-feedback { display: block; text-align: center; font-size: 12px; color: #d8ffc4; margin: 4px 0; }
.turn-countdown-button { display: flex; align-items: center; justify-content: center; flex: 0 0 26px; width: 26px; max-width: 26px; height: 26px; max-height: 26px; min-width: 26px; min-height: 26px; padding: 0; margin: 0; border: 1px solid #ffdf88; border-radius: 50%; box-sizing: border-box; overflow: hidden; color: #ffdf88; background: transparent; font-size: 9px; opacity: 1; }
.replay-button { width: 76px; height: 22px; min-height: 0; padding: 1px 5px; margin-top: 2px; font-size: 10px; }
.hand-panel { border-top: 1px solid #335d31; padding-top: 3px; }
.my-title { display: flex; flex-direction: row; align-items: center; justify-content: space-between; margin: 0 0 3px; font-size: 13px; }
.my-title button { height: 21px; padding: 1px 7px; }
.hand { display: flex; flex-direction: row; flex-wrap: wrap; gap: 1px; padding: 3px; border: 1px solid #3b6237; background-color: transparent; }
.card { width: 33px; height: 36px; padding: 1px 0; margin: 0; border: 1px solid #d8ffc4; border-radius: 2px; background-color: transparent; color: #eaffdf; font-size: 15px; box-shadow: none; }
.card-face { display: block; width: 100%; font-size: 13px; font-weight: 600; white-space: nowrap; text-align: center; }
.rank-ten { font-size: 11px; letter-spacing: -0.5px; }
.selected { transform: translateY(-3px); background-color: transparent; color: #ffffff; border: 2px solid #baff8a; box-shadow: none; }
.selection { display: block; height: 18px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; text-align: center; margin-top: 0; color: #d8ffc4; }
.actions { display: flex; flex-direction: row; justify-content: center; gap: 4px; margin-top: 3px; }
.primary { background-color: transparent; color: #baff8a; border-color: #d8ffc4; }
.music-error { display: block; font-size: 10px; margin-top: 4px; text-align: center; color: #ff9f92; }
.voice-error { border: 2px solid #ffffff; }
.focused { border: 2px solid #ffffff; box-shadow: 0 0 0 1px #baff8a, 0 2px 0 #375a33; }
.mode-panel { width: min(420px, calc(100% - 24px)); max-width: 420px; min-height: 220px; box-sizing: border-box; margin: 20px auto; border: 1px solid #547846; padding: 14px; text-align: center; overflow: hidden; }
.online-lobby-panel { width: 66.66vw; max-width: 66.66vw; height: 260px; min-height: 260px; box-sizing: border-box; margin: 12px auto; padding: 16px; overflow: hidden; }
.online-lobby-panel .mode-copy { width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.room-list-page { width: 100%; min-height: 0; box-sizing: border-box; padding: 8px; display: flex; flex-direction: column; }
.room-list-title { display: block; text-align: center; font-size: 18px; }
.room-list-status, .room-list-empty { display: block; text-align: center; font-size: 11px; color: #b6d2aa; margin: 4px 0; }
.room-list-create, .room-list-back { width: 100%; margin: 3px 0; }
.room-wait-page { width: 66%; box-sizing: border-box; margin: 12px auto; padding: 12px; border: 1px solid #547846; text-align: center; }
.room-wait-title { display: block; font-size: 18px; }
.room-wait-status { display: block; font-size: 11px; color: #b6d2aa; margin: 6px 0; }
.room-wait-exit, .room-wait-back { width: 100%; margin: 4px 0; }
.room-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(4, 1fr); align-content: start; gap: 14px; width: 100%; overflow-y: scroll; margin: 8px auto; padding: 2px; box-sizing: border-box; }
.room-list-page .room-card { width: auto; min-width: 0; height: 64px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 3px; margin: 0; font-size: 10px; overflow: hidden; box-sizing: border-box; }
.round-table { display: block; font-size: 15px; line-height: 15px; letter-spacing: 2px; }
.waiting-seats { width: 100%; margin: 6px 0; }
.waiting-seat-row { display: flex; flex-direction: row; justify-content: center; gap: 8px; }
.waiting-seat { min-width: 45px; display: flex; flex-direction: column; align-items: center; color: #d8ffc4; font-size: 10px; }
.waiting-seat.empty { color: #83a87a; }
.seat-person { display: block; font-size: 18px; line-height: 18px; }
.mode-title { display: block; font-size: 20px; margin-bottom: 12px; }
.mode-copy { display: block; width: 100%; box-sizing: border-box; color: #b6d2aa; font-size: 12px; line-height: 1.5; margin: 8px 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.mode-panel button { width: 100%; margin: 5px 0; }
.mode-error { display: block; color: #ff9f92; font-size: 12px; margin-top: 8px; }
.settings-overlay { position: absolute; inset: 0; z-index: 5; display: flex; align-items: center; justify-content: center; padding: 12px; box-sizing: border-box; background-color: #00000099; }
.settings-dialog { width: 100%; max-width: 380px; box-sizing: border-box; padding: 12px; border: 1px solid #baff8a; background-color: #10200f; box-shadow: 0 3px 0 #020402, inset 0 1px 0 #baff8a55; }
.settings-title { display: block; text-align: center; color: #ffffff; font-size: 16px; margin-bottom: 8px; }
.settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.settings-grid button { min-width: 0; font-size: 11px; }
.help { padding: 8px; border: 1px solid #80b760; border-radius: 5px; margin-top: 8px; }
.help text { display: block; font-size: 13px; line-height: 1.5; margin-bottom: 6px; }
</style>
