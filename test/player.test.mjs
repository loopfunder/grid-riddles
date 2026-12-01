import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as player from '../src/main.js';

const entry = {
  id: 'q001', title: 'The stripe', author: '~maker',
  examples: [{ input: ['1'], output: ['11'] }, { input: ['0'], output: ['00'] }, { input: ['2'], output: ['22'] }],
  test: ['101'], answer: ['101101'],
  stats: { steps: 1, colours: 3 },
};

test('the book loads every index entry and credit from a relative URL', async () => {
  assert.equal(typeof player.loadBook, 'function');
  const entries = [entry, { ...entry, id: 'q002', author: 'another', stats: { steps: 1, colours: 1 } }];
  const index = await player.loadBook(async path => {
    assert.equal(path, './riddles/index.json');
    return { ok: true, json: async () => ({ version: 1, riddles: entries }) };
  });
  assert.deepEqual(index, entries);
});

test('book loading rejects missing, unsafe or malformed registries', async () => {
  assert.equal(typeof player.loadBook, 'function');
  await assert.rejects(player.loadBook(async () => ({ ok: false })));
  for (const riddles of [
    [entry, entry], [{ ...entry, id: 'qABC' }], [{ ...entry, answer: ['01', '0'] }],
    [{ ...entry, test: ['0\n'] }], [{ ...entry, author: '' }],
    [{ ...entry, stats: { steps: 13, colours: 3 } }],
  ]) {
    await assert.rejects(player.loadBook(async () => ({ ok: true, json: async () => ({ version: 1, riddles }) })));
  }
});

test('answer comparison accounts for unpainted and wrong cells', () => {
  assert.equal(typeof player.scoreAnswer, 'function');
  const wanted = ['12', '33'];
  assert.deepEqual(player.scoreAnswer(['1 ', '30'], wanted), { missing: 1, wrong: 1 });
  assert.deepEqual(player.scoreAnswer(['12', '33'], wanted), { missing: 0, wrong: 0 });
  assert.deepEqual(player.scoreAnswer(['32', '33'], wanted), { missing: 0, wrong: 1 });
});

test('the player has focusable route headings and accessible answer controls', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1);
  assert.match(html, /<meta name="viewport"/);
  assert.match(html, /<script type="module" src="\.\/src\/main\.js"><\/script>/);
  assert.match(html, /href="https:\/\/loopfunder\.com\/help-build\/grid-riddles">Add a piece with your own agent/);
  assert.match(html, /id="riddle-title" tabindex="-1"/);
  assert.match(html, /id="answer-status"[^>]*role="status"/);
  assert.match(html, /id="answer-grid"[^>]*aria-describedby="answer-help"/);
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) assert.ok(source.includes(key));
});
