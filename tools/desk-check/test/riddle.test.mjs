import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const CHECK = fileURLToPath(new URL('../riddle.mjs', import.meta.url));
const FINAL = fileURLToPath(new URL('../final.mjs', import.meta.url));
// One-row first input: admissible under this test's item, never at a real slot.
// The two-row version is a published study (tools/desk-check/historical-studies.json).
const eligible = {
  id: 'q004', title: 'Double take',
  examples: [
    { input: ['20'], output: ['2020'] },
    { input: ['210','011'], output: ['210210','011011'] },
    { input: ['12','00','20','22'], output: ['1212','0000','2020','2222'] },
  ],
  test: ['110','020','220'], rule: [{ op: 'repeat', across: '2', down: '1' }],
};

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riddle-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const base = join(root, 'base');
  const specs = join(root, 'items');
  mkdirSync(base);
  mkdirSync(specs);
  const item = { item_id: 'q004', slot_path: 'riddles/q004.json', spec: {
    max_width: 6, max_height: 6, max_steps: 4, min_kinds: 1, quality: {min_side: 1, min_area: 1, min_edges: 1, min_demos: 1, min_distance: 1, min_variation: 1},
  } };
  const itemFile = join(specs, 'q004.json');
  writeFileSync(itemFile, JSON.stringify(item));
  const gate = { kind: 'add', item_id: 'q004', path: 'riddles/q004.json', file: 'submission.json' };
  const gateFile = join(root, 'gate.json');
  const setGate = value => writeFileSync(gateFile, JSON.stringify(value));
  const setSubmission = value => writeFileSync(join(root, 'submission.json'), value);
  setGate(gate);
  setSubmission(JSON.stringify(eligible));
  const call = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return {
    gate, item, base, itemFile, setGate, setSubmission,
    run: (existing = base) => call(CHECK, ['--gate', gateFile, '--existing', existing, '--specs', specs, '--out', root]),
    final: () => call(FINAL, ['--out', root, '--stage', 'riddle']),
    verdict: () => JSON.parse(readFileSync(join(root, 'verdict.json'), 'utf8')),
  };
}

test('gated add uses the base limits and both stages accept only valid content', t => {
  const ctx = setup(t);
  const accepted = ctx.run();
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  assert.match(accepted.stdout, /ACCEPTED: q004 \(up to 6 x 4, 1 rule step, 3 colours\)/);
  assert.equal(ctx.verdict().stage, 'riddle');
  assert.equal(ctx.final().status, 0);

  ctx.item.spec.max_width = 4;
  writeFileSync(ctx.itemFile, JSON.stringify(ctx.item));
  assert.match(ctx.run().stdout, /1 to 4 columns/);
  assert.equal(ctx.verdict().accepted, false);
  assert.equal(ctx.final().status, 1);

  rmSync(ctx.itemFile);
  assert.match(ctx.run().stdout, /cannot read base work item q004/);
  assert.equal(ctx.final().status, 1);
});

test('gated add fails closed for missing or unreadable base corpus and a pre-existing slot', t => {
  const ctx = setup(t);
  assert.match(ctx.run(join(ctx.base, 'missing')).stdout, /base riddle folder/);
  writeFileSync(join(ctx.base, 'q001.json'), 'not json');
  assert.match(ctx.run().stdout, /invalid base riddle q001/);
  rmSync(join(ctx.base, 'q001.json'));
  writeFileSync(join(ctx.base, 'q004.json'), JSON.stringify(eligible));
  assert.match(ctx.run().stdout, /copies the examples in riddles\/q004.json/);
  assert.equal(ctx.final().status, 1);
});

test('the gated type check refuses malformed gate records, and only a valid removal bypasses content', t => {
  const ctx = setup(t);
  for (const gate of [
    { ...ctx.gate, kind: 'other' },
    { ...ctx.gate, file: 'untested.json' },
    { ...ctx.gate, item_id: 'q005' },
    { kind: 'remove', item_id: 'q004' },
    { kind: 'remove', path: 'riddles/q004.json' },
  ]) {
    ctx.setGate(gate);
    assert.equal(ctx.run().status, 1);
    assert.equal(ctx.final().status, 1);
  }
  ctx.setGate({ kind: 'remove', item_id: 'q004', path: 'riddles/q004.json' });
  ctx.setSubmission('not json');
  const removed = ctx.run();
  assert.equal(removed.status, 0, removed.stdout + removed.stderr);
  assert.match(removed.stdout, /removal of riddles\/q004.json by the desk/);
  assert.equal(ctx.final().status, 0);
});

test('the CLI refuses invalid UTF-8, empty blobs, and an extra byte above the file limit', t => {
  const ctx = setup(t);
  for (const [value, reason] of [
    [Buffer.from([0xc0, 0xaf]), /not valid UTF-8/],
    ['', /file is empty/],
    [JSON.stringify(eligible).padEnd(4097), /max 4096 bytes/],
  ]) {
    ctx.setSubmission(value);
    const result = ctx.run();
    assert.equal(result.status, 1);
    assert.match(result.stdout, reason);
  }
  ctx.setSubmission(JSON.stringify(eligible).padEnd(4096));
  assert.equal(ctx.run().status, 0);
});
