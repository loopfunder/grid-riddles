// The local wrapper calls the same verifier that the CI check step uses.
import { join, basename } from 'node:path';
import { checkAgainstBase, resultVerdict } from './riddle.mjs';
import { publishedReferences } from './riddle-references.mjs';

export async function runTemplateCheck({ text, itemId, path, root, catalogue = false }) {
  const result = checkAgainstBase(text, {
    catalogue, expectedId: itemId,
    specsDir: join(root, 'desk', 'items'),
    existingDir: join(root, 'riddles'),
    skipName: basename(path),
    // Locally the clone may be shallow; the removed-piece check is then skipped and said so.
    // The registry's publication readback (catalogue) never compares with references.
    references: catalogue ? undefined : () => publishedReferences({ root, requireHistory: false }),
  });
  if (result.note) console.log(result.note);
  return resultVerdict(itemId, result);
}
