// The local wrapper calls the same verifier that the CI check step uses.
import { join, basename } from 'node:path';
import { checkAgainstBase, resultVerdict } from './riddle.mjs';

export async function runTemplateCheck({ text, itemId, path, root }) {
  const result = checkAgainstBase(text, {
    expectedId: itemId,
    specsDir: join(root, 'desk', 'items'),
    existingDir: join(root, 'riddles'),
    skipName: basename(path),
  });
  return resultVerdict(itemId, result);
}
