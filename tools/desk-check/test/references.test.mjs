import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const shared = new URL('../', import.meta.url);
const lib = existsSync(new URL('tools/desk-check/lib/references.mjs', shared))
  ? new URL('tools/desk-check/lib/references.mjs', shared) : new URL('../lib/references.mjs', import.meta.url);
const { collectReferences, describeReference, markdownJsonBlocks, parseRawLog, validateReferenceGlobs } = await import(lib);

const isSlot = (path) => /^things\/t\d{3}\.json$/.test(path);
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_NOSYSTEM: '1' } });

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'refs-'));
  git(dir, 'init', '-q', '--template=', '-b', 'main');
  const put = (path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (message) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', message); };
  put('things/t001.json', '{"id":"t001","v":1}\n');
  put('test/fixtures/t005.json', '{"id":"t005","v":"study-old"}\n');
  put('docs/FORMAT.md', '# Format\n\n```json\n{"id":"t009","v":"doc"}\n```\n\ntext\n');
  commit('seed');
  put('things/t004.json', '{"id":"t004","v":"accepted then removed"}\n');
  put('things/t006.json', '{"id":"t006","v":"still accepted"}\n');
  commit('t004 and t006');
  rmSync(join(dir, 'things/t004.json'));
  put('test/fixtures/t005.json', '{"id":"t005","v":"study-new"}\n');
  commit('remove t004, revise study');
  rmSync(join(dir, 'test/fixtures/t005.json'));
  commit('drop the study from the tree');
  return dir;
}

test('the corpus holds removed pieces and every version of every published study, never accepted bytes', (t) => {
  const dir = repo();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = collectReferences({ root: dir, catalog: 'things', isSlot, globs: ['test/fixtures/*.json', 'docs/*.md'], requireHistory: true });
  assert.equal(result.history, true);
  const seen = result.references.map((r) => `${r.kind} ${r.path} ${r.text.trim()}`).sort();
  assert.deepEqual(seen, [
    'removed things/t004.json {"id":"t004","v":"accepted then removed"}',
    'study docs/FORMAT.md#json-1 {"id":"t009","v":"doc"}',
    'study test/fixtures/t005.json {"id":"t005","v":"study-new"}',
    'study test/fixtures/t005.json {"id":"t005","v":"study-old"}',
  ]);
  assert.equal(result.accepted.size, 2, 'the two accepted pieces are known by digest');
  assert.ok(!result.references.some((r) => /still accepted|"v":1/.test(r.text)), 'accepted bytes are never references');
  assert.match(describeReference(result.references.find((r) => r.kind === 'removed')), /^removed piece things\/t004\.json \(blob [0-9a-f]{12}\)$/);
  const again = collectReferences({ root: dir, catalog: 'things', isSlot, globs: ['test/fixtures/*.json', 'docs/*.md'], requireHistory: true });
  assert.deepEqual(again.references, result.references, 'deterministic');
});

test('a project that is not enrolled sees only removed slot files', (t) => {
  const dir = repo();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { references } = collectReferences({ root: dir, catalog: 'things', isSlot, requireHistory: true });
  assert.deepEqual(references.map((r) => r.path), ['things/t004.json']);
});

test('the trusted check fails closed without full history; a local check reports it', (t) => {
  const plain = mkdtempSync(join(tmpdir(), 'refs-plain-'));
  const dir = repo();
  const shallow = mkdtempSync(join(tmpdir(), 'refs-shallow-'));
  t.after(() => [plain, dir, shallow].forEach((d) => rmSync(d, { recursive: true, force: true })));
  // A plain folder fails closed; when the temporary folder itself sits inside a repository it is not that root.
  assert.throws(() => collectReferences({ root: plain, catalog: 'things', isSlot, requireHistory: true }), /no Git history|not the repository root/);
  assert.deepEqual(collectReferences({ root: plain, catalog: 'things', isSlot }).history, false);
  execFileSync('git', ['clone', '-q', '--template=', '--depth=1', `file://${dir}`, shallow], { stdio: 'ignore' });
  assert.throws(() => collectReferences({ root: shallow, catalog: 'things', isSlot, requireHistory: true }), /shallow/);
  assert.equal(collectReferences({ root: shallow, catalog: 'things', isSlot }).history, false);
  mkdirSync(join(dir, 'sub'));
  assert.throws(() => collectReferences({ root: join(dir, 'sub'), catalog: 'things', isSlot, requireHistory: true }), /repository root/);
});

test('reference inputs are bounded and validated', (t) => {
  const dir = repo();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const bad of ['../x', '/etc/*', 'a b', ['x', 'x'], 'x'.repeat(121)]) {
    assert.throws(() => validateReferenceGlobs(Array.isArray(bad) ? bad : [bad]), /references must be/);
  }
  assert.throws(() => validateReferenceGlobs('test/*.json'), /references must be/);
  assert.throws(() => collectReferences({ root: dir, catalog: 'things', isSlot, globs: ['test/fixtures/*.json'],
    requireHistory: true, limits: { entries: 1, blobBytes: 1 << 20, totalBytes: 1 << 20 } }), /too many/);
  assert.throws(() => collectReferences({ root: dir, catalog: 'things', isSlot, globs: ['test/fixtures/*.json'],
    requireHistory: true, limits: { entries: 99, blobBytes: 1 << 20, totalBytes: 10 } }), /byte budget/);
  assert.throws(() => parseRawLog(Buffer.from('\x01nothex\0')), /unexpected commit/);
  assert.throws(() => parseRawLog(Buffer.from(':100644 100644 abc def M\0x\0')), /unexpected entry/);
  assert.deepEqual(markdownJsonBlocks('```json\n{"a":1}\n```\n```js\nx\n```\n```json\n[2]\n```\n'), ['{"a":1}\n', '[2]\n']);
});

test('a version that only ever existed inside a merge resolution is still a reference', (t) => {
  const dir = repo();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'checkout', '-q', '-b', 'side');
  writeFileSync(join(dir, 'side.txt'), 'side\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'side');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '-q', '--no-commit', '--no-ff', 'side');
  writeFileSync(join(dir, 'things/t007.json'), '{"id":"t007","v":"merge only"}\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'merge with a piece');
  rmSync(join(dir, 'things/t007.json'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'drop it');
  const { references } = collectReferences({ root: dir, catalog: 'things', isSlot, requireHistory: true });
  assert.ok(references.some((r) => r.text.includes('merge only')));
});
