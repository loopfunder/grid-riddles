#!/usr/bin/env node
// Reads only bounded JSON data. CI supplies the fixed paths in the base checkout.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { boundaries, gridDistance, profile, teachingDistance } from './lib/teaching-distance.mjs';
import { parseArgs } from 'node:util';
import { decodeUtf8, FileLimitError, readBoundedFile, finish, safeText, summary } from './lib/common.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';

export const LIMITS = Object.freeze({ bytes: 4096, depth: 5, grid: 12, steps: 12, slots: 33, work: 4_000_000 });
// The published-reference comparison has its own budget, so a large honest riddle
// keeps the whole verification budget; exhausting either one rejects.
export const REFERENCE_BUDGET = Object.freeze({ entries: 8192, work: 400_000_000 });
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OPERATIONS = {
  orient: ['kind'], recolour: ['map'], crop: ['colour'],
  repeat: ['across', 'down'], gravity: ['toward', 'background'],
};
const ORIENTATIONS = ['none', 'cw', 'half', 'ccw', 'lr', 'tb', 'diag', 'anti'];
const PERMUTATIONS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const FILE_KEYS = ['id', 'title', 'examples', 'test', 'rule'];
const SPEC_KEYS = ['max_width', 'max_height', 'max_steps', 'min_kinds'];
const STAGE = 'riddle';

class Rejection extends Error {}
class RuleFault extends Rejection {}
const reject = reason => { throw new Rejection(reason); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const digit = value => typeof value === 'string' && value.length === 1 && !/[^0-9]/.test(value);
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
export const slotId = n => 'q' + String(n).padStart(3, '0');
export const isId = id => typeof id === 'string' && id.length === 4 && /^q(?:00[1-9]|0[12][0-9]|03[0-3])$/.test(id);
const area = grid => grid.length * grid[0].length;
const gridKey = grid => grid.join('/'); // '/' cannot occur in a cell; row length and count are retained.

function workBudget(max = LIMITS.work) {
  let left = max;
  return units => {
    left -= units;
    if (left < 0) reject('too large to verify within the work budget; simplify the grids or rule');
  };
}

function validateSpec(spec) {
  const limits = { min_side: 12, min_area: 144, min_edges: 792, min_demos: 3, min_distance: 100, min_variation: 100 };
  if (spec?.quality !== undefined && (!exact(spec.quality, Object.keys(limits))
      || Object.entries(limits).some(([key, cap]) => !integer(spec.quality[key], 1, cap)))) {
    reject('missing or invalid base quality limits');
  }
  if (!exact(spec, spec?.quality === undefined ? SPEC_KEYS : [...SPEC_KEYS, 'quality']) || !integer(spec.max_width, 1, LIMITS.grid)
      || !integer(spec.max_height, 1, LIMITS.grid) || !integer(spec.max_steps, 1, LIMITS.steps)
      || !integer(spec.min_kinds, 1, Math.min(Object.keys(OPERATIONS).length, spec.max_steps))) {
    reject('missing or invalid base item spec; ask the desk to fix the item limits');
  }
}

function validateGrid(grid, label, spec) {
  if (!Array.isArray(grid) || !integer(grid.length, 1, spec.max_height)) {
    reject(`${label} must have 1 to ${spec.max_height} rows`);
  }
  for (const row of grid) {
    if (typeof row !== 'string' || /[^0-9]/.test(row)) reject(`${label} rows must be strings of digits 0 to 9`);
    if (!integer(row.length, 1, spec.max_width)) reject(`${label} must have 1 to ${spec.max_width} columns`);
    if (row.length !== grid[0].length) reject(`${label} rows must be of equal width`);
  }
}

function validateStep(step, index) {
  const label = `rule step ${index + 1}`;
  if (!object(step) || typeof step.op !== 'string' || !Object.hasOwn(OPERATIONS, step.op)) {
    reject(`${label} has an unknown operation; use orient, recolour, crop, repeat or gravity`);
  }
  const keys = ['op', ...OPERATIONS[step.op]];
  if (!exact(step, keys)) reject(`${label} must have exactly these fields: ${keys.join(', ')}`);
  switch (step.op) {
    case 'orient':
      if (!ORIENTATIONS.slice(1).includes(step.kind)) reject(`${label} has an unknown orientation`);
      break;
    case 'crop':
      if (!digit(step.colour)) reject(`${label} needs a colour digit as a string`);
      break;
    case 'repeat':
      if (!['1', '2', '3'].includes(step.across) || !['1', '2', '3'].includes(step.down)) {
        reject(`${label} repeat factors must be strings "1", "2" or "3"`);
      }
      if (step.across === '1' && step.down === '1') reject(`${label} repeat must enlarge at least one dimension`);
      break;
    case 'gravity':
      if (!['up', 'right', 'down', 'left'].includes(step.toward)) reject(`${label} has an unknown gravity direction`);
      if (!digit(step.background)) reject(`${label} background must be a colour digit as a string`);
      break;
    case 'recolour': {
      if (!Array.isArray(step.map) || !integer(step.map.length, 1, 10)) reject(`${label} needs a recolour map of 1 to 10 pairs`);
      const sources = new Set();
      for (const pair of step.map) {
        if (typeof pair !== 'string' || pair.length !== 2 || /[^0-9]/.test(pair)) {
          reject(`${label} recolour entries must be strings of two digits`);
        }
        if (pair[0] === pair[1]) reject(`${label} maps a digit to itself; remove that entry`);
        if (sources.has(pair[0])) reject(`${label} may use each source digit only once`);
        sources.add(pair[0]);
      }
      break;
    }
  }
}

function parseRiddle(text, expectedId, spec) {
  if (typeof text !== 'string') reject('file must be UTF-8 text');
  if (text.length > LIMITS.bytes) reject(`file is too large (max ${LIMITS.bytes} bytes)`);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > LIMITS.bytes) reject(`file is too large (${bytes} bytes, max ${LIMITS.bytes} bytes)`);
  if (text.startsWith('\ufeff')) reject('file starts with a byte order mark');
  if (text.includes('\0')) reject('file contains a NUL character');
  let riddle;
  try {
    riddle = parseStrictJson(text, { maxDepth: LIMITS.depth, maxLength: LIMITS.bytes });
  } catch (e) {
    const detail = e.message.startsWith('duplicate key') ? 'duplicate key' : e.message;
    reject(`invalid JSON: ${detail}`);
  }
  if (!object(riddle)) reject('file must be an object');
  if (!exact(riddle, FILE_KEYS)) reject(`file must have exactly these fields: ${FILE_KEYS.join(', ')}`);
  if (!isId(riddle.id)) reject('id must be from q001 to q033');
  if (expectedId !== undefined && riddle.id !== expectedId) reject(`id must match the file name (${expectedId})`);
  const { title, examples, test, rule } = riddle;
  if (typeof title !== 'string' || !integer(title.length, 1, 60) || title !== title.trim()
      || !/^[a-z0-9]/i.test(title) || /[^a-z0-9 ',\-]/i.test(title)) {
    reject('title must be 1 to 60 characters, start with a letter or digit, and use only ASCII letters, digits, spaces, apostrophes, commas or hyphens');
  }
  if (!Array.isArray(examples) || examples.length !== 3) reject('exactly three example pairs are required');
  examples.forEach((pair, i) => {
    if (!exact(pair, ['input', 'output'])) reject(`example ${i + 1} must have exactly these fields: input, output`);
    validateGrid(pair.input, `example ${i + 1} input`, spec);
    validateGrid(pair.output, `example ${i + 1} output`, spec);
  });
  validateGrid(test, 'test input', spec);
  if (!Array.isArray(rule) || !integer(rule.length, 1, spec.max_steps)) {
    reject(`rule must have 1 to ${spec.max_steps} steps`);
  }
  rule.forEach(validateStep);
  return riddle;
}

function gridFrom(width, height, cell) {
  return Array.from({ length: height }, (_, y) => {
    let row = '';
    for (let x = 0; x < width; x++) row += cell(x, y);
    return row;
  });
}

function orient(grid, kind) {
  const w = grid[0].length;
  const h = grid.length;
  switch (kind) {
    case 'cw': return gridFrom(h, w, (x, y) => grid[h - 1 - x][y]);
    case 'half': return gridFrom(w, h, (x, y) => grid[h - 1 - y][w - 1 - x]);
    case 'ccw': return gridFrom(h, w, (x, y) => grid[x][w - 1 - y]);
    case 'lr': return gridFrom(w, h, (x, y) => grid[y][w - 1 - x]);
    case 'tb': return gridFrom(w, h, (x, y) => grid[h - 1 - y][x]);
    case 'diag': return gridFrom(h, w, (x, y) => grid[x][y]);
    case 'anti': return gridFrom(h, w, (x, y) => grid[h - 1 - x][w - 1 - y]);
    default: return grid; // identity, used internally by the shortcut and copy comparisons
  }
}

function cropped(grid, colour, label) {
  let top = grid.length;
  let bottom = -1;
  let left = grid[0].length;
  let right = -1;
  grid.forEach((row, y) => {
    const first = row.indexOf(colour);
    if (first < 0) return;
    top = Math.min(top, y);
    bottom = y;
    left = Math.min(left, first);
    right = Math.max(right, row.lastIndexOf(colour));
  });
  if (bottom < 0) throw new RuleFault(`${label} cannot crop: crop colour ${colour} is absent`);
  return grid.slice(top, bottom + 1).map(row => row.slice(left, right + 1));
}

function gravity(grid, { toward, background }) {
  const vertical = toward === 'up' || toward === 'down';
  const towardStart = toward === 'up' || toward === 'left';
  const cells = vertical ? orient(grid, 'diag') : grid;
  const packed = cells.map(line => {
    const foreground = [...line].filter(c => c !== background).join('');
    return towardStart ? foreground.padEnd(line.length, background) : foreground.padStart(line.length, background);
  });
  return vertical ? orient(packed, 'diag') : packed;
}

function fits(width, height, spec, label) {
  if (width > spec.max_width || height > spec.max_height) {
    throw new RuleFault(`${label} makes a ${width} x ${height} grid; the item limit is ${spec.max_width} x ${spec.max_height}`);
  }
}

// Called only after the grids and operations have passed schema validation. All
// allocations are at most the item dimensions; repeat and quarter turns check first.
export function runRule(input, rule, spec, charge = workBudget(), label = 'input', omit = -1) {
  let grid = input;
  for (let i = 0; i < rule.length; i++) {
    if (i === omit) continue;
    const step = rule[i];
    const context = `${label}, step ${i + 1}`;
    const w = grid[0].length;
    const h = grid.length;
    charge(4 * w * h + 1); // includes scans, copies, and linear operations on the rows
    switch (step.op) {
      case 'orient':
        if (['cw', 'ccw', 'diag', 'anti'].includes(step.kind)) fits(h, w, spec, context);
        grid = orient(grid, step.kind);
        break;
      case 'recolour': {
        const table = Object.fromEntries(step.map.map(pair => [pair[0], pair[1]]));
        grid = grid.map(row => [...row].map(c => table[c] ?? c).join(''));
        break;
      }
      case 'crop':
        grid = cropped(grid, step.colour, context);
        break;
      case 'repeat': {
        const width = w * Number(step.across);
        const height = h * Number(step.down);
        fits(width, height, spec, context);
        charge(2 * width * height);
        const strip = grid.map(row => row.repeat(Number(step.across)));
        grid = Array.from({ length: height }, (_, y) => strip[y % h]);
        break;
      }
      case 'gravity':
        grid = gravity(grid, step);
        break;
      default:
        throw new Error('invalid operation passed to interpreter');
    }
  }
  return grid;
}

function shortcut(examples, charge) {
  return ORIENTATIONS.some(kind => {
    const table = new Map();
    return examples.every(({ input, output }) => {
      charge(3 * area(input) + 1);
      const oriented = orient(input, kind);
      if (oriented.length !== output.length || oriented[0].length !== output[0].length) return false;
      return oriented.every((row, y) => {
        for (let x = 0; x < row.length; x++) {
          const from = row[x];
          const to = output[y][x];
          if (table.has(from) && table.get(from) !== to) return false;
          table.set(from, to);
        }
        return true;
      });
    });
  });
}

export function canonicalExamples(examples, charge = workBudget()) {
  let best;
  const cost = examples.reduce((n, pair) => n + area(pair.input) + area(pair.output), 0);
  for (const kind of ORIENTATIONS) {
    charge(2 * cost + 1);
    const views = examples.map(({ input, output }) => [orient(input, kind), orient(output, kind)]);
    for (const order of PERMUTATIONS) {
      charge(3 * cost + 1);
      const codes = new Map();
      const canonicalGrid = grid => grid.map(row => [...row].map(c => {
        if (!codes.has(c)) codes.set(c, codes.size);
        return codes.get(c);
      }).join('')).join('/');
      const key = order.map(i => views[i].map(canonicalGrid).join('>')).join('|');
      if (best === undefined || key < best) best = key;
    }
  }
  return best;
}

// A failed crop or size limit rules out this alternative. Budget exhaustion
// must still propagate to the submission verdict.
function matches(input, rule, output, spec, charge) {
  try {
    const grid = runRule(input, rule, spec, charge);
    charge(area(grid) + area(output));
    return gridKey(grid) === gridKey(output);
  } catch (e) {
    if (e instanceof RuleFault) return false;
    throw e;
  }
}

function* singleSteps() {
  for (const colour of '0123456789') {
    yield { op: 'crop', colour };
    for (const toward of ['up', 'right', 'down', 'left']) yield { op: 'gravity', background: colour, toward };
  }
  for (const across of '123') for (const down of '123') {
    if (across !== '1' || down !== '1') yield { op: 'repeat', across, down };
  }
}

function verifyTier(rule, kinds, minKinds, teaches) {
  if (kinds.length < minKinds) {
    reject(`this item needs at least ${minKinds} distinct operation kinds that matter on the examples`);
  }
  if (minKinds === 1) return;
  // Orientations and arbitrary global recolours are already covered by shortcut().
  for (const step of singleSteps()) {
    if (teaches([step])) reject(`a single ${step.op} explains all the examples; demonstrate the item's other kinds`);
  }
  // Five kinds give at most 30 nonempty proper subsets. Keep their original order.
  for (let mask = 1; mask < (1 << kinds.length) - 1; mask++) {
    const kept = kinds.filter((_, i) => mask & (1 << i));
    if (kept.length >= minKinds) continue;
    const projection = rule.filter(step => kept.includes(step.op));
    if (projection.length > 1 && teaches(projection)) {
      reject(`the examples fit fewer operation kinds (${kept.join(', ')}); demonstrate the item's other kinds`);
    }
  }
}

function verify(riddle, spec, charge) {
  const { examples, test, rule } = riddle;
  charge(area(test) + examples.reduce((n, pair) => n + area(pair.input) + area(pair.output), 0));
  if (new Set([...examples.map(p => gridKey(p.input)), gridKey(test)]).size !== 4) {
    reject('use four different grids as the three example inputs and the test input');
  }
  if (new Set(examples.map(p => gridKey(p.output))).size < 2) reject('show at least two different example outputs');
  examples.forEach(({ input, output }, i) => {
    const label = `example ${i + 1}`;
    const actual = runRule(input, rule, spec, charge, label);
    if (actual.length !== output.length || actual[0].length !== output[0].length) {
      reject(`${label} output size is ${output[0].length} x ${output.length}, but the rule makes ${actual[0].length} x ${actual.length}`);
    }
    charge(area(actual));
    for (let y = 0; y < actual.length; y++) {
      for (let x = 0; x < actual[0].length; x++) {
        if (actual[y][x] !== output[y][x]) {
          reject(`${label} output at row ${y + 1}, column ${x + 1} has ${output[y][x]}, but the rule makes ${actual[y][x]}`);
        }
      }
    }
  });
  const answer = runRule(test, rule, spec, charge, 'test input');
  charge(area(test) + area(answer));
  if (gridKey(test) === gridKey(answer)) reject('test output must differ from the test input');
  if (shortcut(examples, charge)) {
    reject('simple explanation fits every example: identity or one turn or mirror, optionally with one global recolour');
  }
  const fill = examples[0].output[0][0];
  if (examples.every(({ output }) => {
    charge(area(output));
    return output.every(row => row === fill.repeat(row.length));
  })) reject('all examples can be solved by filling the visible answer grid with the same colour');
  const teaches = steps => examples.every(({ input, output }) => matches(input, steps, output, spec, charge));
  for (const [i, step] of rule.entries()) {
    if (teaches(rule.filter((_, j) => j !== i))) {
      reject(`rule step ${i + 1} is redundant on the examples; remove it or show where it matters`);
    }
    // Omitting the only mapping is equivalent to dropping the whole step.
    if (step.op !== 'recolour' || step.map.length === 1) continue;
    const before = runRule(test, rule.slice(0, i), spec, charge);
    for (const entry of step.map) {
      charge(area(before));
      if (!before.some(row => row.includes(entry[0]))) continue;
      const alternative = rule.slice();
      alternative[i] = { op: 'recolour', map: step.map.filter(pair => pair !== entry) };
      if (teaches(alternative) && !matches(test, alternative, answer, spec, charge)) {
        reject(`rule step ${i + 1} recolour entry ${entry} decides the answer; demonstrate it in a worked example`);
      }
    }
  }
  verifyTier(rule, [...new Set(rule.map(step => step.op))], spec.min_kinds, teaches);
  return answer;
}

function rejectCopy(key, existing, charge) {
  const same = existing.find(entry => {
    charge(1 + entry.key.length + key.length);
    return entry.key === key;
  });
  if (same) reject(`this riddle copies the examples in riddles/${same.name}; create different examples`);
}

// Published references (removed pieces, studies and generated witnesses) use the
// same exact-copy key and the same teaching distance as accepted peers, against
// the target slot's own minimum. Their labels name the provenance.
// Equal copy keys need equal grid sizes up to one joint transpose, so the key of
// a reference is computed (once, under its own budget) only when sizes agree.
function lessonShape(examples) {
  const dims = examples.map(({ input, output }) => [input.length, input[0].length, output.length, output[0].length]);
  const plain = dims.map(d => d.join('x')).sort().join(',');
  const turned = dims.map(([a, b, c, d]) => [b, a, d, c].join('x')).sort().join(',');
  return plain < turned ? plain : turned;
}

function rejectReferenceCopy(riddle, key, references, charge) {
  const shape = lessonShape(riddle.examples);
  const same = references.find(entry => {
    charge(1 + shape.length);
    if (entry.shape !== shape) return false;
    entry.key ??= canonicalExamples(entry.examples, workBudget());
    charge(1 + entry.key.length + key.length);
    return entry.key === key;
  });
  if (same) reject(`this riddle copies the examples of ${same.label}; create different examples`);
}

function compareReferences(riddle, references, quality, charge) {
  if (!quality || !references.length) return;
  const views = ORIENTATIONS.map(kind => profile(riddle.examples, grid => orient(grid, kind)));
  const cells = riddle.examples.reduce((n, pair) => n + area(pair.input) + area(pair.output), 0);
  for (const entry of references) {
    charge(1 + 24 * (entry.cells + cells));
    const distance = teachingDistance(views, entry.profile, PERMUTATIONS);
    if (distance + 1e-9 < quality.min_distance) {
      reject(`teaching grids are ${distance.toFixed(2)}% distant from ${entry.label}; this slot needs at least ${quality.min_distance}%. Change the clue layouts`);
    }
  }
}

const REFERENCE_SPEC = Object.freeze({ max_width: LIMITS.grid, max_height: LIMITS.grid, max_steps: LIMITS.steps });
export const REFERENCE_LESSONS = 512;

// The project's own grid rules decide what counts as a lesson: an object whose
// "examples" are exactly three valid input/output pairs. A study may be one
// riddle, or a table holding many; anything else yields no lesson.
export function referenceLessons(text) {
  if (typeof text !== 'string') return [];
  let value;
  try {
    value = parseStrictJson(text, { maxDepth: LIMITS.depth + 3, maxLength: 1 << 20 });
  } catch {
    return [];
  }
  const lessons = [];
  const visit = (node, depth) => {
    if (lessons.length >= REFERENCE_LESSONS) return;
    if (object(node) && Array.isArray(node.examples) && node.examples.length === 3) {
      try {
        node.examples.forEach((pair, i) => {
          if (!exact(pair, ['input', 'output'])) reject(`example ${i + 1} is not a pair`);
          validateGrid(pair.input, `example ${i + 1} input`, REFERENCE_SPEC);
          validateGrid(pair.output, `example ${i + 1} output`, REFERENCE_SPEC);
        });
        lessons.push(node.examples.map(({ input, output }) => ({ input, output })));
        return;
      } catch (e) {
        if (!(e instanceof Rejection)) throw e;
      }
    }
    if (depth >= 3) return;
    if (Array.isArray(node)) node.forEach(value => visit(value, depth + 1));
    else if (object(node)) Object.values(node).forEach(value => visit(value, depth + 1));
  };
  visit(value, 0);
  return lessons;
}

// A reference lesson as the comparisons use it. Its copy key is computed lazily.
export function prepareReference(examples, label) {
  const cells = examples.reduce((n, pair) => n + area(pair.input) + area(pair.output), 0);
  return { label, examples, shape: lessonShape(examples), profile: profile(examples), cells };
}

function minimum(value, limit, label) {
  if (value < limit) reject(`${label}: ${value}, this slot needs at least ${limit} (add ${limit - value})`);
}

function verifyQuality(riddle, spec, charge) {
  const { quality } = spec;
  if (!quality) return;
  const { examples, rule } = riddle;
  const inputs = [...examples.map(pair => pair.input), riddle.test];
  for (const [i, grid] of inputs.entries()) {
    minimum(Math.min(grid.length, grid[0].length), quality.min_side, `input ${i + 1} shortest side`);
    minimum(area(grid), quality.min_area, `input ${i + 1} cells`);
  }
  const layouts = inputs.map(boundaries);
  for (let i = 1; i < inputs.length; i++) {
    const views = ORIENTATIONS.map(kind => boundaries(orient(inputs[i], kind)));
    for (let j = 0; j < i; j++) {
      const distance = 100 * Math.min(...views.map(view => gridDistance(view, layouts[j])));
      if (distance + 1e-9 < quality.min_variation) {
        reject(`layout distance for inputs ${j+1} and ${i+1}: ${distance.toFixed(2)}%, this slot needs at least ${quality.min_variation}%`);
      }
    }
  }
  let edges = 0;
  for (const {input} of examples) {
    charge(2 * area(input));
    input.forEach((row, y) => [...row].forEach((c, x) => {
      if (x && row[x - 1] !== c) edges++;
      if (y && input[y - 1][x] !== c) edges++;
    }));
  }
  minimum(edges, quality.min_edges, 'worked input colour boundaries');
  rule.forEach((step, i) => {
    const without = rule.filter((_, j) => i !== j);
    const demos = examples.filter(({ input, output }) => !matches(input, without, output, spec, charge)).length;
    minimum(demos, quality.min_demos, `worked pairs demonstrating step ${i + 1} (${step.op})`);
  });
}

function compareLessons(riddle, existing, quality) {
  if (!quality || !existing.length) return;
  const views = ORIENTATIONS.map(kind => profile(riddle.examples, grid => orient(grid, kind)));
  for (const entry of existing) {
    const distance = teachingDistance(views, entry.profile, PERMUTATIONS);
    const required = Math.max(quality.min_distance, entry.minDistance ?? 0);
    if (distance + 1e-9 < required) {
      reject(`teaching grids are ${distance.toFixed(2)}% distant from riddles/${entry.name}; this slot needs at least ${required}%. Change the clue layouts`);
    }
  }
}

function judgement(text, { expectedId, spec, existing = [], references = [], charge }) {
  validateSpec(spec);
  const riddle = parseRiddle(text, expectedId, spec);
  const answer = verify(riddle, spec, charge);
  const key = canonicalExamples(riddle.examples, charge);
  rejectCopy(key, existing, charge);
  verifyQuality(riddle, spec, charge);
  compareLessons(riddle, existing, spec.quality);
  // After every native check, so each existing rejection keeps its reason.
  if (references.length) {
    if (references.length > REFERENCE_BUDGET.entries) reject('too many published references to verify');
    const referenceCharge = workBudget(REFERENCE_BUDGET.work);
    rejectReferenceCopy(riddle, key, references, referenceCharge);
    compareReferences(riddle, references, spec.quality, referenceCharge);
  }
  const grids = [...riddle.examples.flatMap(pair => [pair.input, pair.output]), riddle.test, answer];
  const colours = new Set();
  for (const grid of grids) {
    charge(area(grid));
    for (const row of grid) for (const c of row) colours.add(c);
  }
  return {
    ok: true, errors: [], riddle, answer, key, profile: profile(riddle.examples),
    stats: {
      width: Math.max(...grids.map(grid => grid[0].length)),
      height: Math.max(...grids.map(grid => grid.length)),
      steps: riddle.rule.length, colours: colours.size,
    },
  };
}

function verdict(run) {
  try {
    return run();
  } catch (e) {
    if (!(e instanceof Rejection)) throw e;
    return { ok: false, errors: [e.message] };
  }
}

export function checkRiddle(text, { maxWork, ...options } = {}) {
  return verdict(() => judgement(text, { ...options, charge: workBudget(maxWork) }));
}

export function loadSpec(dir, id) {
  if (!isId(id)) reject('item id must be from q001 to q033');
  let item;
  try {
    item = JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8'));
  } catch {
    reject(`cannot read base work item ${id}; check the item id or ask the desk to restore it`);
  }
  if (item?.item_id !== id || item.slot_path !== `riddles/${id}.json`) reject(`base work item ${id} does not match its slot`);
  if (!item.spec?.quality) reject('missing base quality limits');
  validateSpec(item.spec);
  return item.spec;
}

export function readSubmission(file) {
  let bytes;
  try {
    bytes = readBoundedFile(file, LIMITS.bytes);
  } catch (e) {
    if (e instanceof FileLimitError) reject(e.message);
    throw e;
  }
  if (bytes.length === 0) reject('file is empty');
  const decoded = decodeUtf8(bytes);
  if (decoded.reason) reject(decoded.reason);
  return decoded.text;
}

export function existingKeys(dir, { skipName, charge = workBudget(), specsDir }) {
  try {
    if (!statSync(dir).isDirectory()) reject('base riddle folder is not a directory');
  } catch {
    reject('cannot read the base riddle folder; check --existing');
  }
  const existing = [];
  // The current project has exactly 33 possible slot names. The generated index,
  // foreign extensions and all other names are irrelevant to copy checks.
  for (let n = 1; n <= LIMITS.slots; n++) {
    const id = slotId(n);
    const name = id + '.json';
    if (name === skipName) continue;
    let text;
    try {
      text = readSubmission(join(dir, name));
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      reject(`cannot read base riddle ${name}; ask the desk to fix it`);
    }
    charge(LIMITS.bytes);
    let riddle;
    try {
      riddle = parseRiddle(text, id, { max_width: LIMITS.grid, max_height: LIMITS.grid, max_steps: LIMITS.steps });
    } catch (e) {
      if (!(e instanceof Rejection)) throw e;
      reject(`invalid base riddle ${name}; ask the desk to fix it`);
    }
    existing.push({ name, minDistance: loadSpec(specsDir, id).quality.min_distance, profile: profile(riddle.examples), key: canonicalExamples(riddle.examples, charge) });
  }
  return existing;
}

// `references` is an optional loader returning { history, accepted, entries }.
// It is called once per check; a loader failure is a rejection (fails closed).
export function checkAgainstBase(text, { specsDir, expectedId, existingDir, skipName, catalogue = false, references }) {
  let note;
  const result = verdict(() => {
    let spec = loadSpec(specsDir, expectedId);
    if (catalogue) {
      const legacy = JSON.parse(readFileSync(join(specsDir, '..', 'legacy.json'), 'utf8'));
      if (legacy[expectedId] === createHash('sha256').update(text).digest('hex')) {
        const {quality, ...original} = spec;
        spec = original;
      }
    }
    const charge = workBudget();
    const existing = existingDir ? existingKeys(existingDir, { skipName, charge, specsDir }) : [];
    let entries = [];
    if (references) {
      let corpus;
      try {
        corpus = references();
      } catch (e) {
        reject(`cannot read the published references: ${e.message}`);
      }
      if (!corpus.history) note = 'removed-piece check skipped: no full Git history here (current generator outputs and recorded studies were still compared)';
      // Bytes accepted at HEAD are a readback of accepted work: never compare a piece with itself.
      if (!corpus.accepted.has(createHash('sha256').update(text).digest('hex'))) entries = corpus.entries;
    }
    return judgement(text, { expectedId, spec, charge, existing, references: entries });
  });
  if (note) result.note = note;
  return result;
}

export function resultVerdict(itemId, result) {
  const { stats } = result;
  return {
    stage: STAGE, accepted: result.ok, item_id: itemId, reason: result.errors[0], stats,
    summary: stats && `${itemId} (up to ${stats.width} x ${stats.height}, ${stats.steps} rule ${stats.steps === 1 ? 'step' : 'steps'}, ${stats.colours} colours)`,
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['gate', 'out', 'id', 'existing', 'specs'].map(key => [key, { type: 'string' }])),
  });
  const out = values.out ? resolve(values.out) : null;
  let itemId;
  try {
    let file = positionals[0];
    if (values.gate) {
      const gate = JSON.parse(readFileSync(values.gate, 'utf8'));
      itemId = gate.item_id;
      if (!['add', 'remove'].includes(gate.kind)) reject('gate.json has an unknown kind');
      if (!isId(itemId) || gate.path !== `riddles/${itemId}.json`) reject('gate.json has an invalid riddle path or item id');
      if (gate.kind === 'remove') {
        process.exitCode = finish(out, {
          stage: STAGE, accepted: true, kind: 'remove', item_id: itemId,
          summary: `removal of ${gate.path} by the desk`,
        });
        return;
      }
      if (!values.existing || !values.specs || gate.file !== 'submission.json') {
        reject('the gated check needs the fixed extracted file and the base --existing and --specs folders');
      }
      file = join(dirname(values.gate), gate.file);
    } else {
      if (positionals.length !== 1) {
        console.log('usage: node tools/desk-check/riddle.mjs <riddle.json> [--id q004] [--existing riddles] [--specs desk/items]');
        process.exitCode = 2;
        return;
      }
      itemId = values.id ?? basename(file, '.json');
    }
    const specsDir = values.specs ? resolve(values.specs) : join(ROOT, 'desk', 'items');
    const existingDir = values.existing ? resolve(values.existing) : join(ROOT, 'riddles');
    const text = readSubmission(file);
    // Local checks can recheck a file already in the book. A gate add never skips
    // any base file, and a witness outside the base directory never skips by name.
    const skipName = !values.gate && realpathSync(file) === join(realpathSync(existingDir), itemId + '.json')
      ? itemId + '.json' : undefined;
    // The trusted gate needs full history; a local recheck may lack it and says so.
    // A local run against another book (--existing or --specs) is a test harness
    // and compares with that book only.
    const { publishedReferences } = await import('./riddle-references.mjs');
    const references = values.gate || (!values.existing && !values.specs)
      ? () => publishedReferences({ root: ROOT, requireHistory: Boolean(values.gate) }) : undefined;
    const result = checkAgainstBase(text, { specsDir, expectedId: itemId, existingDir, skipName, references });
    if (result.note) console.log(result.note);
    const entry = resultVerdict(itemId, result);
    summary(`### desk-check: riddle ${isId(itemId) ? itemId : ''} ${result.ok ? 'accepted' : 'rejected'}\n\n${entry.summary ?? 'See the check output for the rejection reason.'}`);
    process.exitCode = finish(out, entry);
  } catch (e) {
    const reason = e instanceof Rejection ? e.message : 'could not read the submission, gate or base folders; check the paths and file type';
    process.exitCode = finish(out, { stage: STAGE, accepted: false, item_id: itemId, reason: safeText(reason) });
  }
}

// Not awaited: main() imports riddle-references.mjs, which imports this module.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
