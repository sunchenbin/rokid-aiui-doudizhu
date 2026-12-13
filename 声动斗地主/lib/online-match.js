import { getLegalPlays } from './engine.js';

export class OnlineMatch {
  constructor({ endpoint, accountId, name, onStatus = () => {} }) {
    this.endpoint = endpoint;
    this.httpEndpoint = endpoint.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/v1\/ws\/?$/, '');
    this.accountId = accountId;
    this.name = name;
    this.onStatus = onStatus;
    this.listeners = new Set();
    this.snapshot = null;
    this.currentRoomId = '';
    this.requestId = 0;
    this.socket = null;
    this.pendingSuggestions = new Map();
    this.lobbyTimer = null;
  }

  connect(mode = 'match.join') {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) {
      this.startMode(mode);
      return;
    }
    this.joinMode = mode;
    const url = `${this.endpoint}?account=${encodeURIComponent(this.accountId)}&name=${encodeURIComponent(this.name)}`;
    this.socket = new WebSocket(url);
    this.socket.addEventListener('open', () => {
      this.onStatus('在线匹配已连接。');
      this.startMode(this.joinMode);
    });
    this.socket.addEventListener('message', event => this.receive(JSON.parse(event.data)));
    this.socket.addEventListener('close', () => { this.stopLobbyRefresh(); this.onStatus('联机连接已断开，可切回单机练习。'); });
    this.socket.addEventListener('error', () => this.onStatus('联机服务不可用，请检查网络后重试。'));
  }

  startMode(mode) {
    this.joinMode = mode;
    this.stopLobbyRefresh();
    if (mode === 'match.join') this.lobbyTimer = setInterval(() => { if (!this.snapshot) this.listLobby(); }, 5000);
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    if (mode === 'match.join') this.socket.send(JSON.stringify({ type: 'lobby.list', protocol: 1 }));
    else this.socket.send(JSON.stringify({ type: mode, protocol: 1, queue: 'landlord' }));
  }

  receive(message) {
    if (message.type === 'queue.updated') return this.onStatus(`正在匹配：${message.members}/${message.capacity}`);
    if (message.type === 'lobby.updated') return this.onLobby?.(message);
    if (message.type === 'room.joined' || message.type === 'room.updated') {
      if (this.snapshot) return;
      this.currentRoomId = message.room.roomId;
      return this.onRoom?.(message.room);
    }
    if (message.type === 'room.left') { this.currentRoomId = ''; return this.onStatus('已退出等待房间。'); }
    if (message.type === 'match.error') return this.onStatus(message.message);
    if (message.type !== 'match.snapshot') return;
    this.stopLobbyRefresh();
    this.currentRoomId = '';
    this.snapshot = message.snapshot;
    for (const listener of this.listeners) listener(this.snapshot);
  }

  subscribe(listener) {
    this.listeners.add(listener);
    if (this.snapshot) listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async send(action, expectedRevision) {
    if (!this.snapshot || !this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error('联机对局尚未连接。');
    const requestId = `${++this.requestId}`;
    this.socket.send(JSON.stringify({ type: 'match.action', protocol: 1, matchId: this.snapshot.matchId, requestId, expectedRevision, action }));
    return this.snapshot;
  }

  async wallet() {
    const response = await fetch(`${this.httpEndpoint}/v1/wallet?account=${encodeURIComponent(this.accountId)}&name=${encodeURIComponent(this.name)}`);
    if (!response.ok) throw new Error('联网欢乐豆读取失败。');
    return response.json();
  }
  async checkIn() {
    const response = await fetch(`${this.httpEndpoint}/v1/check-in?account=${encodeURIComponent(this.accountId)}&name=${encodeURIComponent(this.name)}`, { method: 'POST' });
    if (!response.ok) throw new Error('联网签到失败。');
    return response.json();
  }
  async suggest() {
    if (!this.snapshot || this.snapshot.phase !== 'playing') throw new Error('当前不是出牌阶段。');
    const selfSeat = Number.isInteger(this.snapshot.selfSeat) ? this.snapshot.selfSeat : 0;
    if (this.snapshot.current !== selfSeat) throw new Error('还没轮到你，请等对手出牌。');
    const target = this.snapshot.lastPlay?.cards || null;
    const candidates = getLegalPlays(this.snapshot.hand, target);
    return candidates[0]?.map(card => card.id) || [];
  }
  stopLobbyRefresh() { if (this.lobbyTimer != null) clearInterval(this.lobbyTimer); this.lobbyTimer = null; }
  listLobby() { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'lobby.list', protocol: 1 })); }
  createRoom() { this.socket?.send(JSON.stringify({ type: 'room.create', protocol: 1 })); }
  joinRoom(roomId) { this.socket?.send(JSON.stringify({ type: 'room.join', protocol: 1, roomId })); }
  leave() {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'match.leave', protocol: 1, roomId: this.currentRoomId, matchId: this.snapshot?.matchId }));
    this.currentRoomId = '';
    this.snapshot = null;
  }
  pause() {}
  resume() { if (this.snapshot) this.socket?.send(JSON.stringify({ type: 'match.resume', matchId: this.snapshot.matchId, lastRevision: this.snapshot.revision })); }
  close() { this.stopLobbyRefresh(); this.socket?.close(); this.socket = null; this.listeners.clear(); }
}
