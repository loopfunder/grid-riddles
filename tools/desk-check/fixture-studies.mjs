// The deterministic riddle generators published inside this project's test files,
// as data the checker can compare with. Some of their cases pass real open slots,
// so they are published studies like any fixture. The tests import these designs
// and assert that their own generators still produce exactly them, so the two
// cannot drift apart. Outputs come from the project's interpreter: a case whose
// outputs differ from it would fail admission anyway.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runRule } from './riddle.mjs';

const ORIENTATIONS = ['cw', 'half', 'ccw', 'lr', 'tb', 'diag', 'anti'];
const DIRECTIONS = ['up', 'right', 'down', 'left'];
const REPEAT = { op: 'repeat', across: '2', down: '1' };
const WIDE = { max_width: 12, max_height: 12, max_steps: 12 };
export const TIERS = [1, 2, 3].map(n => ({ min_kinds: n, max_width: 3 + 3 * n, max_height: 3 + 3 * n, max_steps: 4 * n }));

// test/cross-check.test.mjs: 720 deterministic generated riddles.
export function crossCheckDesigns() {
  let seed = 0x567a3319;
  const random = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 12) % max;
  const designs = [];
  for (let trial = 0; trial < 720; trial++) {
    const grid = () => Array.from({ length: 1 + random(3) }, () => Array.from({ length: 3 }, () => random(3)).join(''));
    const randomStep = () => [
      () => ({ op: 'orient', kind: ORIENTATIONS[random(7)] }),
      () => ({ op: 'recolour', map: [`0${1 + random(2)}`, `1${2 * random(2)}`] }),
      () => ({ op: 'crop', colour: String(random(3)) }),
      () => ({ ...REPEAT, down: String(1 + random(2)) }),
      () => ({ op: 'gravity', toward: DIRECTIONS[random(4)], background: String(random(3)) }),
    ][random(5)]();
    const rule = trial % 4 === 0 ? [REPEAT] : Array.from({ length: 1 + random(4) }, randomStep);
    designs.push({ trial, rule, inputs: Array.from({ length: 4 }, grid) });
  }
  return designs;
}

// test/adversary.test.mjs: 1200 deterministic generated riddles.
export function adversaryDesigns() {
  const double = { op: 'repeat', across: '2', down: '1' };
  const crop = { op: 'crop', colour: '1' };
  const gravity = { op: 'gravity', toward: 'down', background: '0' };
  const dye = { op: 'recolour', map: ['12', '23'] };
  let state = 915824;
  const pick = n => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * n);
  };
  const designs = [];
  for (let i = 0; i < 1200; i++) {
    const rot = { op: 'orient', kind: ORIENTATIONS[pick(7)] };
    const pack = { ...gravity, toward: ['left', 'up', 'right', 'down'][pick(4)] };
    const rules = [[rot], [double], [crop], [pack], [dye], [rot, double], [pack, dye], [crop, double, pack],
      [double, pack, dye], [crop, rot], [rot, rot, double], [pack, pack]];
    const rule = rules[i % rules.length];
    const tier = pick(3);
    const grid = () => {
      const h = 1 + pick(4), w = 1 + pick(4);
      return Array.from({ length: h }, () => Array.from({ length: w }, () => String(pick(4))).join(''));
    };
    const inputs = Array.from({ length: 3 }, grid);
    designs.push({ case: i, rule, tier, inputs, test: grid() });
  }
  return designs;
}

// test/adversary.test.mjs: one full riddle at each slot's tier limits.
export function sizeStudyDesigns(specsDir) {
  const designs = [];
  for (let n = 1; n <= 33; n++) {
    const id = 'q' + String(n).padStart(3, '0');
    const spec = JSON.parse(readFileSync(join(specsDir, id + '.json'), 'utf8')).spec;
    const size = spec.max_height;
    const rule = [{ op: 'crop', colour: '9' }, { op: 'repeat', across: '2', down: '1' },
      { op: 'gravity', toward: 'down', background: '0' }, { op: 'orient', kind: 'cw' }, { op: 'gravity', toward: 'down', background: '0' }];
    for (let i = 1; i <= 7; i++) rule.push({ op: 'recolour', map: [String(i) + String(i + 1)] });
    rule.length = spec.max_steps;
    let state = 81291 * n;
    const input = () => {
      const cells = Array.from({ length: size }, () => Array.from({ length: size }, () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return '00011122'[state >>> 29];
      }));
      cells[0][1] = cells[size - 1][Math.floor(size / 2)] = '9';
      return cells.map(row => row.join(''));
    };
    designs.push({ id, rule, inputs: Array.from({ length: 4 }, input) });
  }
  return designs;
}

const output = (input, rule, spec, fallback) => {
  try {
    return runRule(input, rule, spec);
  } catch {
    return fallback;
  }
};

// Every case as a riddle, with the provenance its rejection will name.
export function fixtureStudies(specsDir) {
  const studies = [];
  for (const { trial, rule, inputs } of crossCheckDesigns()) {
    const examples = inputs.slice(0, 3).map(input => ({ input, output: output(input, rule, WIDE, ['0']) }));
    if (trial % 9 === 0) examples[1].output = ['2'];
    studies.push({ path: `test/cross-check.test.mjs#case-${trial}`, riddle: { id: 'q004', title: 'Generated case', examples, test: inputs[3], rule } });
  }
  for (const design of adversaryDesigns()) {
    const examples = design.inputs.map(input => ({ input, output: output(input, design.rule, TIERS[design.tier], ['0']) }));
    if (design.case % 11 === 0) examples[1].output = ['9'];
    const test = design.case % 13 === 0 ? examples[0].input : design.test;
    studies.push({ path: `test/adversary.test.mjs#case-${design.case}`, riddle: { id: 'q004', title: 'Reference', examples, test, rule: design.rule } });
  }
  for (const { id, rule, inputs } of sizeStudyDesigns(specsDir)) {
    const examples = inputs.slice(0, 3).map(input => ({ input, output: output(input, rule, TIERS[2], null) }));
    studies.push({ path: `test/adversary.test.mjs#size-${id}`, riddle: { id, title: 'Edge case', rule, test: inputs[3], examples } });
  }
  return studies;
}
