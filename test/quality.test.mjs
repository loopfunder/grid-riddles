import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeItems } from '../tools/desk-check/make-items.mjs';
import { checkRiddle } from '../tools/desk-check/riddle.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const items = makeItems();
for (const [id, tier] of [['q008','starter'], ['q014','standard'], ['q024','showcase']]) {
  test(tier + ' study passes and a valid underdeveloped lesson fails', () => {
    const item = items.find(i => i.item_id === id);
    assert.equal(item.detail?.tier, tier);
    const good = read('./fixtures/' + id + '.json');
    const lazy = read('./fixtures/lazy-' + id + '.json');
    const check = (p, spec) => checkRiddle(JSON.stringify(p), {spec});
    const {quality, ...original} = item.spec;
    assert.ok(check(lazy, original).ok);
    assert.ok(check(good, item.spec).ok);
    assert.match(check(lazy, item.spec).errors[0], /needs at least/);
  });
}

test('a one-cell revision still matches a mirrored and reordered neighbour', () => {
  const original = read('./fixtures/q008.json');
  const spec = items.find(i => i.item_id === original.id).spec;
  const mirror = grid => grid.map(row => [...row].reverse().join(''));
  const peer = checkRiddle(JSON.stringify(original), {spec});
  const variant = structuredClone(original);
  variant.rule[0].toward = 'right';
  variant.examples.reverse().forEach(pair => {
    pair.input = mirror(pair.input);
    pair.output = mirror(pair.output);
  });
  variant.examples[0].input[0] = '040';
  variant.examples[0].output[0] = '004';
  variant.test = mirror(variant.test);
  assert.ok(checkRiddle(JSON.stringify(variant), {spec}).ok);
  const verdict = checkRiddle(JSON.stringify(variant), {spec, existing: [{...peer, name:'q009.json'}]});
  assert.match(verdict.errors[0], /distant from riddles\/q009.json/);
});

test('repainting the same layout four times cannot teach four cases', () => {
  const spec = items.find(i => i.item_id === 'q008').spec;
  const grids = ['1','2','3','4'].map(c => ['0' + c + '0', c + '00']);
  const p = {id:'q008', title:'Paint chips', rule:[{op:'gravity',toward:'left',background:'0'}],
    examples:grids.slice(0,3).map(input => ({input,output:input.map(row => row.replaceAll('0','').padEnd(3,'0'))})),test:grids[3]};
  const {quality,...original} = spec;
  assert.ok(checkRiddle(JSON.stringify(p),{spec:original}).ok);
  assert.match(checkRiddle(JSON.stringify(p),{spec}).errors[0], /layout distance/);
});

test('archive privileges apply only to the recorded bytes during catalogue readback', async t => {
  const {mkdtempSync, mkdirSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createHash} = await import('node:crypto');
  const {checkAgainstBase} = await import('../tools/desk-check/riddle.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'archived-riddle-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const specsDir = join(dir,'items');
  mkdirSync(specsDir);
  const item = items.find(i => i.item_id === 'q008');
  const text = JSON.stringify(read('./fixtures/lazy-q008.json'));
  writeFileSync(join(specsDir,'q008.json'),JSON.stringify(item));
  writeFileSync(join(dir,'legacy.json'),JSON.stringify({q008:createHash('sha256').update(text).digest('hex')}));
  const options = {specsDir, expectedId:'q008'};
  assert.ok(checkAgainstBase(text,{...options,catalogue:true}).ok);
  assert.equal(checkAgainstBase(text, options).ok,false);
  assert.equal(checkAgainstBase(text+' ',{...options,catalogue:true}).ok,false);
  const {quality,...original} = item.spec;
  writeFileSync(join(specsDir,'q008.json'),JSON.stringify({...item,spec:original}));
  assert.match(checkAgainstBase(text, options).errors[0], /missing base quality/);
});
