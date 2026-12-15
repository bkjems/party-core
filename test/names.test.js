import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName } from '../server/names.js';

test('names: trimmed, max 15 characters', () => {
  assert.equal(cleanName('  Brian   K ').name, 'Brian K');
  assert.equal(cleanName('x'.repeat(15)).name, 'x'.repeat(15));
  assert.ok(cleanName('x'.repeat(16)).error);
  assert.ok(cleanName('   ').error);
  assert.ok(cleanName(42).error);
});

test('profanity is rejected, including simple disguises', () => {
  for (const n of ['fuck', 'FuCk you', 'f.u.c.k', 'sh1t', 'fuuuck', 'big ass', 'a$$hole']) assert.ok(cleanName(n).error, n);
});

test('ordinary names still work', () => {
  for (const n of ['Bob', 'Anna', 'Otto', 'Cassie', 'Dickens', 'Hancock', 'Grapes', 'Shelly', 'Hello', 'Classic', 'Titus', 'Sussex', 'Cumming']) assert.ok(cleanName(n).name, n);
});
