import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as checker from '../tools/desk-check/riddle.mjs';
import { crossCheckDesigns } from '../tools/desk-check/fixture-studies.mjs';

const spec = { max_width: 12, max_height: 12, max_steps: 12, min_kinds: 1 };
const directions = ['up', 'right', 'down', 'left'];
const orientations = ['cw', 'half', 'ccw', 'lr', 'tb', 'diag', 'anti'];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const repeat = { op: 'repeat', across: '2', down: '1' };
const crop = { op: 'crop', colour: '1' };

function turn(rows) {
  return Array.from(rows[0], (_, x) => rows.map(row => row[x]).reverse().join(''));
}
function flip(rows) {
  return rows.map(row => [...row].reverse().join(''));
}

// Independent oracle. Orientations are compositions, crops peel edge strips,
// and gravity repeatedly swaps neighbouring cells until a full pass is stable.
function oracle(rows, rule, limits = spec) {
  for (const step of rule) {
    switch (step.op) {
      case 'orient': {
        const action = orientations.indexOf(step.kind);
        if (action >= 3) rows = flip(rows);
        for (let n = action < 3 ? action + 1 : [0, 2, 3, 1][action - 3]; n; n--) {
          rows = turn(rows);
        }
        break;
      }
      case 'recolour':
        rows = rows.map(row => [...row].map(c =>
          step.map.find(pair => pair[0] === c)?.[1] ?? c).join(''));
        break;
      case 'crop':
        if (!rows.some(row => row.includes(step.colour))) return null;
        while (!rows[0].includes(step.colour)) rows = rows.slice(1);
        while (!rows.at(-1).includes(step.colour)) rows = rows.slice(0, -1);
        while (rows.every(row => row[0] !== step.colour)) rows = rows.map(row => row.slice(1));
        while (rows.every(row => row.at(-1) !== step.colour)) rows = rows.map(row => row.slice(0, -1));
        break;
      case 'repeat':
        rows = Array.from({ length: Number(step.down) }, () =>
          rows.map(row => row.repeat(Number(step.across)))).flat();
        break;
      case 'gravity': {
        const cells = rows.map(row => row.split(''));
        const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][directions.indexOf(step.toward)];
        let moved;
        do {
          moved = false;
          for (let y = 0; y < cells.length; y++) {
            for (let x = 0; x < cells[y].length; x++) {
              if (cells[y][x] !== step.background && cells[y + dy]?.[x + dx] === step.background) {
                [cells[y][x], cells[y + dy][x + dx]] = [cells[y + dy][x + dx], cells[y][x]];
                moved = true;
              }
            }
          }
        } while (moved);
        rows = cells.map(row => row.join(''));
        break;
      }
      default:
        throw Error('unknown oracle operation');
    }
    if (rows.length > limits.max_height || rows[0].length > limits.max_width) return null;
  }
  return rows;
}

function simple(examples) {
  return ['none', ...orientations].some(kind => {
    // Enumerate every total function on the small generated palette, including
    // many-to-one maps. Unused digits can always be assigned arbitrarily.
    for (const zero of '012') for (const one of '012') for (const two of '012') {
      if (examples.every(({ input, output }) => equal(oracle(input, [
        ...(kind === 'none' ? [] : [{ op: 'orient', kind }]),
        { op: 'recolour', map: ['0' + zero, '1' + one, '2' + two] },
      ]), output))) return true;
    }
    return false;
  });
}

function oracleAccepts(riddle) {
  const { examples, test, rule } = riddle;
  if (new Set([...examples.map(p => p.input), test].map(g => JSON.stringify(g))).size < 4
      || new Set(examples.map(p => JSON.stringify(p.output))).size === 1
      || examples.some(p => !equal(oracle(p.input, rule), p.output))) return false;
  const answer = oracle(test, rule);
  if (!answer || equal(answer, test) || simple(examples)) return false;
  if (new Set(examples.flatMap(p => p.output).join('')).size === 1) return false;
  for (const [i, step] of rule.entries()) {
    if (step.op !== 'recolour') continue;
    for (const pair of step.map) {
      const alternative = rule.map((s, j) => i === j ? { ...s, map: s.map.filter(p => p !== pair) } : s);
      if (!equal(oracle(test, alternative), answer)
          && examples.every(p => equal(oracle(p.input, alternative), p.output))) return false;
    }
  }
  return rule.every((_, i) => {
    const shorter = rule.filter((_, j) => j !== i);
    return examples.some(p => !equal(oracle(p.input, shorter), p.output));
  });
}

function generated(random, trial) {
  const grid = () => Array.from({ length: 1 + random(3) }, () =>
    Array.from({ length: 3 }, () => random(3)).join(''));
  const randomStep = () => [
    () => ({ op: 'orient', kind: orientations[random(7)] }),
    () => ({ op: 'recolour', map: [`0${1 + random(2)}`, `1${2 * random(2)}`] }),
    () => ({ op: 'crop', colour: String(random(3)) }),
    () => ({ ...repeat, down: String(1 + random(2)) }),
    () => ({ op: 'gravity', toward: directions[random(4)], background: String(random(3)) }),
  ][random(5)]();
  const rule = trial % 4 === 0 ? [repeat] : Array.from({ length: 1 + random(4) }, randomStep);
  const inputs = Array.from({ length: 4 }, grid);
  const examples = inputs.slice(0, 3).map(input => ({ input, output: oracle(input, rule) ?? ['0'] }));
  if (trial % 9 === 0) examples[1].output = ['2'];
  return { id: 'q004', title: 'Generated case', examples, test: inputs[3], rule };
}

test('independent oracle checks decisions and answers on 720 deterministic generated riddles', () => {
  assert.equal(typeof checker.checkRiddle, 'function');
  let seed = 0x567a3319;
  const random = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 12) % max;
  let accepted = 0;
  // These cases are published studies; the checker's reference copy must match them.
  const designs = crossCheckDesigns();
  for (let trial = 0; trial < 720; trial++) {
    const riddle = generated(random, trial);
    assert.deepEqual(designs[trial], { trial, rule: riddle.rule, inputs: [...riddle.examples.map(e => e.input), riddle.test] });
    const expected = oracleAccepts(riddle);
    const actual = checker.checkRiddle(JSON.stringify(riddle), { spec, expectedId: 'q004' });
    assert.equal(actual.ok, expected, JSON.stringify({ trial, riddle, errors: actual.errors }));
    if (actual.ok) {
      accepted++;
      assert.deepEqual(actual.answer, oracle(riddle.test, riddle.rule));
    }
  }
  assert.ok(accepted > 100 && accepted < 620, String(accepted));
});

test('independent oracle checks each operation on rectangular grids and nonzero backgrounds', () => {
  assert.equal(typeof checker.runRule, 'function');
  for (const step of [
    ...orientations.map(kind => ({ op: 'orient', kind })),
    ...directions.map(toward => ({ op: 'gravity', toward, background: '2' })),
    { op: 'recolour', map: ['01', '12', '20', '32'] },
    crop, { op: 'repeat', across: '3', down: '2' },
  ]) {
    const grid = ['2102', '1023', '2201'];
    assert.deepEqual(checker.runRule(grid, [step], spec), oracle(grid, [step]), JSON.stringify(step));
  }
});

function fixture(rule = [repeat], inputs = [['01', '20'], ['110'], ['12', '10'], ['201']]) {
  return {
    id: 'q004', title: 'Double take', examples: inputs.slice(0, 3).map(input => ({
      input, output: oracle(input, rule) ?? ['0'],
    })), test: inputs[3], rule,
  };
}

test('adversarial riddle submissions get specific reasons', () => {
  assert.equal(typeof checker.checkRiddle, 'function');
  const cases = [
    ['not JSON', () => '{', /JSON/],
    ['trailing data', r => JSON.stringify(r) + '{}', /trailing/],
    ['root list', () => '[]', /file must be an object/],
    ['file too big', r => JSON.stringify(r).padEnd(4097), /4096 bytes/],
    ['BOM', r => '\ufeff' + JSON.stringify(r), /byte order mark/],
    ['NUL', r => JSON.stringify(r) + '\0', /NUL/],
    ['nesting', () => '['.repeat(40) + '0' + ']'.repeat(40), /nesting/],
    ['duplicate escaped key', r => '{"\\u0069d":"q004",' + JSON.stringify(r).slice(1), /duplicate key/],
    ['forbidden key', r => '{"__proto__":null,' + JSON.stringify(r).slice(1), /forbidden key/],
    ['extra field', r => ({ ...r, answer: ['0'] }), /file must have exactly/],
    ['forged spec', r => ({ ...r, spec }), /file must have exactly/],
    ['invalid id', r => ({ ...r, id: 'q034' }), /q001 to q033/],
    ['id mismatch', r => ({ ...r, id: 'q005' }), /file name/],
    ['blank title', r => ({ ...r, title: ' ' }), /title/],
    ['long title', r => ({ ...r, title: 'A'.repeat(61) }), /title/],
    ['title with markup', r => ({ ...r, title: '<b>Hello</b>' }), /title/],
    ['title with URL', r => ({ ...r, title: 'https://example.test' }), /title/],
    ['title with hidden character', r => ({ ...r, title: 'Look\u202e here' }), /title/],
    ['missing example', r => ({ ...r, examples: r.examples.slice(1) }), /exactly three/],
    ['wrong example keys', r => (r.examples[0].rule = [], r), /input, output/],
    ['empty grid', r => ({ ...r, test: [] }), /test input.*1 to 12 rows/],
    ['ragged grid', r => ({ ...r, test: ['01', '2'] }), /equal width/],
    ['numeric row', r => ({ ...r, test: [1] }), /digits/],
    ['row with a line feed', r => ({ ...r, test: ['01\n'] }), /digits/],
    ['out of palette', r => ({ ...r, test: ['0x'] }), /digits/],
    ['grid too tall', r => ({ ...r, test: Array(13).fill('0') }), /1 to 12 rows/],
    ['grid too wide', r => ({ ...r, test: ['0'.repeat(13)] }), /1 to 12 columns/],
    ['item width', r => (r.examples[0].input = ['0101'], r), /1 to 3 columns/, { ...spec, max_width: 3 }],
    ['duplicate demos', r => (r.examples[2] = r.examples[0], r), /different grids/],
    ['test repeats a demo', r => ({ ...r, test: r.examples[0].input }), /different grids/],
    ['constant examples', r => (r.examples.forEach(p => p.output = ['0']), r), /different example outputs/],
    ['empty rule', r => ({ ...r, rule: [] }), /1 to 12 steps/],
    ['too many steps', r => ({ ...r, rule: Array(13).fill(repeat) }), /1 to 12 steps/],
    ['item step limit', () => fixture([crop, repeat]), /1 to 1 steps/, { ...spec, max_steps: 1 }],
    ['unknown operation', r => ({ ...r, rule: [{ op: 'constructor' }] }), /unknown operation/],
    ['unexpected argument', r => ({ ...r, rule: [{ ...repeat, extra: '1' }] }), /exactly/],
    ['bad orientation', r => ({ ...r, rule: [{ op: 'orient', kind: 'diagonal' }] }), /orientation/],
    ['bad crop colour', r => ({ ...r, rule: [{ ...crop, colour: 1 }] }), /colour digit/],
    ['bad repeat factor', r => ({ ...r, rule: [{ ...repeat, across: '4' }] }), /repeat factors/],
    ['bad gravity direction', r => ({ ...r, rule: [{ op: 'gravity', toward: 'north', background: '0' }] }), /gravity direction/],
    ['bad gravity background', r => ({ ...r, rule: [{ op: 'gravity', toward: 'down', background: '00' }] }), /background.*digit/],
    ['empty recolour table', r => ({ ...r, rule: [{ op: 'recolour', map: [] }] }), /recolour map/],
    ['invalid recolour pair', r => ({ ...r, rule: [{ op: 'recolour', map: ['11\n'] }] }), /two digits/],
    ['repeated recolour source', r => ({ ...r, rule: [{ op: 'recolour', map: ['01', '02'] }] }), /source digit.*once/],
    ['identity map entry', r => ({ ...r, rule: [{ op: 'recolour', map: ['11'] }] }), /maps a digit to itself/],
    ['identity repeat', r => ({ ...r, rule: [{ ...repeat, across: '1' }] }), /repeat must enlarge/],
    ['intermediate too wide', r => (r.examples[0].input = ['0101'], r.rule = [{ ...repeat, across: '3' }, crop], r), /step 1.*item limit/, { ...spec, max_width: 6 }],
    ['missing crop marker in a demo', () => fixture([crop], [['00', '02'], ['110'], ['12', '10'], ['201']]), /example 1.*crop colour 1/],
    ['missing crop marker in test', () => ({ ...fixture([crop, repeat]), test: ['222'] }), /test input.*crop colour 1/],
    ['wrong output value', r => (r.examples[0].output[0] = '9999', r), /example 1.*row 1.*column 1/],
    ['wrong output dimensions', r => (r.examples[0].output = ['0'], r), /example 1.*output size/],
    ['test identity', () => fixture([{ op: 'gravity', toward: 'down', background: '0' }],
      [['10', '00'], ['20', '01'], ['101', '020'], ['00', '12']]), /test output must differ/],
    ['identity shortcut', () => fixture([{ op: 'orient', kind: 'lr' }],
      [['010'], ['202'], ['111'], ['12']]), /simple explanation/],
    ['turn shortcut', () => fixture([{ op: 'orient', kind: 'cw' }]), /simple explanation/],
    ['mirror shortcut', () => fixture([{ op: 'orient', kind: 'lr' }]), /simple explanation/],
    ['nonbijective recolour shortcut', () => fixture([{ op: 'recolour', map: ['01', '21'] }]), /simple explanation/],
    ['composed orient and recolour shortcut', () => fixture([{ op: 'orient', kind: 'cw' }, { op: 'recolour', map: ['02'] }]), /simple explanation/],
    ['step only matters on test', () => fixture([{ op: 'recolour', map: ['98'] }, repeat],
      [['01', '20'], ['110'], ['12', '10'], ['901']]), /step 1.*redundant/],
    ['too few operation families', r => r, /2 distinct operation/, { ...spec, min_kinds: 2 }],
    ['missing spec', r => r, /item spec/, null],
    ['inconsistent spec', r => r, /item spec/, { ...spec, max_steps: 1, min_kinds: 3 }],
  ];
  for (const [name, change, reason, itemSpec = spec] of cases) {
    const result = change(fixture());
    const verdict = checker.checkRiddle(typeof result === 'string' ? result : JSON.stringify(result),
      { spec: itemSpec, expectedId: 'q004' });
    assert.equal(verdict.ok, false, name);
    assert.match(verdict.errors[0], reason, name);
  }
  const spent = checker.checkRiddle(JSON.stringify(fixture()), { spec, expectedId: 'q004', maxWork: 1 });
  assert.equal(spent.ok, false);
  assert.match(spent.errors[0], /too large to verify/);
});

test('copy keys match all eight joint symmetries, global relabels and shuffled demos', () => {
  assert.equal(typeof checker.canonicalExamples, 'function');
  const source = fixture();
  const key = checker.canonicalExamples(source.examples);
  for (const kind of ['none', ...orientations]) {
    const transform = grid => oracle(grid, [
      ...(kind === 'none' ? [] : [{ op: 'orient', kind }]),
      { op: 'recolour', map: ['07', '18', '29'] },
    ]);
    const copy = [2, 0, 1].map(i => ({
      input: transform(source.examples[i].input), output: transform(source.examples[i].output),
    }));
    assert.equal(checker.canonicalExamples(copy), key, kind);
  }
  const variant = structuredClone(source);
  variant.test = ['22'];
  variant.title = 'A different title';
  const original = { name: 'q001.json', key };
  const verdict = checker.checkRiddle(JSON.stringify(variant), { spec, expectedId: 'q004', existing: [original] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.errors[0], /riddles\/q001\.json/);
  variant.examples[1].input = ['211'];
  variant.examples[1].output = oracle(['211'], variant.rule);
  assert.notEqual(checker.canonicalExamples(variant.examples), key);
  assert.equal(checker.checkRiddle(JSON.stringify(variant), { spec, expectedId: 'q004', existing: [original] }).ok, true);
});

test('copy comparison requires one colour relabel and one orientation across all pairs', () => {
  const original = fixture();
  const key = checker.canonicalExamples(original.examples);
  const different = structuredClone(original);
  const recolour = grid => oracle(grid, [{ op: 'recolour', map: ['19', '28'] }]);
  different.examples[0] = {
    input: recolour(different.examples[0].input),
    output: recolour(different.examples[0].output),
  };
  assert.notEqual(checker.canonicalExamples(different.examples), key);
  different.examples[0] = {
    input: flip(original.examples[0].input),
    output: flip(original.examples[0].output),
  };
  assert.notEqual(checker.canonicalExamples(different.examples), key);
});

test('arbitrary colour names and an altered rule cannot disguise a recycled teaching set', () => {
  const source = fixture([repeat, { op: 'recolour', map: ['12'] }]);
  const key = checker.canonicalExamples(source.examples);
  assert.equal(checker.checkRiddle(JSON.stringify(source), { spec, expectedId: 'q004' }).ok, true);
  const variant = {
    ...source, title: 'Rewritten example', test: ['122'],
    rule: [repeat, { op: 'recolour', map: ['12', '98'] }],
  };
  assert.equal(checker.checkRiddle(JSON.stringify(variant), { spec, expectedId: 'q004' }).ok, true);
  const verdict = checker.checkRiddle(JSON.stringify(variant), {
    spec, expectedId: 'q004', existing: [{ name: 'q001.json', key }],
  });
  assert.match(verdict.errors[0], /copies the examples/);
});
