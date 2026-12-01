#!/usr/bin/env node
// Creator tooling. No contribution is read or executed. Each accepted draft
// has a different teaching set from the seeds and from every earlier draft.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeItems } from './make-items.mjs';
import { checkRiddle, runRule } from './riddle.mjs';

const crop = colour => ({ op: 'crop', colour });
const orient = kind => ({ op: 'orient', kind });
const repeat = (across, down) => ({ op: 'repeat', across, down });
const gravity = (toward, background = '0') => ({ op: 'gravity', toward, background });
const recolour = (...map) => ({ op: 'recolour', map });
const horizontal = repeat('2', '1');
const vertical = repeat('1', '2');

const recipes = [
  [horizontal], [vertical], [crop('1')], [gravity('down')], [gravity('left')],
  [repeat('2', '2')], [crop('2')], [gravity('right', '1')], [gravity('up')], [repeat('3', '1')],
  [crop('1'), orient('cw')], [horizontal, recolour('13')], [gravity('down'), orient('ccw')],
  [crop('2'), vertical], [horizontal, gravity('left')], [gravity('right'), recolour('32')],
  [crop('1'), gravity('down')], [vertical, orient('cw')], [orient('diag'), crop('3')],
  [recolour('21'), crop('1')],
  [crop('1'), gravity('down'), recolour('23')], [horizontal, orient('ccw'), recolour('32')],
  [gravity('up'), crop('1'), horizontal], [orient('cw'), gravity('left'), recolour('12')],
  [crop('3'), orient('anti'), vertical], [recolour('10'), gravity('down'), vertical],
  [gravity('right'), orient('diag'), horizontal], [recolour('31'), crop('1'), orient('lr')],
  [orient('half'), crop('2'), gravity('right')], [crop('1'), vertical, gravity('down')],
];

function riddle(item, rule, inputs) {
  return {
    id: item.item_id, title: item.title,
    examples: inputs.slice(0, 3).map(input => ({ input, output: runRule(input, rule, item.spec) })),
    test: inputs[3], rule,
  };
}

function makeSeeds(items) {
  return [
    riddle(items[0], [crop('6')], [
      ['000000', '060300', '004000', '020060', '000000'],
      ['00000', '06060', '00300', '00600'],
      ['000006', '000780', '000060', '000000'],
      ['000000', '000400', '060200', '004000', '000060'],
    ]),
    riddle(items[1], [gravity('down')], [
      ['1040', '0200', '0030', '1010', '0000'],
      ['005', '201', '030', '020'],
      ['04000', '30005', '00410', '00000'],
      ['20001', '02040', '30005', '00200', '00040'],
    ]),
    riddle(items[2], [orient('cw'), horizontal], [
      ['12', '10', '13'],
      ['044', '040'],
      ['25', '20'],
      ['660', '606', '600'],
    ]),
  ];
}

export function makeRiddles() {
  const items = makeItems();
  const keys = [];
  const seeds = makeSeeds(items);
  for (const [i, data] of seeds.entries()) {
    const result = checkRiddle(JSON.stringify(data), { expectedId: data.id, spec: items[i].spec, existing: keys });
    if (!result.ok) throw new Error(`${data.id}: ${result.errors.join(' ')}`);
    keys.push({ name: data.id + '.json', key: result.key });
  }

  const witnesses = recipes.map((rule, i) => {
    const item = items[i + 3];
    let state = Math.imul(i + 1, 0x90acbe7);
    const pick = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 12) % n;
    function draftGrid() {
      const max = i === 9 ? 2 : i <= 9 ? 3 : 4;
      const width = 2 + pick(max - 1);
      const height = 2 + pick(max - 1);
      return Array.from({ length: height }, () => Array.from({ length: width }, () =>
        '000112233'[pick(9)]).join(''));
    }
    for (let attempt = 0; attempt < 2_000; attempt++) {
      let data;
      try {
        data = riddle(item, rule, Array.from({ length: 4 }, draftGrid));
      } catch {
        continue; // Try a different draft if, for example, a marker is absent.
      }
      const result = checkRiddle(JSON.stringify(data), { expectedId: data.id, spec: item.spec, existing: keys });
      if (!result.ok) continue;
      keys.push({ name: data.id + '.json', key: result.key });
      return data;
    }
    throw new Error(`no witness found for ${item.item_id}`);
  });
  return { seeds, witnesses };
}

export const serialiseRiddle = data => JSON.stringify(data, null, 2) + '\n';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { seeds, witnesses } = makeRiddles();
  for (const [folder, entries] of [['riddles', seeds], ['witnesses', witnesses]]) {
    const directory = new URL(`../../${folder}/`, import.meta.url);
    mkdirSync(directory, { recursive: true });
    for (const entry of entries) writeFileSync(new URL(entry.id + '.json', directory), serialiseRiddle(entry));
  }
}
