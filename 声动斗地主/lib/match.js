import { createGame, applyAction, chooseBotAction, getHint } from './engine.js';

export const playerNames = ['你', '阿岚', '小北'];

export class LocalMatch {
  constructor({ rng = Math.random, botDelay = 1500 } = {}) {
    this.state = createGame(rng);
    this.botDelay = botDelay;
    this.listeners = new Set();
    this.timer = null;
    this.paused = false;
    this.closed = false;
    this.matchId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.schedule();
  }

  getSnapshot() {
    const s = this.state;
    const publicEvent = event => ({ ...event, text: event.text.replace(/玩家([123])/g, (_, number) => playerNames[Number(number) - 1]) });
    const events = (s.history || []).map(publicEvent);
    return {
      matchId: this.matchId,
      mode: 'local',
      revision: s.revision,
      phase: s.phase,
      current: s.current,
      landlord: s.landlord,
      highBid: s.highBid,
      bids: s.bids.slice(),
      multiplier: s.multiplier,
      winner: s.winner,
      hand: s.hands[0].map(card => ({ ...card })),
      bottom: s.phase === 'bidding' ? [] : s.bottom.map(card => ({ ...card })),
      lastPlay: s.lastPlay ? { player: s.lastPlay.player, cards: s.lastPlay.cards.map(card => ({ ...card })), combo: { ...s.lastPlay.combo, bodyRanks: s.lastPlay.combo.bodyRanks.slice() } } : null,
      players: s.hands.map((hand, id) => ({
        id,
        name: playerNames[id],
        count: hand.length,
        role: s.landlord === null ? '待定' : s.landlord === id ? '地主' : '农民',
        lastAction: [...events].reverse().find(event => event.player === id)?.text || '准备就绪'
      })),
      lastEvent: s.lastEvent ? publicEvent(s.lastEvent) : null,
      history: events.slice(-40).map(event => ({ ...event })),
      result: s.result ? JSON.parse(JSON.stringify(s.result)) : null
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  async send(action, expectedRevision) {
    if (this.closed) throw new Error('本局已关闭，请重新开局。');
    if (this.paused) throw new Error('牌局已暂停，请返回牌桌。');
    if (expectedRevision !== this.state.revision) throw new Error('牌局已更新，请重新确认要出的牌。');
    this.state = applyAction(this.state, 0, action);
    this.notify();
    this.schedule();
    return this.getSnapshot();
  }

  async suggest() {
    if (this.state.phase !== 'playing' || this.state.current !== 0) throw new Error('轮到你出牌时才能使用提示。');
    return getHint(this.state, 0).map(card => card.id);
  }

  notify() {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  schedule() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.closed || this.paused || this.state.phase === 'finished' || this.state.current === 0) return;
    this.timer = setTimeout(() => {
      this.state = applyAction(this.state, this.state.current, chooseBotAction(this.state, this.state.current));
      this.notify();
      this.schedule();
    }, this.botDelay);
  }

  pause() {
    this.paused = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  resume() {
    if (this.closed) return;
    this.paused = false;
    this.schedule();
  }

  close() {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}

export function createMatch(options = {}) {
  if (options.mode && options.mode !== 'local') throw new Error('在线匹配尚未开放；当前版本仅支持单机练习。');
  return new LocalMatch(options);
}
