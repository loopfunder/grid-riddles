import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readBoundedFile } from '../tools/desk-check/lib/common.mjs';
import { parseStrictJson } from '../tools/desk-check/lib/strict-json.mjs';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import { canonicalExamples, checkAgainstBase, checkRiddle, runRule } from '../tools/desk-check/riddle.mjs';
import { adversaryDesigns, sizeStudyDesigns } from '../tools/desk-check/fixture-studies.mjs';

const views = ['none', 'cw', 'half', 'ccw', 'lr', 'tb', 'diag', 'anti'];
const tiers = [1, 2, 3].map((n) => ({
  min_kinds: n,
  max_width: 3 + 3 * n,
  max_height: 3 + 3 * n,
  max_steps: 4 * n,
}));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const demo = draft([{ op: 'repeat', across: '2', down: '1' }], [['10'], ['210'], ['2', '0'], ['110']], 'q004');

// Forward-map each source cell to its new location, including rectangular grids.
function view(rows, kind) {
  const H = rows.length, W = rows[0].length;
  const transposed = ['cw', 'ccw', 'diag', 'anti'].includes(kind);
  const result = Array.from({ length: transposed ? W : H }, () => []);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const rr = ['tb', 'half', 'cw', 'anti'].includes(kind) ? H - 1 - r : r;
      const cc = ['lr', 'half', 'ccw', 'anti'].includes(kind) ? W - 1 - c : c;
      if (transposed) result[cc][rr] = rows[r][c];
      else result[rr][cc] = rows[r][c];
    }
  }
  return result.map((line) => line.join(''));
}

function referenceStep(rows, step) {
  const H = rows.length, W = rows[0].length;
  const positions = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) positions.push([r, c]);
  switch (step.op) {
    case 'orient':
      return view(rows, step.kind);
    case 'recolour':
      return rows.map((row) => row.replace(/\d/g, (d) => step.map.find((pair) => pair.startsWith(d))?.[1] ?? d));
    case 'repeat':
      return Array.from(
        { length: H * Number(step.down) },
        (_, r) => Array.from({ length: W * Number(step.across) }, (_, c) => rows[r % H][c % W]).join(''),
      );
    case 'crop': {
      const matches = positions.filter(([r, c]) => rows[r][c] === step.colour);
      if (!matches.length) return null;
      const ys = matches.map((p) => p[0]), xs = matches.map((p) => p[1]);
      return rows.slice(Math.min(...ys), Math.max(...ys) + 1).map((row) =>
        row.slice(Math.min(...xs), Math.max(...xs) + 1)
      );
    }
    case 'gravity': {
      const out = rows.map((row) => Array(row.length).fill(step.background));
      const vertical = ['up', 'down'].includes(step.toward);
      const positive = ['right', 'down'].includes(step.toward);
      for (const [r, c] of positions) {
        const colour = rows[r][c];
        if (colour === step.background) continue;
        const line = vertical ? rows.map((row) => row[c]) : [...rows[r]];
        const index = vertical ? r : c;
        const ahead = positive ? line.slice(index + 1) : line.slice(0, index);
        const shift = ahead.filter((d) => d === step.background).length * (positive ? 1 : -1);
        out[r + (vertical ? shift : 0)][c + (vertical ? 0 : shift)] = colour;
      }
      return out.map((row) => row.join(''));
    }
    default:
      throw Error('unknown reference operation');
  }
}

function interpret(input, rule, spec) {
  let rows = input;
  for (const step of rule) {
    rows = referenceStep(rows, step);
    if (!rows || rows.length > spec.max_height || rows[0].length > spec.max_width) return null;
  }
  return rows;
}

// A colour relation is a function iff no input digit is paired with two different outputs.
function observations(pairs, kind) {
  const pairsOfDigits = [];
  for (const [source, target] of pairs) {
    const src = view(source, kind);
    if (src.length !== target.length || src[0].length !== target[0].length) return null;
    const lhs = src.join(''), rhs = target.join('');
    for (let i = 0; i < lhs.length; i++) pairsOfDigits.push(lhs[i] + rhs[i]);
  }
  return new Set(pairsOfDigits);
}
const columns = (relation, i) => new Set([...relation].map((pair) => pair[i])).size;

function referenceCopy(left, right) {
  for (const first of [0, 1, 2]) {
    for (const second of [0, 1, 2]) {
      if (first === second) continue;
      const order = [first, second, 3 - first - second];
      const pairs = left.flatMap((pair, i) =>
        ['input', 'output'].map((field) => [pair[field], right[order[i]][field]])
      );
      if (
        views.some((kind) => {
          const rel = observations(pairs, kind);
          return rel && rel.size === columns(rel, 0) && rel.size === columns(rel, 1);
        })
      ) return true;
    }
  }
  return false;
}

// This oracle receives schema-valid data. Serialized schema and byte boundaries are tested separately.
function referenceJudgement(data, spec, merged) {
  const { examples, test: input, rule } = data;
  if (!rule.length || rule.length > spec.max_steps || new Set(rule.map((s) => s.op)).size < spec.min_kinds) {
    return null;
  }
  const inputs = [...examples.map((e) => e.input), input];
  if (new Set(inputs.map((g) => JSON.stringify(g))).size !== 4) return null;
  if (new Set(examples.map((e) => JSON.stringify(e.output))).size < 2) return null;
  if (
    inputs.concat(examples.map((e) => e.output)).some((g) =>
      g.length > spec.max_height || g[0].length > spec.max_width
    )
  ) return null;
  const teaches = (steps) => examples.every((e) => eq(interpret(e.input, steps, spec), e.output));
  if (!teaches(rule)) return null;
  const answer = interpret(input, rule, spec);
  if (!answer || eq(answer, input)) return null;
  if (new Set(examples.flatMap((e) => e.output).join('')).size === 1) return null;
  const pairs = examples.map((e) => [e.input, e.output]);
  if (
    views.some((kind) => {
      const rel = observations(pairs, kind);
      return rel && columns(rel, 0) === rel.size;
    })
  ) return null;
  if (rule.some((_, i) => teaches(rule.filter((_, j) => i !== j)))) return null;
  for (const [i, step] of rule.entries()) {
    if (step.op !== 'recolour') continue;
    for (const pair of step.map) {
      const shorter = structuredClone(rule);
      shorter[i].map = shorter[i].map.filter((p) => p !== pair);
      if (teaches(shorter) && !eq(answer, interpret(input, shorter, spec))) return null;
    }
  }
  if (spec.min_kinds > 1) {
    for (const digit of '0123456789') {
      if (teaches([{ op: 'crop', colour: digit }])) return null;
      for (const toward of ['left', 'right', 'up', 'down']) {
        if (teaches([{ op: 'gravity', toward, background: digit }])) return null;
      }
    }
    for (const across of '123') {
      for (const down of '123') {
        if (teaches([{ op: 'repeat', across, down }])) return null;
      }
    }
    // Build projections from combinations of names, independently of production's bit masks.
    let subsets = [[]];
    for (const kind of new Set(rule.map((s) => s.op))) subsets = subsets.concat(subsets.map((s) => [...s, kind]));
    if (subsets.some((s) => s.length < spec.min_kinds && teaches(rule.filter((step) => s.includes(step.op))))) {
      return null;
    }
  }
  return merged.some((other) => referenceCopy(examples, other)) ? null : answer;
}

const double = { op: 'repeat', across: '2', down: '1' };
const crop = { op: 'crop', colour: '1' };
const gravity = { op: 'gravity', toward: 'down', background: '0' };
const dye = { op: 'recolour', map: ['12', '23'] };

test('independent complete verdict and answer on 1200 deterministic generated riddles', (t) => {
  let state = 915824;
  const pick = (n) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * n);
  };
  const base = [1, 2, 3].map((n) => read('riddles/q00' + n + '.json').examples);
  const counts = { accepted: 0, rejected: 0 };
  // These cases are published studies; the checker's reference copy must match them.
  const designs = adversaryDesigns();
  for (let i = 0; i < 1200; i++) {
    const rot = { op: 'orient', kind: views[1 + pick(7)] };
    const pack = { ...gravity, toward: ['left', 'up', 'right', 'down'][pick(4)] };
    const rules = [
      [rot],
      [double],
      [crop],
      [pack],
      [dye],
      [rot, double],
      [pack, dye],
      [crop, double, pack],
      [double, pack, dye],
      [crop, rot],
      [rot, rot, double],
      [pack, pack],
    ];
    const rule = rules[i % rules.length];
    const spec = tiers[pick(3)];
    function grid() {
      const h = 1 + pick(4), w = 1 + pick(4);
      return Array.from({ length: h }, () => Array.from({ length: w }, () => String(pick(4))).join(''));
    }
    const examples = Array.from({ length: 3 }, () => {
      const input = grid();
      return { input, output: interpret(input, rule, spec) ?? ['0'] };
    });
    const data = { id: 'q004', title: 'Reference', examples, test: grid(), rule };
    assert.deepEqual(designs[i], { case: i, rule, tier: tiers.indexOf(spec), inputs: examples.map(e => e.input), test: data.test });
    if (i % 11 === 0) examples[1].output = ['9'];
    if (i % 13 === 0) data.test = examples[0].input;
    const corpus = i % 17 === 0 ? [...base, examples.toReversed()] : base;
    const expected = referenceJudgement(data, spec, corpus);
    const result = checkRiddle(JSON.stringify(data), {
      expectedId: data.id,
      spec,
      existing: corpus.map((pairs, n) => ({ name: 'comparison-' + n, key: canonicalExamples(pairs) })),
    });
    assert.equal(result.ok, expected !== null, 'case ' + i + ': ' + JSON.stringify(result.errors));
    if (expected) assert.deepEqual(result.answer, expected, 'case ' + i);
    counts[expected ? 'accepted' : 'rejected']++;
  }
  t.diagnostic(JSON.stringify(counts));
  assert.ok(counts.accepted > 120 && counts.rejected > 120);
});

function draft(rule, inputs, id = 'q024') {
  return {
    id,
    title: 'Edge case',
    rule,
    test: inputs[3],
    examples: inputs.slice(0, 3).map((input) => ({ input, output: interpret(input, rule, tiers[2]) })),
  };
}
const judge = (data, spec) => checkRiddle(JSON.stringify(data), { expectedId: data.id, spec });

test('an operation kind that cancels as a group cannot qualify a two-kind riddle for gold', () => {
  const inputs = [['120', '201'], ['102', '210'], ['112', '012'], ['102', '212']];
  const flip = { op: 'orient', kind: 'lr' };
  const data = draft([flip, double, flip, dye], inputs);
  assert.deepEqual(data.examples, draft([double, dye], inputs).examples);
  assert.match(judge(data, tiers[2]).errors[0] ?? '', /fewer.*kinds/);
});

test('a turned gravity rule with a single-step explanation cannot earn the two-kind tier', () => {
  const inputs = [['021', '102'], ['200', '012'], ['011', '002'], ['103', '010']];
  const data = draft([{ op: 'orient', kind: 'cw' }, gravity, { op: 'orient', kind: 'ccw' }], inputs, 'q014');
  assert.deepEqual(data.examples, draft([{ ...gravity, toward: 'right' }], inputs).examples);
  assert.match(judge(data, tiers[1]).errors[0] ?? '', /single.*gravity/);
});

test('a recolour entry deciding the answer needs a worked demonstration', () => {
  const rule = [double, { op: 'recolour', map: ['12', '98'] }];
  const data = draft(rule, [['1'], ['01'], ['11'], ['91']], 'q014');
  assert.match(judge(data, tiers[1]).errors[0] ?? '', /98.*example/);
  for (
    const inputs of [
      [['1'], ['09'], ['11'], ['91']], // Both mappings taught.
      [['1'], ['01'], ['11'], ['10']], // Extra mapping has no effect anywhere.
    ]
  ) assert.ok(judge(draft(rule, inputs, 'q014'), tiers[1]).ok);
});

test('manifest length is checked before parsing a change list', () => {
  const result = evaluateGate({ nameStatus: 'M\0' + 'a'.repeat(4096) + '\0' });
  assert.match(result.reason, /change list.*too large/);
});

test('required fields, scalar boundaries and serialized file edges', () => {
  const raw = JSON.stringify(demo);
  const check = (text, id = 'q004') => checkRiddle(text, { spec: tiers[0], expectedId: id });
  for (const title of ['0', "A b'c,-9", 'Z'.repeat(59), 'Z'.repeat(60)]) {
    assert.ok(judge({ ...demo, title }, tiers[0]).ok, title);
  }
  for (const title of ['', ' A', 'A ', 'A\n', '-A', 'A.B', 'À', 'Z'.repeat(61)]) {
    assert.match(judge({ ...demo, title }, tiers[0]).errors[0], /title/);
  }
  for (const id of ['q001', 'q033']) assert.ok(check(JSON.stringify({ ...demo, id }), id).ok);
  for (const id of ['q000', 'q034', 'q01', 'q0033', 'q033\n', 4]) {
    assert.match(check(JSON.stringify({ ...demo, id }), id).errors[0], /id/);
  }
  const objects = [demo, demo.examples[0], ...[
    { op: 'orient', kind: 'cw' },
    crop,
    double,
    dye,
    gravity,
  ]];
  for (const original of objects) {
    function changed(object) {
      if (original === demo) return object;
      if (original.op) return { ...demo, rule: [object] };
      return { ...demo, examples: [object, ...demo.examples.slice(1)] };
    }
    for (const key of [...Object.keys(original), 'unknown']) {
      const obj = { ...original };
      if (key === 'unknown') obj[key] = false;
      else delete obj[key];
      assert.match(judge(changed(obj), tiers[0]).errors[0], /exactly|unknown operation/);
    }
  }
  for (const n of [0, 1, 2, 4]) {
    assert.match(judge({ ...demo, examples: Array(n).fill(demo.examples[0]) }, tiers[0]).errors[0], /three/);
  }
  for (const n of [4095, 4096, 4097]) assert.equal(check(raw.padEnd(n)).ok, n <= 4096);
  assert.ok(check('\r\t\n ' + raw.replace('"id"', '"\\u0069d"')).ok);
  for (
    const text of [
      '',
      ' ',
      '\u00a0' + raw,
      raw + 'false',
      raw + '\0',
      '\ufeff' + raw,
      '{"\\u0069d":"q004",' + raw.slice(1),
      raw.replace('"op"', '"op":null,"\\u006fp"'),
      raw.replace('}', ',}'),
      raw.replace('"id"', '"\\uz123"'),
    ]
  ) assert.equal(check(text).ok, false);
  for (const key of ['__proto__', 'prototype', 'constructor']) {
    assert.match(check(raw.replace('"op":', JSON.stringify(key) + ':null,"op":')).errors[0], /forbidden/);
  }
  for (const n of [4, 5, 6, 1500]) {
    const nested = '['.repeat(n) + '0' + ']'.repeat(n);
    if (n <= 5) assert.doesNotThrow(() => parseStrictJson(nested, { maxDepth: 5 }));
    else assert.match(check(nested).errors[0], /nesting/);
  }
});

test('grid and operation edges in successful full submissions', () => {
  for (const across of ['1', '2', '3']) {
    for (const down of ['1', '2', '3']) {
      const rule = [{ op: 'repeat', across, down }];
      const data = draft(rule, [['0'], ['9'], ['19'], ['09']], 'q004');
      assert.equal(judge(data, tiers[0]).ok, across !== '1' || down !== '1');
    }
  }
  for (const axis of ['across', 'down']) {
    for (const bad of ['0', '4', '02', '2.0', '', 2, null]) {
      assert.match(judge({ ...demo, rule: [{ ...double, [axis]: bad }] }, tiers[0]).errors[0], /repeat factors/);
    }
  }
  for (const [op, key] of [[crop, 'colour'], [gravity, 'background']]) {
    for (const value of [-1, 0, '00', '10', 'a', '９', '0\n']) {
      assert.match(judge({ ...demo, rule: [{ ...op, [key]: value }] }, tiers[0]).errors[0], /colour digit/);
    }
  }
  const digits = '0123456789';
  const pairs = [...digits].map((d, i) => d + digits[(i + 1) % 10]);
  const inputs = [['01234'], ['56789'], ['036'], ['908']];
  for (const n of [1, 9, 10]) {
    const data = draft([double, { op: 'recolour', map: pairs.slice(0, n) }], inputs);
    assert.ok(judge(data, { ...tiers[2], min_kinds: 2 }).ok);
  }
  for (const map of [[], [...pairs, '01'], ['01', '02'], ['00'], ['1'], ['000'], [12]]) {
    assert.match(judge({ ...demo, rule: [{ op: 'recolour', map }] }, tiers[0]).errors[0], /map|pair|digit/);
  }
  for (const testGrid of [[], [''], ['0', '00'], ['1 '], ['９'], [0]]) {
    assert.equal(judge({ ...demo, test: testGrid }, tiers[0]).ok, false);
  }
  // Exactly two different example outputs, a one-cell input, nonzero background, and missing markers.
  const data = draft([crop], [['01'], ['10'], ['191'], ['001']], 'q004');
  assert.ok(judge(data, tiers[0]).ok);
  assert.match(judge({ ...data, test: ['0'] }, tiers[0]).errors[0], /test input.*absent/);
  for (const toward of ['up', 'right', 'down', 'left']) {
    for (const background of ['0', '9']) {
      const step = { ...gravity, toward, background };
      const data = draft([step], [['019', '210'], ['919', '031'], ['129', '902'], ['019', '920', '301']], 'q004');
      const expected = referenceJudgement(data, tiers[0], []);
      assert.deepEqual(judge(data, tiers[0]).answer ?? null, expected);
    }
  }
});

test('all 144 joint seed symmetries with a global digit permutation and reordered pairs', t => {
  const corpus = mkdtempSync(join(tmpdir(), 'grid-seed-views-'));
  t.after(() => rmSync(corpus, {recursive:true, force:true}));
  for (const id of ['q001', 'q002', 'q003']) {
    const seed = read('riddles/' + id + '.json');
    writeFileSync(join(corpus, id + '.json'), JSON.stringify(seed));
    const original = seed.examples;
    const key = canonicalExamples(original);
    for (const kind of views) {
      for (const i of [0, 1, 2]) {
        for (const j of [0, 1, 2]) {
          if (i === j) continue;
          const change = (grid) =>
            view(grid, kind).map((row) => row.replace(/\d/g, (d) => '5839046172'[Number(d)]));
          const transformed = [i, j, 3 - i - j].map((n) => ({
            input: change(original[n].input),
            output: change(original[n].output),
          }));
          assert.ok(referenceCopy(original, transformed));
          assert.equal(canonicalExamples(transformed), key);
          const swapAxes = ['cw', 'ccw', 'anti', 'diag'].includes(kind);
          const rule = seed.rule.map((step) => {
            if (step.op === 'crop') return { ...step, colour: change([step.colour])[0] };
            if (step.op === 'gravity') {
              const toward = ['down', 'left', 'up', 'right', 'down', 'up', 'right', 'left'][views.indexOf(kind)];
              return { ...step, toward, background: change([step.background])[0] };
            }
            if (step.op === 'orient') {
              return { ...step, kind: ['lr', 'tb', 'anti', 'diag'].includes(kind) ? 'ccw' : 'cw' };
            }
            return swapAxes ? { ...step, across: step.down, down: step.across } : step;
          });
          const disguised = {
            id: 'q004',
            title: 'New cover',
            examples: transformed,
            test: change(seed.test),
            rule,
          };
          const actual = checkAgainstBase(JSON.stringify(disguised), {
            expectedId: 'q004',
            specsDir: fileURLToPath(new URL('../desk/items/', import.meta.url)),
            existingDir: corpus,
          });
          assert.equal(actual.ok, false);
          assert.ok(actual.errors[0].includes('copies the examples in riddles/' + id), actual.errors[0]);
        }
      }
    }
  }
});

// Generate a full, legal base at its real tier limits, independent of ignored witness files.
function largeRiddle(n) {
  const id = 'q' + String(n).padStart(3, '0');
  const spec = read('desk/items/' + id + '.json').spec;
  const size = spec.max_height;
  const rule = [{ op: 'crop', colour: '9' }, double, gravity, { op: 'orient', kind: 'cw' }, gravity];
  for (let i = 1; i <= 7; i++) rule.push({ op: 'recolour', map: [String(i) + String(i + 1)] });
  rule.length = spec.max_steps;
  let state = 81291 * n;
  function input() {
    const cells = Array.from({ length: size }, () =>
      Array.from({ length: size }, () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return '00011122'[state >>> 29];
      }));
    cells[0][1] = cells[size - 1][Math.floor(size / 2)] = '9';
    return cells.map((row) => row.join(''));
  }
  return draft(rule, Array.from({ length: 4 }, input), id);
}

test('honest work at each tier maximum and a 32-slot base under the 20 second deadline', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'riddle-edges-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const corpus = join(directory, 'base');
  mkdirSync(corpus);
  const keys = new Set();
  let candidate;
  // These size studies are published; the checker's reference copy must match them.
  const designs = sizeStudyDesigns(fileURLToPath(new URL('../desk/items/', import.meta.url)));
  for (let n = 1; n <= 33; n++) {
    const data = largeRiddle(n);
    assert.deepEqual(designs[n - 1], { id: data.id, rule: data.rule, inputs: [...data.examples.map(e => e.input), data.test] });
    const spec = read('desk/items/' + data.id + '.json').spec;
    const text = JSON.stringify(data).padEnd(4096);
    assert.equal(Buffer.byteLength(text), 4096);
    const v = checkRiddle(text, { spec, expectedId: data.id });
    assert.ok(v.ok, data.id + ' ' + v.errors);
    assert.deepEqual([v.stats.width, v.stats.height, v.stats.steps], [
      spec.max_width,
      spec.max_height,
      spec.max_steps,
    ]);
    assert.ok(!keys.has(v.key), data.id);
    keys.add(v.key);
    if ([13, 23, 33].includes(n)) {
      for (const name of ['max_width', 'max_height', 'max_steps']) {
        const under = judge(data, { ...spec, [name]: spec[name] - 1 });
        assert.equal(under.ok, false, name);
      }
    }
    const path = join(n === 33 ? directory : corpus, data.id + '.json');
    writeFileSync(path, text);
    if (n === 33) candidate = path;
  }
  const program = fileURLToPath(new URL('../tools/desk-check/riddle.mjs', import.meta.url));
  const start = performance.now();
  const cli = spawnSync(process.execPath, [program, candidate, '--existing', corpus], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  t.diagnostic('Full-base CLI including process startup: ' + (performance.now() - start).toFixed(1) + ' ms');
  assert.ifError(cli.error);
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /ACCEPTED: q033/);
  for (
    const bytes of [
      Buffer.from([0xff]),
      Buffer.from([0xc2]),
      Buffer.from([0xe0, 0x80, 0x80]),
      Buffer.from([0xef, 0xbb, 0xbf, 123]),
      Buffer.from([0]),
    ]
  ) {
    writeFileSync(candidate, bytes);
    const cli = spawnSync(process.execPath, [program, candidate], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stdout, /^REJECTED: .*(UTF-8|byte order mark|NUL)/);
  }
  truncateSync(candidate, 64 * 1024 * 1024); // Sparse regular file. No bulk allocation.
  const huge = spawnSync(process.execPath, [program, candidate], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(huge.status, 1, huge.stderr);
  assert.match(huge.stdout, /max 4096 bytes/);
});

test('last deterministic work unit is usable and exhaustion never passes', () => {
  const data = largeRiddle(33);
  const text = JSON.stringify(data);
  let lo = 0, hi = 4_000_000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (checkRiddle(text, { spec: tiers[2], maxWork: mid }).ok) hi = mid;
    else lo = mid;
  }
  assert.ok(checkRiddle(text, { spec: tiers[2], maxWork: hi }).ok);
  assert.match(checkRiddle(text, { spec: tiers[2], maxWork: hi - 1 }).errors[0], /too large to verify/);
});

test('the visible answer dimensions cannot turn a constant fill into a riddle', () => {
  const data = draft([crop], [['01'], ['110'], ['01110'], ['0011']], 'q004');
  assert.match(judge(data, tiers[0]).errors[0] ?? '', /fill/);
});

test('byte reader stops at the slot cap and rejects non-files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bounded-input-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'entry.json');
  writeFileSync(file, '123');
  assert.equal(readBoundedFile(file, 3).toString(), '123');
  assert.throws(() => readBoundedFile(file, 2), /too large/);
  assert.throws(() => readBoundedFile(dir, 3), /regular file/);
  const unicode = JSON.stringify(demo).padEnd(4095) + 'é';
  assert.equal(unicode.length, 4096);
  assert.match(checkRiddle(unicode, { spec: tiers[0] }).errors[0], /4097 bytes/);
});

test('edge-shaped grids, stable packing, and rectangular intermediate limits', () => {
  const ops = [
    ...views.slice(1).map((kind) => ({ op: 'orient', kind })),
    ...['up', 'right', 'down', 'left'].map((toward) => ({ op: 'gravity', toward, background: '9' })),
    { op: 'recolour', map: ['01', '10', '91'] },
    { op: 'crop', colour: '9' },
  ];
  for (const grid of [['9'], ['29109'], ['9', '1', '9', '0'], ['909', '279'], ['999', '999']]) {
    for (const step of ops) assert.deepEqual(runRule(grid, [step], tiers[2]), referenceStep(grid, step));
  }
  const limits = { ...tiers[0], max_width: 2, max_height: 3 };
  const rectangle = ['01', '19', '91'];
  assert.deepEqual(runRule(rectangle, [{ op: 'orient', kind: 'cw' }], tiers[0]), ['910', '191']);
  assert.throws(() => runRule(rectangle, [{ op: 'orient', kind: 'cw' }, crop], limits), /3 x 2.*2 x 3/);
});
