import assert from 'node:assert/strict';
import test from 'node:test';
import * as player from '../src/main.js';

test('piece labels distinguish maximum grid dimensions from rule steps and colours', () => {
  assert.equal(typeof player.pieceDetails, 'function');
  assert.deepEqual(player.pieceDetails({ width: 6, height: 5, steps: 1, colours: 7 }),
    ['Up to 6×5', '1 step', '7 colours']);
  assert.deepEqual(player.pieceDetails({ width: 4, height: 3, steps: 2, colours: 1 }),
    ['Up to 4×3', '2 steps', '1 colour']);
});
