export const BASE_BEANS = 100;
export const INITIAL_BEANS = 10000;
export const CHECK_IN_BEANS = 1000;
export const CHECK_IN_INTERVAL_MS = 60 * 60 * 1000;

const STORAGE_KEY = 'voice-landlord.wallet.v1';
const MAX_SETTLED_MATCHES = 100;
let volatileWallet = null;

function readStorage() {
  try {
    if (!globalThis.localStorage) return volatileWallet;
    const value = globalThis.localStorage.getItem(STORAGE_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return volatileWallet;
  }
}

function writeStorage(value) {
  volatileWallet = value;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // The in-memory copy keeps preview and test environments usable.
  }
}

function normalize(value) {
  const balance = Number.isFinite(value?.balance) ? Math.max(0, Math.floor(value.balance)) : INITIAL_BEANS;
  const lastCheckInAt = Number.isFinite(value?.lastCheckInAt) ? value.lastCheckInAt : 0;
  const settledMatchIds = Array.isArray(value?.settledMatchIds) ? value.settledMatchIds.filter(id => typeof id === 'string').slice(-MAX_SETTLED_MATCHES) : [];
  return { balance, lastCheckInAt, settledMatchIds };
}

export class BeanWallet {
  constructor(now = Date.now()) {
    this.value = normalize(readStorage());
    this.now = now;
    this.save();
  }

  save() {
    writeStorage(this.value);
  }

  snapshot(now = Date.now()) {
    const nextCheckInAt = this.value.lastCheckInAt ? this.value.lastCheckInAt + CHECK_IN_INTERVAL_MS : now;
    return {
      balance: this.value.balance,
      canCheckIn: now >= nextCheckInAt,
      nextCheckInAt,
      lastCheckInAt: this.value.lastCheckInAt
    };
  }

  checkIn(now = Date.now()) {
    const state = this.snapshot(now);
    if (!state.canCheckIn) return { claimed: false, ...state };
    this.value.balance += CHECK_IN_BEANS;
    this.value.lastCheckInAt = now;
    this.save();
    return { claimed: true, ...this.snapshot(now) };
  }

  settle(matchId, score) {
    if (!matchId || !Number.isFinite(score) || this.value.settledMatchIds.includes(matchId)) return { applied: false, balance: this.value.balance, delta: 0 };
    const requestedDelta = Math.trunc(score) * BASE_BEANS;
    const delta = requestedDelta < 0 ? -Math.min(this.value.balance, Math.abs(requestedDelta)) : requestedDelta;
    this.value.balance += delta;
    this.value.settledMatchIds = [...this.value.settledMatchIds, matchId].slice(-MAX_SETTLED_MATCHES);
    this.save();
    return { applied: true, balance: this.value.balance, delta };
  }
}
