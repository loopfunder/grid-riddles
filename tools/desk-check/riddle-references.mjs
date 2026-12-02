// Published-reference corpus for Grid Riddles, built once per run.
//
// A submission must not copy a riddle this project already made public:
// riddles accepted and later removed (every earlier blob at a slot path), the
// published studies named by `references` in desk/kit.json (every version in
// Git history, ```json blocks of Markdown included), the riddles that the
// CURRENT published generators produce (make-witnesses.mjs and the generators in
// the test files, mirrored by fixture-studies.mjs), and the recorded outputs of
// earlier generator versions (historical-studies.json). Historical code is never
// executed: history is read as data by the shared kit reader.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { collectReferences, describeReference } from './lib/references.mjs';
import { loadProject, matchSlot, readBaseJson } from './lib/common.mjs';
import { prepareReference, referenceLessons } from './riddle.mjs';
import { makeRiddles, serialiseRiddle } from './make-witnesses.mjs';
import { fixtureStudies } from './fixture-studies.mjs';

export const GENERATOR = 'tools/desk-check/make-witnesses.mjs';
export const RECORDED = 'tools/desk-check/historical-studies.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const cache = new Map();

// Every current generator output, as { path, sha256, examples, piece }.
export function generatedStudies(root = join(import.meta.dirname, '..', '..')) {
  // The generator's seeds are the accepted founder riddles (q001 to q003), which
  // are already compared as accepted peers, with the stricter of the two minima.
  const { witnesses } = makeRiddles();
  const made = witnesses.map(piece => ({ path: `${GENERATOR}#${piece.id}`, piece }));
  const fixtures = fixtureStudies(join(root, 'desk', 'items')).map(({ path, riddle }) => ({ path, piece: riddle }));
  return [...made, ...fixtures].map(({ path, piece }) => ({
    path, sha256: sha256(serialiseRiddle(piece)), examples: piece.examples, piece,
  }));
}

// Earlier generator outputs, recorded as data in the trusted tree.
export function recordedStudies(root) {
  const table = readBaseJson(join(root, RECORDED));
  if (!Array.isArray(table?.studies)) throw new Error(`${RECORDED} has no studies`);
  return table.studies.map(({ source, riddle }) => ({ path: String(source), piece: riddle }));
}

// Without full history (a shallow local clone) HEAD's catalogue can still be
// read, so a readback of accepted work is still recognised. Locally only.
function headCatalogue(root, catalog, isSlot) {
  const accepted = new Set();
  try {
    const run = (args, input) => execFileSync('git', ['-C', root, ...args], {
      input, maxBuffer: 4 << 20, timeout: 10_000, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_NOSYSTEM: '1' },
    });
    if (realpathSync(run(['rev-parse', '--show-toplevel']).toString().trim()) !== realpathSync(root)) return accepted;
    for (const entry of run(['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', catalog]).toString('latin1').split('\0')) {
      const m = /^100644 blob ([0-9a-f]{40,64})\t(.+)$/.exec(entry);
      if (m && isSlot(m[2])) accepted.add(sha256(run(['cat-file', 'blob', m[1]])));
    }
  } catch {
    // No Git at all: nothing is known to be accepted.
  }
  return accepted;
}

function build(root, requireHistory) {
  const config = readBaseJson(join(root, 'desk', 'kit.json'));
  if (!Array.isArray(config.references)) throw new Error('desk/kit.json does not enrol any published references');
  const project = loadProject(join(root, 'desk', 'project.json'));
  const isSlot = path => matchSlot(project, path) !== null;
  const collected = collectReferences({ root, catalog: config.catalog, globs: config.references, requireHistory, isSlot });
  const { history, references } = collected;
  const accepted = history ? collected.accepted : headCatalogue(root, config.catalog, isSlot);
  // Exact duplicates are dropped; keys are computed only within a size class.
  const entries = [];
  const seen = new Map();
  const counts = { removed: 0, study: 0, recorded: 0, generated: 0, lessons: 0, skipped: 0, duplicates: 0 };
  const add = (examples, label) => {
    const entry = prepareReference(examples, label);
    counts.lessons++;
    const raw = JSON.stringify(examples);
    if (seen.has(raw)) {
      counts.duplicates++;
      return;
    }
    seen.set(raw, entry);
    entries.push(entry);
  };
  for (const reference of references) {
    const lessons = referenceLessons(reference.text);
    if (!lessons.length) {
      counts.skipped++;
      continue;
    }
    counts[reference.kind] += 1;
    const label = describeReference(reference);
    lessons.forEach((examples, n) => add(examples, lessons.length > 1 ? `${label} entry ${n + 1}` : label));
  }
  for (const study of recordedStudies(root)) {
    const lessons = referenceLessons(JSON.stringify(study.piece));
    if (lessons.length !== 1) throw new Error(`${RECORDED} holds an unreadable study ${study.path}`);
    counts.recorded++;
    add(lessons[0], `published study ${study.path} (recorded in ${RECORDED})`);
  }
  for (const study of generatedStudies(root)) {
    // Bytes accepted at HEAD are never references.
    if (accepted.has(study.sha256)) continue;
    const lessons = referenceLessons(JSON.stringify(study.examples ? { examples: study.examples } : {}));
    if (!lessons.length) {
      counts.skipped++;
      continue;
    }
    counts.generated++;
    add(lessons[0], `published study ${study.path} (generated, sha256 ${study.sha256.slice(0, 12)})`);
  }
  return { history, accepted, entries, counts, texts: references.length };
}

// requireHistory is true on the trusted CI gate: a shallow or history-less base fails closed.
export function publishedReferences({ root, requireHistory }) {
  const id = `${root}\0${requireHistory}`;
  if (!cache.has(id)) cache.set(id, build(root, requireHistory));
  return cache.get(id);
}
