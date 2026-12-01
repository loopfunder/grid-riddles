// The riddle list credits the commit that added each file as it exists now. A
// riddle can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
// The index builder verifies each rule and provides a playable entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom, buildRiddlesIndex, parseLog } from '../tools/registry/build-riddles-index.mjs';

const hasGit = process.env.GRID_RIDDLES_NO_GIT !== '1' && spawnSync('git', ['--version']).status === 0;

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'riddles'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('registry includes all playable fields and credits, but omits the rule', () => {
  const good = {
    id: 'q001', title: 'Double take',
    examples: [
      { input: ['10','02'], output: ['1010','0202'] },
      { input: ['210','011'], output: ['210210','011011'] },
      { input: ['12','00','20','22'], output: ['1212','0000','2020','2222'] },
    ],
    test: ['110','020','220'], rule: [{ op: 'repeat', across: '2', down: '1' }],
  };
  const entries = [
    { file: 'q002.json', text: '{bad json' },
    { file: 'q001.json', text: JSON.stringify(good), email: ALICE, name: 'Alice' },
    { file: 'q003.json', text: JSON.stringify({ ...good, id: 'q003', test: ['0000'] }) },
  ];
  const { index, skipped } = buildRiddlesIndex(entries);
  assert.equal(index.slots.length, 30);
  assert.deepEqual(index, {
    slots: index.slots,
    version: 1,
    generated_by: 'tools/registry/build-riddles-index.mjs',
    riddles: [{
      id: 'q001', title: good.title, tier: 'starter', author: 'alice',
      examples: good.examples, test: good.test, answer: ['110110','020020','220220'],
      stats: { width: 6, height: 4, steps: 1, colours: 3 },
    }],
  });
  assert.deepEqual(skipped.map(s => s.file), ['q002.json', 'q003.json']);
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'q004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'q004 (#1)\n\nBuilder: ~carol' }), 'alice');
});


test('sequence of adding commits is interpreted newest first, including desk bylines', () => {
  const output = `${DESK}\0desk\0Add q004 (#3)\n\nBuilder: ~carol\n\x1e\n${ALICE}\0Alice\0Add q004 (#1)\n\x1e`;
  assert.equal(authorFrom(parseLog(output)), '~carol');
  assert.deepEqual(parseLog(''), {});
});

test('real git: a riddle removed by the desk and added again is credited to the newest adder', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'riddles', 'q004.json'), '{"id":"q004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'q004 (#1)');
    assert.equal(authorFrom(addedBy('q004.json', repo)), 'alice');

    rmSync(join(repo, 'riddles', 'q004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove q004 (#2)');
    writeFileSync(join(repo, 'riddles', 'q004.json'), '{"id":"q004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'q004 (#3)');
    assert.equal(authorFrom(addedBy('q004.json', repo)), 'bob');

    rmSync(join(repo, 'riddles', 'q004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove q004 (#4)');
    writeFileSync(join(repo, 'riddles', 'q004.json'), '{"id":"q004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'q004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('q004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a riddle never removed keeps its only adder, and a missing file gives no author', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'riddles', 'q004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'q004 (#1)');
    writeFileSync(join(repo, 'riddles', 'q004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit q004');
    assert.equal(authorFrom(addedBy('q004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('q033.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
