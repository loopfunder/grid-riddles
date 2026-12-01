import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot, isProtected } from '../lib/common.mjs';
import { makeItems } from '../make-items.mjs';
import { makeRiddles, serialiseRiddle } from '../make-witnesses.mjs';
import { checkAgainstBase, runRule } from '../riddle.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const dir = name => new URL(name, import.meta.url);
const root = '../../../';

test('the project has one regular-file slot per riddle and protects the trust boundary', () => {
  const project = loadProject(dir(root + 'desk/project.json'));
  const items = makeItems();
  assert.equal(project.slug, 'grid-riddles');
  assert.equal(project.slots.length, 1);
  assert.equal(project.slots[0].max_bytes, 4096);
  assert.equal(items.length, 33);
  for (const item of items) assert.equal(matchSlot(project, item.slot_path).itemId, item.item_id);
  for (const path of ['riddles/q000.json', 'riddles/q034.json', 'riddles/q004.json\n', 'riddles/index.json']) {
    assert.equal(matchSlot(project, path), null, path);
  }
  for (const path of ['tools/a', '.github/a', 'desk/a', 'src/a', 'test/a', 'riddles/index.json', 'LICENSE-RIDDLES']) {
    assert.equal(isProtected(project, path), true, path);
  }
});

test('all 33 committed work item files match the deterministic generator', () => {
  const items = makeItems();
  const expected = Array.from({ length: 33 }, (_, i) => 'q' + String(i + 1).padStart(3, '0'));
  assert.deepEqual(items.map(item => item.item_id), expected);
  assert.deepEqual(readdirSync(dir(root + 'desk/items/')).sort(), expected.map(id => id + '.json'));
  items.forEach((item, i) => {
    const file = read(root + 'desk/items/' + item.item_id + '.json');
    assert.equal(file, JSON.stringify(item, null, 2) + '\n');
    for (const field of ['title', 'brief', 'acceptance', 'slot_path']) assert.ok(item[field].length);
    const tier = i < 13 ? 1 : i < 23 ? 2 : 3;
    const {quality, ...base} = item.spec;
    assert.deepEqual(base, {
      max_width: tier * 3 + 3, max_height: tier * 3 + 3, max_steps: 4 * tier, min_kinds: tier,
    });
    assert.equal(item.points, [1,3,6][tier - 1]);
    const detail = item.detail;
    assert.deepEqual(Object.keys(detail).sort(), ['effort','needs','preview','summary','tier']);
    assert.equal(detail.tier, ['starter','standard','showcase'][tier-1]);
    assert.ok(detail.summary.length >= 20 && detail.summary.length <= 600);
    assert.deepEqual(Object.keys(detail.effort).sort(), ['minutes','model','why']);
    assert.ok(Number.isInteger(detail.effort.minutes) && detail.effort.minutes >= 1 && detail.effort.minutes <= 600);
    assert.ok(['light','standard','heavy'].includes(detail.effort.model) && detail.effort.why.length <= 200);
    assert.ok(detail.needs.length >= 1 && detail.needs.length <= 8 && detail.needs.every(n => n.length <= 120));
    assert.equal(detail.preview, 'thumbs/slot-' + item.item_id + '.svg');
    assert.ok(quality.min_distance >= 12);
    assert.equal(item.check_kind, 'auto');
    assert.deepEqual(item.depends_on, []);
    assert.equal(item.slot_path, 'riddles/' + item.item_id + '.json');
  });
});

test('the seeds and all 30 private witnesses pass and are different from each other', () => {
  const items = makeItems();
  const existing = [];
  const { seeds, witnesses } = makeRiddles();
  const generated = [...seeds, ...witnesses];
  items.forEach((item, i) => {
    const name = item.item_id + '.json';
    const path = root + (i < 3 ? 'riddles/' : 'witnesses/') + name;
    const text = serialiseRiddle(generated[i]);
    if (i < 3) assert.equal(read(path), text);
    const studies = JSON.parse(read(root + 'tools/slot-studies.json'));
    const {input,output} = studies[item.item_id];
    assert.deepEqual(runRule(input, generated[i].rule, item.spec), output);
    assert.notDeepEqual(input, output);
    const verdict = checkAgainstBase(text, {
      expectedId: item.item_id,
      specsDir: fileURLToPath(dir(root + 'desk/items/')),
    });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
    assert.ok(!existing.includes(verdict.key), name);
    existing.push(verdict.key);
  });
});

test('the small format example falls below starter and the desk labels fit their fields', () => {
  const guide = read(root + 'docs/FORMAT.md');
  const text = guide.match(/```json\n([\s\S]+?)\n```/)?.[1];
  assert.ok(text);
  const result = checkAgainstBase(text, {
    specsDir: fileURLToPath(dir(root + 'desk/items/')),
    expectedId: 'q004',

  });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /shortest side/);
  const words = JSON.parse(read(root + 'desk/words.json'));
  const { summary, ...labels } = words;
  assert.deepEqual(Object.keys(labels).sort(),
    ['built_many', 'built_one', 'item_many', 'item_one', 'site_label', 'slug', 'title', 'whole_name']);
  assert.match(summary, /^[A-Za-z0-9 -]+\. [A-Za-z0-9 -]+\.$/);
  for (const [key, value] of Object.entries(labels)) {
    assert.match(value, /^[A-Za-z0-9 -]+$/);
    assert.ok(value.length <= (key === 'site_label' ? 40 : 30));
  }
});
