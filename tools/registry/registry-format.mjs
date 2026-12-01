#!/usr/bin/env node
import { makeThumbs } from '../make-thumbs.mjs';
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Builds riddles/index.json from the riddle files and the git history. The file
// is never committed: .github/workflows/main.yml builds it when the site is
// deployed, and you build it locally to preview.
//   node tools/registry/build-riddles-index.mjs           write riddles/index.json
//   node tools/registry/build-riddles-index.mjs --check   exit 1 if it would change
//   node tools/registry/build-riddles-index.mjs --no-history   preview without history
//
// Author: the GitHub handle of whoever added the file, taken from the commit
// that added it (git log --diff-filter=A). A riddle can be removed by the desk
// and added again later, so the credit comes from the most recent addition:
// the file as it exists now. With squash merges made through the GitHub API
// that commit's author is the pull request author; the handle is read from the
// noreply e-mail when present, otherwise the author name is used if it looks
// like a handle.
//
// A builder without a GitHub account: the desk's GitHub App opens the pull
// request and squash-merges it with the message "Builder: ~name". Only when
// the adding commit was authored by that App (its noreply e-mail) and its
// message has that exact line is the author "~name". The same line in anyone
// else's commit is ignored.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAgainstBase, isId, readSubmission } from '../desk-check/riddle.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

// The registry has the exact derived answer used by the browser. The rule is
// absent from the registry and the player does not display the answer.
export function buildRiddlesIndex(entries, specsDir = join(ROOT, 'desk', 'items')) {
  const items = readdirSync(specsDir).sort().map(file => JSON.parse(readFileSync(join(specsDir, file), 'utf8')));
  const riddles = [];
  const skipped = [];
  for (const entry of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = basename(entry.file, '.json');
    const result = checkAgainstBase(entry.text, { specsDir, expectedId: id, catalogue: true });
    if (!result.ok) {
      skipped.push({ file: entry.file, reason: result.errors[0] });
      continue;
    }
    const { title, examples, test } = result.riddle;
    const seed = ['q001', 'q002', 'q003'].includes(id);
    riddles.push({
      id, title, tier: items.find(item => item.item_id === id).detail.tier, author: authorFrom(entry) ?? (seed ? 'Grid Riddles editors' : 'Unknown'),
      examples, test, answer: result.answer, stats: result.stats,
    });
  }
  const filled = new Set(riddles.map(entry => entry.id));
  const slots = items
    .filter(item => !filled.has(item.item_id) && !['q001','q002','q003'].includes(item.item_id))
    .map(({item_id: id, title, detail}) => ({id, title, detail}));
  return { index: { slots, version: 1, generated_by: 'tools/registry/build-riddles-index.mjs', riddles }, skipped };
}

export function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("riddles/" + file, cwd);
}

export function main() {
  const dir = join(ROOT, 'riddles');
  const files = readdirSync(dir).filter(file => file.endsWith('.json') && isId(basename(file, '.json')));
  const withHistory = !process.argv.includes('--no-history');
  const entries = files.map(file => ({
    file, text: readSubmission(join(dir, file)), ...(withHistory ? addedBy(file) : {}),
  }));
  const { index, skipped } = buildRiddlesIndex(entries);
  if (skipped.length) {
    for (const entry of skipped) console.error(`Invalid riddle ${entry.file}: ${entry.reason}`);
    process.exitCode = 1;
    return;
  }
  makeThumbs({check: process.argv.includes('--check')});
  const next = serialize(index);
  const target = join(dir, 'index.json');
  let prev = '';
  try {
    prev = readFileSync(target, 'utf8');
  } catch {}
  if (process.argv.includes('--check')) {
    if (prev !== next) {
      console.log('riddles/index.json is out of date');
      process.exit(1);
    }
    return;
  }
  if (prev !== next) writeFileSync(target, next);
  console.log(`riddles/index.json: ${index.riddles.length} riddles${prev === next ? ' (unchanged)' : ''}`);
}
