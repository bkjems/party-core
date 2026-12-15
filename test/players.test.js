import test from 'node:test';
import assert from 'node:assert/strict';
import { hostId, playerByToken, joinError, removeFromLobby, dropGone } from '../server/players.js';
import { rollDie, newCode, newToken } from '../server/rng.js';

const room = () => ({
  phase: 'lobby',
  players: [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob' }, { id: 3, name: 'Robo', ai: true }],
  tokens: { a: 1, b: 2 },
});

test('host is the first connected human; falls back to the first still in', () => {
  const s = room();
  assert.equal(hostId(s, () => true), 1);
  assert.equal(hostId(s, id => id !== 1), 2);
  assert.equal(hostId(s, () => false), 1);
  s.players[0].left = true;
  assert.equal(hostId(s, () => true), 2);
});

test('tokens find players; lobby checks', () => {
  const s = room();
  assert.equal(playerByToken(s, 'b').name, 'Bob');
  assert.equal(playerByToken(s, 'zz'), null);
  assert.match(joinError(s, 'ann', 8), /taken/);
  assert.match(joinError(s, 'Cy', 3), /full \(3/);
  assert.equal(joinError(s, 'Cy', 8), null);
  s.phase = 'play';
  assert.match(joinError(s, 'Cy', 8), /started/);
});

test('leaving the lobby frees the seat and token; play again drops the computer and leavers', () => {
  const s = room();
  assert.ok(removeFromLobby(s, 1));
  assert.deepEqual(s.players.map(p => p.id), [2, 3]);
  assert.deepEqual(s.tokens, { b: 2 });
  s.players[0].left = true;
  dropGone(s);
  assert.deepEqual(s.players, []);
  assert.deepEqual(s.tokens, {});
});

test('dice, codes and tokens', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(rollDie());
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);
  assert.match(newCode(), /^\d{4}$/);
  assert.match(newToken(), /^[0-9a-f]{32}$/);
});
