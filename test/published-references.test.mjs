// Published-reference corpus, exercised on this repository's real Git history.
// Removed riddles, published studies and the current generator's witnesses must
// not pass any open slot, retargeted or disguised; accepted work and honest
// originals must keep their verdicts; the trusted gate fails closed without history.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkAgainstBase, checkRiddle, existingKeys, resultVerdict, runRule } from '../tools/desk-check/riddle.mjs';
import { generatedStudies, publishedReferences, recordedStudies } from '../tools/desk-check/riddle-references.mjs';
import { collectReferences } from '../tools/desk-check/lib/references.mjs';
import { loadProject, matchSlot } from '../tools/desk-check/lib/common.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SPECS = join(ROOT, 'desk', 'items');
const BOOK = join(ROOT, 'riddles');
const read = path => readFileSync(join(ROOT, path), 'utf8');
const kit = JSON.parse(read('desk/kit.json'));
const project = loadProject(join(ROOT, 'desk', 'project.json'));
const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

const ITEMS = readdirSync(SPECS).filter(name => /^q\d{3}\.json$/.test(name)).map(name => name.slice(0, 4)).sort();
const ACCEPTED = new Set(git(ROOT, 'ls-tree', '--name-only', 'HEAD', 'riddles/').split('\n')
  .map(path => /^riddles\/(q\d{3})\.json$/.exec(path)?.[1]).filter(Boolean));
const OPEN = ITEMS.filter(id => !ACCEPTED.has(id));
const references = () => publishedReferences({ root: ROOT, requireHistory: true });

// Everything below is derived from HEAD: open slots, accepted riddles, the blobs
// that ever sat at a slot path, and the native verdict each accepted riddle gets.
const isSlotPath = path => matchSlot(project, path) !== null;
function removedBlobs(dir = ROOT) {
  const accepted = new Set(git(dir, 'ls-tree', '-r', '--full-tree', 'HEAD', '--', kit.catalog).split('\n')
    .map(line => /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line)).filter(m => m && isSlotPath(m[2])).map(m => m[1]));
  const removed = new Map();
  let path;
  for (const line of git(dir, 'log', '--no-renames', '--raw', '--no-abbrev', '--format=', 'HEAD', '--', kit.catalog).split('\n')) {
    const m = /^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) \w\t(.+)$/.exec(line);
    if (!m || !isSlotPath(m[3])) continue;
    path = m[3];
    for (const oid of [m[1], m[2]]) if (!/^0+$/.test(oid) && !accepted.has(oid) && !removed.has(oid)) removed.set(oid, path);
  }
  return removed;
}
// The line local.mjs prints for an accepted riddle without any reference check.
function nativeLine(dir, id) {
  const text = readFileSync(join(dir, kit.catalog, `${id}.json`), 'utf8');
  const verdict = resultVerdict(id, checkAgainstBase(text, { specsDir: join(dir, 'desk', 'items'), expectedId: id,
    existingDir: join(dir, kit.catalog), skipName: `${id}.json` }));
  return verdict.accepted ? `ACCEPTED: ${verdict.summary}` : `REJECTED: ${verdict.reason}`;
}
const check = (riddle, id, refs = references) => checkAgainstBase(JSON.stringify(riddle, null, 2) + '\n', {
  specsDir: SPECS, expectedId: id, existingDir: BOOK, references: refs,
});
const REFERENCE_REASON = /copies the examples of (removed piece|published study)|distant from (removed piece|published study)/;

// The orientation adaptation the project's own tools use: turn or mirror every
// grid, rename the colours, reorder the pairs, and rewrite the rule to match.
const KINDS = ['cw', 'half', 'ccw', 'lr', 'tb', 'diag', 'anti'];
const WIDE = { max_width: 12, max_height: 12, max_steps: 12 };
const turn = (grid, kind) => runRule(grid, [{ op: 'orient', kind }], WIDE);
const inverse = kind => ({ cw: 'ccw', ccw: 'cw' })[kind] ?? kind;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const PROBE = ['1234', '5678', '9012'];
const GRAVITY_PROBE = ['1020', '0304', '5006'];
function disguise(riddle, kind, palette) {
  const paint = grid => grid.map(row => row.replace(/\d/g, d => palette[Number(d)]));
  const move = grid => turn(paint(grid), kind);
  const conjugate = steps => grid => turn(runRule(turn(grid, inverse(kind)), steps, WIDE), kind);
  const rule = riddle.rule.map(step => {
    switch (step.op) {
      case 'orient': {
        const target = conjugate([step])(PROBE);
        return { op: 'orient', kind: KINDS.find(k => same(turn(PROBE, k), target)) };
      }
      case 'recolour': return { op: 'recolour', map: step.map.map(pair => palette[Number(pair[0])] + palette[Number(pair[1])]) };
      case 'crop': return { op: 'crop', colour: palette[Number(step.colour)] };
      case 'gravity': {
        const target = conjugate([{ ...step, background: '0' }])(GRAVITY_PROBE);
        const toward = ['up', 'right', 'down', 'left'].find(d =>
          same(runRule(GRAVITY_PROBE, [{ op: 'gravity', toward: d, background: '0' }], WIDE), target));
        return { op: 'gravity', toward, background: palette[Number(step.background)] };
      }
      case 'repeat': return ['cw', 'ccw', 'diag', 'anti'].includes(kind) ? { ...step, across: step.down, down: step.across } : step;
      default: throw new Error('unknown step');
    }
  });
  return {
    ...riddle, title: 'A new cover',
    examples: riddle.examples.map(({ input, output }) => ({ input: move(input), output: move(output) })).reverse(),
    test: move(riddle.test), rule,
  };
}

// Every reference as a complete riddle: removed blobs and published study texts
// from the full history, the recorded earlier generator outputs, and the current
// generators' output (make-witnesses.mjs and the generators in the test files).
function referencePieces() {
  const { references: texts } = collectReferences({
    root: ROOT, catalog: kit.catalog, globs: kit.references, requireHistory: true,
    isSlot: path => matchSlot(project, path) !== null,
  });
  const pieces = [];
  const unusable = [];
  for (const reference of texts) {
    let value;
    try {
      value = JSON.parse(reference.text);
    } catch {
      unusable.push(reference.path);
      continue;
    }
    const riddles = Array.isArray(value?.examples) ? [value]
      : Array.isArray(value?.studies) ? value.studies.map(s => s.riddle)
        : Object.values(value ?? {}).filter(v => Array.isArray(v?.examples));
    if (!riddles.length) unusable.push(reference.path);
    for (const riddle of riddles) pieces.push({ family: reference.kind, source: `${reference.kind} ${reference.path}@${reference.blob.slice(0, 12)}`, riddle });
  }
  for (const study of recordedStudies(ROOT)) pieces.push({ family: 'recorded', source: `recorded ${study.path}`, riddle: study.piece });
  for (const study of generatedStudies(ROOT)) {
    const family = study.path.startsWith('tools/desk-check/make-witnesses.mjs#') ? 'witness' : 'test generator';
    pieces.push({ family, source: `generated ${study.path}`, riddle: study.piece });
  }
  return { pieces, unusable };
}

const SPEC = Object.fromEntries(ITEMS.map(id => [id, JSON.parse(read(`desk/items/${id}.json`)).spec]));
const PEERS = existingKeys(BOOK, { specsDir: SPECS });

test('every removed riddle, published study and generated witness is refused at every open slot', { timeout: 900_000 }, () => {
  assert.ok(OPEN.length >= 1, 'at least one open slot');
  const { pieces, unusable } = referencePieces();
  const sources = new Set(pieces.map(p => p.source.replace(/@[0-9a-f]{12}$/, '')));
  const blobs = new Set(pieces.map(p => /@([0-9a-f]{12})$/.exec(p.source)?.[1]).filter(Boolean));
  // Every blob that ever sat at a slot path and is not accepted at HEAD is a removed piece.
  for (const [oid, path] of removedBlobs()) {
    assert.ok(sources.has(`removed ${path}`) && blobs.has(oid.slice(0, 12)), `missing removed piece ${path} ${oid}`);
  }
  // Every row of the recorded table, every witness and every test-generator case is a reference.
  for (const study of recordedStudies(ROOT)) assert.ok(sources.has(`recorded ${study.path}`), study.path);
  for (const study of generatedStudies(ROOT)) assert.ok(sources.has(`generated ${study.path}`), study.path);
  assert.deepEqual(unusable.filter(p => !/book-activity|slot-studies/.test(p)), [], 'every other reference parses as a riddle');
  const { entries } = references();
  const tally = {};
  const failures = [];
  for (const [i, { family, source, riddle }] of pieces.entries()) {
    const row = tally[family] ??= { pieces: 0, pairs: 0, refused: 0, baselinePasses: 0, referenceRejections: 0 };
    row.pieces++;
    for (const [j, id] of OPEN.entries()) {
      const plain = { ...riddle, id };
      // The test-generator family (1,953 small random cases) is retargeted only;
      // every other reference is also disguised (turned, recoloured, reordered).
      const variants = [['retarget', plain]];
      if (family !== 'test generator') variants.push(['disguise', disguise(plain, KINDS[(i + j) % KINDS.length], '5839046172')]);
      for (const [how, candidate] of variants) {
        row.pairs++;
        let before, after;
        if (family === 'test generator') {
          // Thousands of cases: the same judgement in process, once. Reference
          // checks run strictly after every native check, so a reference reason
          // means the native checks passed (the other families verify this).
          after = checkRiddle(JSON.stringify(candidate), { expectedId: id, spec: SPEC[id], existing: PEERS, references: entries });
          before = { ok: !after.ok && REFERENCE_REASON.test(after.errors[0]), errors: after.errors };
        } else {
          before = check(candidate, id, null);
          after = check(candidate, id);
        }
        if (before.ok) row.baselinePasses++;
        if (after.ok) failures.push(`${source} -> ${id} (${how})`);
        else row.refused++;
        // A pair that passed the old checker must now fail on a reference.
        if (before.ok && !after.ok) {
          if (REFERENCE_REASON.test(after.errors[0])) row.referenceRejections++;
          else failures.push(`${source} -> ${id} (${how}) refused for another reason: ${after.errors[0]}`);
        }
        if (!before.ok) assert.equal(after.errors[0], before.errors[0], 'a native rejection keeps its reason');
      }
    }
  }
  assert.deepEqual(failures, []);
  const total = Object.values(tally).reduce((t, r) => ({ pairs: t.pairs + r.pairs, refused: t.refused + r.refused,
    baselinePasses: t.baselinePasses + r.baselinePasses, referenceRejections: t.referenceRejections + r.referenceRejections }),
  { pairs: 0, refused: 0, baselinePasses: 0, referenceRejections: 0 });
  assert.equal(total.refused, total.pairs);
  assert.equal(total.referenceRejections, total.baselinePasses);
  assert.ok(total.baselinePasses > 0, 'some references passed the checker before the change');
  console.log(`# reference pairs ${JSON.stringify({ pieces: pieces.length, open: OPEN.length, ...total, byFamily: tally })}`);
});

test('removed riddles and studies are labelled with their provenance', () => {
  const { history, entries, counts } = references();
  assert.equal(history, true);
  const labels = new Set(entries.map(e => e.label));
  const removed = removedBlobs();
  assert.ok(removed.size > 0, 'the history holds removed slot files');
  for (const [oid, path] of removed) {
    // A removed blob whose examples equal an earlier entry is kept once, under that entry.
    const label = `removed piece ${path} (blob ${oid.slice(0, 12)})`;
    const text = git(ROOT, 'cat-file', 'blob', oid);
    const lesson = JSON.stringify(JSON.parse(text).examples);
    assert.ok(labels.has(label) || entries.some(e => JSON.stringify(e.examples) === lesson), label);
  }
  for (const study of recordedStudies(ROOT)) {
    const lesson = JSON.stringify(study.piece.examples);
    assert.ok(labels.has(`published study ${study.path} (recorded in tools/desk-check/historical-studies.json)`)
      || entries.some(e => JSON.stringify(e.examples) === lesson), study.path);
  }
  for (const label of labels) {
    assert.match(label, /^(removed piece \S+ \(blob [0-9a-f]{12}\)|published study \S+ \((blob [0-9a-f]{12}|recorded in \S+|generated, sha256 [0-9a-f]{12})\))( entry \d+)?$/);
  }
  // The study table holds single pairs and the activity log holds no riddle: neither yields a lesson.
  assert.ok(counts.skipped >= 2);
  console.log(`# reference counts ${JSON.stringify({ texts: references().texts, entries: entries.length, ...counts })}`);
});

test('every accepted riddle keeps its native local verdict, byte for byte', { timeout: 120_000 }, () => {
  assert.ok(ACCEPTED.size > 0);
  for (const id of ACCEPTED) {
    const run = spawnSync(process.execPath, ['tools/desk-check/local.mjs', `riddles/${id}.json`], { cwd: ROOT, encoding: 'utf8' });
    const line = nativeLine(ROOT, id);
    assert.match(line, /^ACCEPTED: /, `${id} reads back as accepted`);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(run.stdout, `Slot: riddles/${id}.json | Pull request title must be exactly: ${id}\n${line}\n`);
  }
});

// Honest originals are not published here: a passing open-slot answer in a public
// test would itself become free to copy. The coordinator's private roster
// ({ "q012": riddle, ... }) is read from the file named by GRID_HONEST_CONTROLS.
const controls = process.env.GRID_HONEST_CONTROLS;
test('honest original riddles at each tier still pass their open slots',
  { skip: !controls && 'set GRID_HONEST_CONTROLS to the private honest roster' }, t => {
    const roster = JSON.parse(readFileSync(controls, 'utf8'));
    const tiers = new Set();
    let checked = 0;
    for (const [id, riddle] of Object.entries(roster)) {
      if (!OPEN.includes(id)) continue; // filled since the roster was written
      const verdict = checkAgainstBase(JSON.stringify(riddle), { specsDir: SPECS, expectedId: id, existingDir: BOOK, references });
      assert.equal(verdict.ok, true, `${id}: ${verdict.errors?.join(' ')}`);
      tiers.add(SPEC[id].min_kinds);
      checked++;
    }
    assert.deepEqual([...tiers].sort(), [...new Set(OPEN.map(id => SPEC[id].min_kinds))].sort());
    t.diagnostic(`${checked} honest controls accepted`);
  });

// A disposable repository holding this working tree, committed on top of the
// real history (full), on top of a depth-1 clone (shallow), or with no Git at all.
function workingTreeCopy(t, mode) {
  // Real paths: the CLI runs main() only when argv[1] is its own real path.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `grid-refs-${mode}-`)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = (...args) => git(ROOT, 'ls-files', '-z', ...args).split('\0').filter(Boolean);
  const deleted = new Set(list('-d'));
  const changed = list('-m', '-o', '--exclude-standard').filter(path => !deleted.has(path));
  if (mode === 'none') {
    for (const path of list().filter(path => !deleted.has(path)).concat(changed)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      cpSync(join(ROOT, path), join(dir, path));
    }
    return dir;
  }
  rmSync(dir, { recursive: true });
  execFileSync('git', ['clone', '-q', '--no-local', ...(mode === 'shallow' ? ['--depth', '1'] : []), `file://${ROOT}`, dir],
    { env: ENV, stdio: 'ignore' });
  for (const path of changed) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(ROOT, path), join(dir, path));
  }
  for (const path of deleted) rmSync(join(dir, path), { force: true });
  if (changed.length || deleted.size) {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'working tree');
  }
  return dir;
}

function gateRun(dir, id, riddle) {
  const out = mkdtempSync(join(tmpdir(), 'grid-refs-gate-'));
  try {
    writeFileSync(join(out, 'gate.json'), JSON.stringify({ kind: 'add', item_id: id, path: `riddles/${id}.json`, file: 'submission.json' }));
    writeFileSync(join(out, 'submission.json'), typeof riddle === 'string' ? riddle : JSON.stringify(riddle, null, 2) + '\n');
    const run = spawnSync(process.execPath, [join(dir, 'tools/desk-check/riddle.mjs'), '--gate', join(out, 'gate.json'),
      '--existing', join(dir, 'riddles'), '--specs', join(dir, 'desk/items'), '--out', out], { encoding: 'utf8' });
    return { status: run.status, stdout: run.stdout, verdict: JSON.parse(readFileSync(join(out, 'verdict.json'), 'utf8')) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// A current witness for an open slot: a public study every check must refuse.
const openWitness = () => generatedStudies(ROOT).find(s => s.path.startsWith('tools/desk-check/make-witnesses.mjs#') && OPEN.includes(s.piece.id)).piece;

test('the trusted gate fails closed on a shallow or history-less base; a local check says what it skipped', t => {
  const witness = openWitness();
  for (const [mode, reason] of [['shallow', /trusted checkout is shallow/], ['none', /no Git history/]]) {
    const dir = workingTreeCopy(t, mode);
    const run = gateRun(dir, witness.id, witness);
    assert.equal(run.status, 1, run.stdout);
    assert.equal(run.verdict.accepted, false);
    assert.match(run.verdict.reason, /^cannot read the published references: /);
    assert.match(run.verdict.reason, reason);
    if (mode === 'shallow') {
      // HEAD's catalogue is still readable, so accepted work reads back unchanged.
      for (const id of ACCEPTED) {
        const local = spawnSync(process.execPath, ['tools/desk-check/local.mjs', `riddles/${id}.json`], { cwd: dir, encoding: 'utf8' });
        assert.equal(local.stdout.split('\n').at(-2), nativeLine(dir, id), id);
      }
    } else {
      // The contributor's local check still runs, names the skipped check, and
      // still refuses the current generator's witness.
      writeFileSync(join(dir, `riddles/${witness.id}.json`), JSON.stringify(witness, null, 2) + '\n');
      const local = spawnSync(process.execPath, ['tools/desk-check/local.mjs', `riddles/${witness.id}.json`], { cwd: dir, encoding: 'utf8' });
      assert.equal(local.status, 1, local.stdout);
      assert.match(local.stdout, /^removed-piece check skipped: /m);
      assert.ok(local.stdout.includes(`REJECTED: this riddle copies the examples of published study tools/desk-check/make-witnesses.mjs#${witness.id}`), local.stdout);
    }
  }
});

// Three witnesses, each written for one open slot and natively admissible at another.
function plantable(dir) {
  const found = [];
  const used = new Set();
  for (const { piece } of generatedStudies(ROOT).filter(s => s.path.startsWith('tools/desk-check/make-witnesses.mjs#'))) {
    if (!OPEN.includes(piece.id) || used.has(piece.id)) continue;
    const target = OPEN.find(id => id !== piece.id && !used.has(id) && checkAgainstBase(JSON.stringify({ ...piece, id }),
      { specsDir: join(dir, 'desk/items'), expectedId: id, existingDir: join(dir, 'riddles') }).ok);
    if (!target) continue;
    used.add(piece.id).add(target);
    found.push({ piece, home: piece.id, target });
    if (found.length === 3) return found;
  }
  throw new Error('not enough natively admissible witnesses among the open slots');
}

test('a planted piece committed, deleted and resubmitted elsewhere is refused as a removed piece', t => {
  const dir = workingTreeCopy(t, 'full');
  const [planted, study, example] = plantable(dir);
  writeFileSync(join(dir, `riddles/${planted.home}.json`), JSON.stringify(planted.piece, null, 2) + '\n');
  git(dir, 'add', `riddles/${planted.home}.json`);
  git(dir, 'commit', '-q', '-m', planted.home);
  rmSync(join(dir, `riddles/${planted.home}.json`));
  git(dir, 'commit', '-q', '-am', `Remove riddles/${planted.home}.json`);
  // A study committed later under an enrolled glob and a Markdown example are references too.
  writeFileSync(join(dir, 'test/fixtures/planted-study.json'), JSON.stringify(study.piece));
  writeFileSync(join(dir, 'docs/PLANTED.md'), '# Planted\n\n```json\n' + JSON.stringify(example.piece, null, 2) + '\n```\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'studies');

  for (const id of [planted.target, planted.home]) {
    const run = gateRun(dir, id, { ...planted.piece, id });
    assert.equal(run.status, 1, run.stdout);
    assert.ok(run.verdict.reason.startsWith(`this riddle copies the examples of removed piece riddles/${planted.home}.json (blob `), run.verdict.reason);
  }
  const shifted = gateRun(dir, study.target, disguise({ ...study.piece, id: study.target }, 'lr', '0123456789'));
  assert.equal(shifted.status, 1, shifted.stdout);
  assert.match(shifted.verdict.reason, /published study test\/fixtures\/planted-study\.json \(blob /);
  const documented = gateRun(dir, example.target, { ...example.piece, id: example.target });
  assert.equal(documented.status, 1, documented.stdout);
  assert.match(documented.verdict.reason, /published study docs\/PLANTED\.md#json-1 \(blob /);
  // A readback of accepted work is never compared with references.
  for (const id of ACCEPTED) {
    const local = spawnSync(process.execPath, ['tools/desk-check/local.mjs', `riddles/${id}.json`], { cwd: dir, encoding: 'utf8' });
    assert.equal(local.stdout.split('\n')[1], nativeLine(dir, id), id);
  }
});
