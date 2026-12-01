import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot, isProtected } from '../lib/common.mjs';
import { makeItems } from '../make-items.mjs';
import { makeRiddles, serialiseRiddle } from '../make-witnesses.mjs';
import { checkAgainstBase } from '../riddle.mjs';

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
    assert.deepEqual(item.spec, {
      max_width: tier * 3 + 3, max_height: tier * 3 + 3, max_steps: 4 * tier, min_kinds: tier,
    });
    assert.equal(item.points, tier * 10);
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
    if (i < 3 || existsSync(dir(root + 'witnesses/'))) assert.equal(read(path), text);
    const verdict = checkAgainstBase(text, {
      expectedId: item.item_id,
      specsDir: fileURLToPath(dir(root + 'desk/items/')),
    });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.errors));
    assert.ok(!existing.includes(verdict.key), name);
    existing.push(verdict.key);
  });
});

test('the format example passes from the base files and the desk labels fit their fields', () => {
  const guide = read(root + 'docs/FORMAT.md');
  const text = guide.match(/```json\n([\s\S]+?)\n```/)?.[1];
  assert.ok(text);
  const result = checkAgainstBase(text, {
    specsDir: fileURLToPath(dir(root + 'desk/items/')),
    expectedId: 'q004',
    existingDir: fileURLToPath(dir(root + 'riddles/')),
  });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.answer, ['110110']);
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
