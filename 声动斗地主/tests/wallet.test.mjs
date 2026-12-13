import test from 'node:test';
import assert from 'node:assert/strict';
import { BeanWallet, BASE_BEANS, CHECK_IN_BEANS, CHECK_IN_INTERVAL_MS, INITIAL_BEANS } from '../lib/wallet.js';

function installStorage(t) {
  const entries = new Map();
  const previous = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
      removeItem: key => entries.delete(key)
    }
  });
  t.after(() => {
    if (previous === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: previous });
  });
}

test('欢乐豆首次初始化、每小时签到与本地持久化', t => {
  installStorage(t);
  const now = 1_700_000_000_000;
  const wallet = new BeanWallet(now);
  assert.equal(wallet.snapshot(now).balance, INITIAL_BEANS);
  assert.equal(wallet.snapshot(now).canCheckIn, true);
  assert.equal(wallet.checkIn(now).claimed, true);
  assert.equal(wallet.snapshot(now).balance, INITIAL_BEANS + CHECK_IN_BEANS);
  assert.equal(wallet.checkIn(now + 1).claimed, false);
  assert.equal(wallet.snapshot(now + CHECK_IN_INTERVAL_MS).canCheckIn, true);
  const reopened = new BeanWallet(now + CHECK_IN_INTERVAL_MS);
  assert.equal(reopened.snapshot(now).balance, INITIAL_BEANS + CHECK_IN_BEANS);
});

test('欢乐豆按引擎单人分乘100结算，同一牌局不重复入账且余额不为负', t => {
  installStorage(t);
  const wallet = new BeanWallet(1_700_000_000_000);
  const won = wallet.settle('match-win', 6);
  assert.deepEqual(won, { applied: true, balance: INITIAL_BEANS + 6 * BASE_BEANS, delta: 6 * BASE_BEANS });
  assert.equal(wallet.settle('match-win', 6).applied, false);
  const lost = wallet.settle('match-loss', -999);
  assert.equal(lost.delta, -(INITIAL_BEANS + 6 * BASE_BEANS));
  assert.equal(lost.balance, 0);
});
