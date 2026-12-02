// End-to-end gate runs against real git repositories built in a temp folder,
// the way CI uses it: a merge commit whose first parent is base, a name-status
// listing written to a file, and the gate CLI reading the repository as data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');
const RIDDLE = join(dirname(fileURLToPath(import.meta.url)), '..', 'riddle.mjs');
const FINAL = join(dirname(fileURLToPath(import.meta.url)), '..', 'final.mjs');

const hasGit = process.env.GRID_RIDDLES_NO_GIT !== '1' && spawnSync('git', ['--version']).status === 0;

const project = {
  slug: 'test-project',
  check_name: 'desk-check',
  slots: [{ pattern: '^riddles/(?<item>q[0-9]{3})\\.json$', item_id: '{item}', max_bytes: 4096 }],
  protected: ['tools/**', '.github/**', 'desk/**', 'package.json'],
};

// One-row first input: admissible under this test's item, never at a real slot.
// The two-row version is a published study (tools/desk-check/historical-studies.json).
const GOOD_RIDDLE = {
  id: 'q002',
  title: 'Test riddle',
  examples: [
    { input: ['20'], output: ['2020'] },
    { input: ['210','011'], output: ['210210','011011'] },
    { input: ['12','00','20','22'], output: ['1212','0000','2020','2222'] },
  ],
  test: ['110','020','220'],
  rule: [{ op: 'repeat', across: '2', down: '1' }],
};
const BASE_RIDDLE = {
  ...GOOD_RIDDLE,
  id: 'q001',
  title: 'Base riddle',
  examples: [
    { input: ['01', '12'], output: ['0101', '1212'] },
    { input: ['221'], output: ['221221'] },
    { input: ['000'], output: ['000000'] },
  ],
};
const Q002_ITEM = {
  item_id: 'q002', slot_path: 'riddles/q002.json',
  spec: { max_width: 6, max_height: 6, max_steps: 4, min_kinds: 1, quality: { min_side: 1, min_area: 1, min_edges: 1, min_demos: 1, min_distance: 1, min_variation: 1 } },
};

function makeRepo(prChange, proj = project) {
  const root = mkdtempSync(join(tmpdir(), 'desk-gate-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const env = {
    ...process.env,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  git('init', '-q', '-b', 'main', '--template=');
  mkdirSync(join(repo, 'riddles'));
  writeFileSync(join(repo, 'riddles', 'q001.json'), JSON.stringify(BASE_RIDDLE));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'pr');
  prChange(repo, git);
  git('add', '-A');
  git('commit', '-q', '-m', 'pr');
  git('checkout', '-q', '--detach', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  const scratch = join(root, 'scratch');
  mkdirSync(scratch);
  writeFileSync(join(scratch, 'name-status.z'), execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', 'HEAD^1', 'HEAD'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }));
  writeFileSync(join(root, 'project.json'), JSON.stringify(proj));
  return { root, repo, scratch };
}

function runGate({ root, repo, scratch }, title, facts = {}) {
  const r = spawnSync(process.execPath, [GATE, '--repo', join(repo, '.git'), '--name-status', join(scratch, 'name-status.z'), '--project', join(root, 'project.json'), '--out', scratch], {
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? tmpdir(), HOME: root, ...(title === undefined ? {} : { PR_TITLE: title }), ...facts },
    encoding: 'utf8',
  });
  return r;
}

// The two steps after the gate, as the workflow runs them: the riddle step only
// when the gate passed, the verdict step always.
function runRest({ root, scratch }, gateStatus, { existing, specs } = {}) {
  const opts = { env: { PATH: process.env.PATH }, encoding: 'utf8' };
  const baseRiddles = join(root, 'base-riddles');
  const baseSpecs = join(root, 'base-specs');
  mkdirSync(baseRiddles, { recursive: true });
  mkdirSync(baseSpecs, { recursive: true });
  for (const [name, text] of Object.entries(existing ?? { 'q001.json': JSON.stringify(BASE_RIDDLE) })) {
    writeFileSync(join(baseRiddles, name), text);
  }
  for (const [name, text] of Object.entries(specs ?? { 'q002.json': JSON.stringify(Q002_ITEM), 'q001.json': JSON.stringify({...Q002_ITEM, item_id:'q001', slot_path:'riddles/q001.json'}) })) {
    writeFileSync(join(baseSpecs, name), text);
  }
  const riddle =
    gateStatus === 0
      ? spawnSync(process.execPath, [RIDDLE, '--gate', join(scratch, 'gate.json'), '--existing', baseRiddles, '--specs', baseSpecs, '--out', scratch], opts)
      : null;
  const final = spawnSync(process.execPath, [FINAL, '--out', scratch, '--stage', 'riddle'], opts);
  return { riddle, final };
}

test('real git: a single added riddle passes gate and is extracted as data', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', 'q002.json'), '{"id":"q002"}'));
  try {
    const r = runGate(ctx, 'q002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: riddles\/q002\.json -> q002/m);
    assert.equal(readFileSync(join(ctx.scratch, 'submission.json'), 'utf8'), '{"id":"q002"}');
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.item_id, 'q002');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a symlink in the slot is rejected', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => symlinkSync('/etc/passwd', join(repo, 'riddles', 'q002.json')));
  try {
    const r = runGate(ctx, 'q002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*regular file/m);
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.equal(v.accepted, false);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: modifying an existing riddle is rejected', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', 'q001.json'), '{"id":"q001","x":1}'));
  try {
    const r = runGate(ctx, 'q001');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*must be added/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a file name with a command substitution is rejected and nothing runs', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', '$(touch PWNED).json'), '{}'));
  try {
    const r = runGate(ctx, 'q002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*path/m);
    assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
    assert.equal(existsSync(join(ctx.scratch, 'PWNED')), false);
    assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: two files are rejected', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => {
    writeFileSync(join(repo, 'riddles', 'q002.json'), '{}');
    writeFileSync(join(repo, 'package.json'), '{}');
  });
  try {
    const r = runGate(ctx, 'q002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*exactly one file/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('gate CLI fails closed when the title is missing', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', 'q002.json'), '{}'));
  try {
    const r = runGate(ctx, undefined);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: /m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

// Removals by the desk.
const DESK_BOT_ID = '363262555';
const withBot = { ...project, desk_bot_id: Number(DESK_BOT_ID) };
const deskEnv = () => ({ PR_AUTHOR_ID: DESK_BOT_ID, PR_HEAD_REPO: 'loopfunder/grid-riddles', PR_BASE_REPO: 'loopfunder/grid-riddles', PR_HEAD_REF: 'desk/remove-q001-0a1b2c3d' });
const removeQ001 = (repo) => rmSync(join(repo, 'riddles', 'q001.json'));

test('real git: a removal by the desk is accepted end to end (gate, riddle step, verdict)', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const ctx = makeRepo(removeQ001, withBot);
  try {
    const r = runGate(ctx, 'remove q001', deskEnv());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: removal of riddles\/q001\.json -> q001$/m);
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.kind, 'remove');
    assert.equal(gate.path, 'riddles/q001.json');
    assert.equal(gate.item_id, 'q001');
    assert.equal(gate.file, undefined, 'nothing is extracted for a removal');
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const { riddle, final } = runRest(ctx, r.status);
    assert.equal(riddle.status, 0, riddle.stdout + riddle.stderr);
    assert.match(riddle.stdout, /^ACCEPTED: removal of riddles\/q001\.json by the desk$/m);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.deepEqual([v.stage, v.accepted, v.kind], ['riddle', true, 'remove']);
    assert.equal(final.status, 0, final.stdout + final.stderr);
    assert.match(final.stdout, /^ACCEPTED: q001$/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a removal fails the check when any one condition fails', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const cases = [
    ['wrong author id', withBot, { PR_AUTHOR_ID: '1' }, /author/],
    ['missing desk_bot_id', project, {}, /desk_bot_id/],
    ['a fork as head', withBot, { PR_HEAD_REPO: 'mallory/grid-riddles' }, /head repository/],
    ['a branch not starting with desk/remove-', withBot, { PR_HEAD_REF: 'remove-q001' }, /branch/],
    ['facts missing from env', withBot, { PR_AUTHOR_ID: undefined, PR_HEAD_REPO: undefined, PR_BASE_REPO: undefined, PR_HEAD_REF: undefined }, /author/],
    ['a malformed author id', withBot, { PR_AUTHOR_ID: `${DESK_BOT_ID}\n::error::forged` }, /author/],
    ['a malformed branch', withBot, { PR_HEAD_REF: 'desk/remove-$(touch PWNED)' }, /branch/],
  ];
  for (const [name, proj, override, reason] of cases) {
    const ctx = makeRepo(removeQ001, proj);
    try {
      const env = { ...deskEnv(), ...override };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
      const r = runGate(ctx, 'q001', env);
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1, name);
      assert.ok(!/^::/m.test(r.stdout), `${name}: no workflow command can be started from the output`);
      assert.equal(existsSync(join(ctx.scratch, 'gate.json')), false, name);
      assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
      assert.match(final.stdout, /^REJECTED: /m);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: two deleted files, a deleted non-slot file, and a delete plus an add are rejected', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const cases = [
    ['two deleted files', (repo) => (writeFileSync(join(repo, 'riddles', 'q002.json'), '{}'), null), (repo) => (rmSync(join(repo, 'riddles', 'q001.json')), rmSync(join(repo, 'riddles', 'q002.json'))), /exactly one file/],
    ['a deleted file outside a slot', (repo) => writeFileSync(join(repo, 'NOTES.md'), 'x'), (repo) => rmSync(join(repo, 'NOTES.md')), /not a slot/],
    ['a delete plus an add', null, (repo) => (rmSync(join(repo, 'riddles', 'q001.json')), writeFileSync(join(repo, 'riddles', 'q002.json'), '{}')), /exactly one file/],
  ];
  for (const [name, extraBase, change, reason] of cases) {
    const ctx = makeRepo((repo, git) => {
      if (extraBase) {
        extraBase(repo);
        git('add', '-A');
        git('commit', '-q', '-m', 'more base');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'pr');
        git('checkout', '-q', 'pr');
      }
      change(repo);
    }, withBot);
    try {
      const r = runGate(ctx, 'q001', deskEnv());
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: an ordinary added riddle passes end to end (gate, riddle check, final)', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const text = JSON.stringify(GOOD_RIDDLE);
  for (const facts of [{}, deskEnv(), { PR_AUTHOR_ID: 'junk', PR_HEAD_REPO: 'mallory/fork', PR_BASE_REPO: '', PR_HEAD_REF: 'main' }]) {
    const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', 'q002.json'), text), withBot);
    try {
      const r = runGate(ctx, 'q002', facts);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /^GATE OK: riddles\/q002\.json -> q002/m);
      assert.equal(JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8')).kind, 'add');
      const rest = runRest(ctx, r.status);
      assert.equal(rest.riddle.status, 0, rest.riddle.stdout + rest.riddle.stderr);
      assert.match(rest.riddle.stdout, /^ACCEPTED: q002 \(up to 6 x 4, 1 rule step, 3 colours\)$/m);
      assert.equal(rest.final.status, 0, rest.final.stdout + rest.final.stderr);
      assert.match(rest.final.stdout, /^ACCEPTED: q002$/m);
      // and the title rule still applies
      const bad = runGate(ctx, 'q003', facts);
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout, /title/);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: a mirrored copy of a merged riddle passes the gate but fails the check', { skip: !hasGit && 'disabled by GRID_RIDDLES_NO_GIT or git unavailable' }, () => {
  const original = {
    ...GOOD_RIDDLE,
    id: 'q001',
    title: 'Original riddle',
  };
  const copy = {
    ...GOOD_RIDDLE,
    title: 'My totally new riddle',
    examples: GOOD_RIDDLE.examples.map(({ input, output }) => {
      const mirror = grid => grid.map(row => [...row].reverse().join(''));
      return { input: mirror(input), output: mirror(output) };
    }),
  };
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'riddles', 'q002.json'), JSON.stringify(copy)));
  try {
    const r = runGate(ctx, 'q002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const { riddle, final } = runRest(ctx, r.status, { existing: { 'q001.json': JSON.stringify(original) } });
    assert.notEqual(riddle.status, 0, riddle.stdout);
    assert.match(riddle.stdout, /^REJECTED: .*riddles\/q001\.json/m);
    assert.notEqual(final.status, 0);
    assert.match(final.stdout, /^REJECTED: .*riddles\/q001\.json/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('the riddle step refuses a gate.json of an unknown kind', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-riddle-'));
  try {
    for (const gate of [{ kind: 'weird', item_id: 'q001' }, { kind: 'remove', item_id: 'q001' }, { kind: 'remove', path: 'riddles/q001.json' }]) {
      writeFileSync(join(root, 'gate.json'), JSON.stringify(gate));
      const r = spawnSync(process.execPath, [RIDDLE, '--gate', join(root, 'gate.json'), '--out', root], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
      assert.notEqual(r.status, 0, JSON.stringify(gate));
      assert.match(r.stdout, /^REJECTED: /m);
      assert.equal(JSON.parse(readFileSync(join(root, 'verdict.json'), 'utf8')).accepted, false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
