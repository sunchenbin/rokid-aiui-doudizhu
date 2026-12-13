import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineMatch } from '../lib/online-match.js';

test('wallet and check-in use HTTPS base rather than WebSocket endpoint', async t => {
  const requests = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => ({ beans: 11000, claimed: true }) }; };
  t.after(() => { globalThis.fetch = oldFetch; });
  const match = new OnlineMatch({ endpoint: 'wss://example.com/doudizhu-test/v1/ws', accountId: 'a b', name: '玩家' });
  await match.wallet(); await match.checkIn();
  assert.equal(requests[0].url, 'https://example.com/doudizhu-test/v1/wallet?account=a%20b&name=%E7%8E%A9%E5%AE%B6');
  assert.equal(requests[1].url, 'https://example.com/doudizhu-test/v1/check-in?account=a%20b&name=%E7%8E%A9%E5%AE%B6');
  assert.equal(requests[1].options.method, 'POST');
});

test('game snapshot prevents late waiting events from reopening waiting view', () => {
  const match = new OnlineMatch({ endpoint: 'ws://localhost/v1/ws' });
  let rooms = 0;
  match.onRoom = () => rooms++;
  match.receive({ type: 'room.updated', room: { roomId: 'r', members: 2 } });
  assert.equal(rooms, 1);
  match.receive({ type: 'match.snapshot', snapshot: { matchId: 'g' } });
  match.receive({ type: 'room.joined', room: { roomId: 'r', members: 3 } });
  assert.equal(rooms, 1);
  assert.equal(match.currentRoomId, '');
});
