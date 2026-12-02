// Published-reference corpus, read from the trusted repository itself.
//
// A new submission must not copy work this project has already made public:
// pieces that were accepted and later removed (or replaced) and the worked
// studies and examples the project publishes. Both stay readable in Git
// history, so the corpus is every blob that ever sat at a slot path, plus
// every version of every file matching the project's `references` globs in
// desk/kit.json, minus the bytes currently accepted in the catalogue.
//
// It is read offline from the checkout that holds this file (the trusted
// event base in CI, the contributor's clone locally). Nothing is fetched and
// no historical code is executed: blobs are read as data only. The project's
// own checker parses each text and applies its usual copy and distance rules.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { globMatch } from './common.mjs';

export const REFERENCE_LIMITS = Object.freeze({ entries: 4000, blobBytes: 1 << 20, totalBytes: 48 << 20 });
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ZERO = /^0+$/;
const GLOB = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._*/-]{1,120}$/;

export class ReferenceError extends Error {}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function validateReferenceGlobs(globs) {
  if (!Array.isArray(globs) || globs.length > 64 || new Set(globs).size !== globs.length ||
      !globs.every((glob) => typeof glob === 'string' && GLOB.test(glob))) {
    throw new ReferenceError('desk/kit.json: references must be a list of up to 64 repository path globs');
  }
  return globs;
}

// Fenced ```json blocks inside a Markdown study are published examples too.
export function markdownJsonBlocks(text) {
  const blocks = [];
  for (const match of text.matchAll(/^```json[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)) blocks.push(match[1]);
  return blocks;
}

function gitRunner(root, deadline) {
  return (args, { input, maxBuffer = 1 << 20 } = {}) => {
    const timeout = Math.ceil(deadline - performance.now());
    if (timeout <= 0) throw new ReferenceError('reading the reference history timed out');
    try {
      return execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], {
        input, maxBuffer, timeout, killSignal: 'SIGKILL', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_NO_REPLACE_OBJECTS: '1',
          GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
      });
    } catch (error) {
      if (error.code === 'ETIMEDOUT') throw new ReferenceError('reading the reference history timed out');
      if (error.code === 'ENOBUFS') throw new ReferenceError('the reference history exceeded its budget');
      throw new ReferenceError(`could not read the reference history (git ${args[0]})`);
    }
  };
}

// Parse `git log --raw -z --format=%x01%H`: commit markers and raw entries.
export function parseRawLog(buffer) {
  const changes = [];
  const parts = buffer.toString('latin1').split('\0');
  for (let i = 0; i < parts.length; i++) {
    let part = parts[i].replace(/^\n+/, '');
    if (!part) continue;
    if (part.startsWith('\x01')) {
      const rest = part.slice(1).split('\n');
      if (!OID.test(rest[0])) throw new ReferenceError('unexpected commit in the reference history');
      part = rest.slice(1).join('\n').replace(/^\n+/, '');
      if (!part) continue;
    }
    const raw = /^:[0-7]{6} [0-7]{6} ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ADMTUX])$/.exec(part);
    if (!raw) throw new ReferenceError('unexpected entry in the reference history');
    const path = Buffer.from(parts[++i] ?? '', 'latin1').toString('utf8');
    if (!path) throw new ReferenceError('truncated reference history');
    for (const oid of [raw[1], raw[2]]) if (!ZERO.test(oid)) changes.push({ path, oid });
  }
  return changes;
}

function parseBatch(buffer, wanted) {
  const texts = new Map();
  let at = 0;
  for (const oid of wanted) {
    const end = buffer.indexOf(0x0a, at);
    const header = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(buffer.subarray(at, end).toString('latin1'));
    if (end < 0 || !header || header[1] !== oid) throw new ReferenceError('unexpected object in the reference history');
    const size = Number(header[2]);
    const bytes = buffer.subarray(end + 1, end + 1 + size);
    if (bytes.length !== size || buffer[end + 1 + size] !== 0x0a) throw new ReferenceError('truncated reference object');
    texts.set(oid, bytes);
    at = end + 2 + size;
  }
  if (at !== buffer.length) throw new ReferenceError('unexpected trailing reference data');
  return texts;
}

// Returns { history, references, accepted }:
//   history     true when Git history was read; false only when allowed to be absent
//   references  [{ kind: 'removed' | 'study', path, blob, sha256, text }] in a stable order
//   accepted    Set of SHA-256 digests of the slot files currently accepted at HEAD
export function collectReferences({ root, catalog, isSlot, globs = [], requireHistory = false,
  limits = REFERENCE_LIMITS, timeoutMs = 20_000 }) {
  validateReferenceGlobs(globs);
  if (typeof catalog !== 'string' || !/^[a-z][a-z0-9-]*$/.test(catalog) || typeof isSlot !== 'function') {
    throw new ReferenceError('reference collection needs the catalogue folder and slot matcher');
  }
  const git = gitRunner(root, performance.now() + timeoutMs);
  let top, shallow;
  try {
    top = git(['rev-parse', '--show-toplevel']).toString().trim();
    shallow = git(['rev-parse', '--is-shallow-repository']).toString().trim();
  } catch (error) {
    if (requireHistory) throw new ReferenceError('the trusted checkout has no Git history to read published references from');
    return { history: false, references: [], accepted: new Set() };
  }
  if (realpathSync(top) !== realpathSync(root)) {
    if (requireHistory) throw new ReferenceError('the trusted checkout is not the repository root');
    return { history: false, references: [], accepted: new Set() };
  }
  if (shallow !== 'false') {
    if (requireHistory) throw new ReferenceError('the trusted checkout is shallow; full history is needed for published references');
    return { history: false, references: [], accepted: new Set() };
  }

  const inCatalog = (path) => path.startsWith(`${catalog}/`) && isSlot(path);
  const isStudy = (path) => globs.some((glob) => globMatch(glob, path));

  // Bytes accepted at HEAD are the collection itself, never a reference.
  const headSlots = new Map();
  const tree = git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', catalog], { maxBuffer: 4 << 20 }).toString('latin1');
  for (const entry of tree.split('\0')) {
    if (!entry) continue;
    const m = /^[0-7]{6} (\w+) ([0-9a-f]{40,64})\t(.+)$/.exec(entry);
    if (!m) throw new ReferenceError('unexpected tree entry in the reference history');
    const path = Buffer.from(m[3], 'latin1').toString('utf8');
    if (m[1] === 'blob' && inCatalog(path)) headSlots.set(m[2], path);
  }

  const log = git(['log', '--no-renames', '--raw', '--no-abbrev', '--diff-merges=separate', '-z', '--format=%x01%H', 'HEAD', '--'],
    { maxBuffer: 32 << 20 });
  const candidates = new Map();
  for (const { path, oid } of parseRawLog(log)) {
    const kind = inCatalog(path) ? 'removed' : isStudy(path) ? 'study' : null;
    if (!kind || headSlots.has(oid)) continue;
    const previous = candidates.get(oid);
    if (!previous || kind < previous.kind || (kind === previous.kind && path < previous.path)) {
      candidates.set(oid, { kind, path, blob: oid });
    }
  }
  const wanted = [...candidates.keys(), ...headSlots.keys()].sort();
  if (candidates.size > limits.entries) throw new ReferenceError('too many published references to verify');
  const sizes = git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
    { input: wanted.join('\n') + '\n', maxBuffer: 4 << 20 }).toString('latin1').trim().split('\n');
  let total = 0;
  const readable = [];
  for (const [i, line] of (wanted.length ? sizes : []).entries()) {
    const m = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(line);
    if (!m || m[1] !== wanted[i]) throw new ReferenceError('unexpected object in the reference history');
    const size = Number(m[2]);
    if (size > limits.blobBytes) continue; // too large to be a slot file or a study the checker could read
    total += size;
    if (total > limits.totalBytes) throw new ReferenceError('the published references exceed their byte budget');
    readable.push(m[1]);
  }
  const blobs = readable.length
    ? parseBatch(git(['cat-file', '--batch'], { input: readable.join('\n') + '\n', maxBuffer: total + readable.length * 100 + 1024 }), readable)
    : new Map();

  const accepted = new Set();
  for (const oid of headSlots.keys()) if (blobs.has(oid)) accepted.add(sha256(blobs.get(oid)));
  const references = [];
  for (const entry of [...candidates.values()].sort((a, b) =>
    a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path) || a.blob.localeCompare(b.blob))) {
    const bytes = blobs.get(entry.blob);
    if (!bytes) continue;
    const digest = sha256(bytes);
    if (accepted.has(digest)) continue;
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      continue; // not text: no checker can read it as a piece
    }
    if (entry.kind === 'study' && /\.md$/i.test(entry.path)) {
      markdownJsonBlocks(text).forEach((block, n) =>
        references.push({ ...entry, path: `${entry.path}#json-${n + 1}`, sha256: sha256(block), text: block }));
    } else {
      references.push({ ...entry, sha256: digest, text });
    }
  }
  return { history: true, references, accepted };
}

// The short provenance a rejection names, e.g. "removed machines/a024.json (blob 1a2b3c4d5e6f)".
export function describeReference(reference) {
  const what = reference.kind === 'removed' ? 'removed piece' : 'published study';
  return `${what} ${reference.path} (blob ${reference.blob.slice(0, 12)})`;
}
