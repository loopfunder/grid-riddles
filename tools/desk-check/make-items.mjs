#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slotId } from './riddle.mjs';

const prompts = [
  [
    ['Side by side', 'Try a horizontal echo. Use asymmetric motifs whose repeats are easy to count.'],
    ['Stacked tiles', 'Try a vertical echo. Show a shallow motif and a taller motif.'],
    ['Find the frame', 'Try a crop with a marker colour. Vary the margins and the crop size.'],
    ['Falling beads', 'Try downward gravity. Put two colours in the same column to show which arrives first.'],
    ['Against one wall', 'Try pushing colours towards the left edge. Vary the gaps and keep the rows distinct.'],
    ['A square of echoes', 'Try repeating a tiny motif across and down. Show that copies keep their orientation.'],
    ['Tight margins', 'Try cropping around a spread of coloured landmarks. Leave a different colour inside the rectangle.'],
    ['A different background', 'Try horizontal gravity with a nonzero background. Show that zero can move like another colour.'],
    ['Floating tiles', 'Try upward gravity. Leave clear gaps above different combinations of tiles.'],
    ['A triple echo', 'Try repeating a narrow motif three times. Vary the widths of the starting motifs.'],
  ],
  [
    ['Frame and turn', 'Try a crop followed by a turn. Use a non-square result so the turn is easy to read.'],
    ['Echo in new colours', 'Try repeating a motif and changing one of its colours. Keep some colours as anchors.'],
    ['A sideways fall', 'Try gravity followed by a turn. Show tiles of several colours in the same line.'],
    ['Frame and echo', 'Try repeating a cropped region. Vary what the crop removes.'],
    ['An echo that settles', 'Try repeating a motif and then applying gravity. Use gaps between coloured cells.'],
    ['Settle and tint', 'Try gravity and recolouring together. Show what stays unchanged as well as what moves.'],
    ['Tidy the frame', 'Try cropping and packing the cells that remain. Leave blank space inside the frame.'],
    ['Turn the copies', 'Try repeating and turning a rectangular motif. Keep the output small enough to compare by eye.'],
    ['A frame on its side', 'Try rotating and then cropping. Give the examples different marker layouts.'],
    ['New frame markers', 'Try changing which cells count as crop markers. Include a distracting colour outside the crop.'],
  ],
  [
    ['Settle inside the frame', 'Try framing, packing and recolouring one scene. Use each example to clarify a different part of the rule.'],
    ['Tilt the coloured echo', 'Try making copies, turning them and changing a colour. Vary the shape and colour of the motif.'],
    ['Settle before the echo', 'Try settling cells before a crop and repeat. Use one example where that order makes a difference.'],
    ['A turn changes the fall', 'Try orienting, packing and recolouring. Show enough gaps to make the packing direction clear.'],
    ['Turn a framed echo', 'Try cropping, turning and repeating. Make the cropped shape asymmetric.'],
    ['Pack a coloured repeat', 'Try changing a background colour before gravity and repeat. Show the changed colour in the demos.'],
    ['Copies after the tilt', 'Try gravity, a turn and repetition. Use two foreground colours so order stays visible.'],
    ['Markers in a mirror', 'Try recolouring, cropping and mirroring. Put a unique feature off-centre to reveal the mirror.'],
    ['Pack a turned frame', 'Try turning, cropping and applying gravity. Vary the free space inside the frame.'],
    ['Settle the repeated frame', 'Try cropping, repeating and applying gravity. Let one example have a different repeating width.'],
  ],
];

const readingNotes = ['The echo introduces repetition without a change of scale.',
  'This lesson gives readers a vertical counterpart to the horizontal echo.',
  'The clues introduce the difference between a frame and its contents.',
  'Readers can use the order of the beads to distinguish falling from sorting.',
  'A sideways clue gives the book a packing puzzle that can be read line by line.',
  'This plate introduces repetition along both axes at once.',
  'Readers learn why interior cells belong in the answer even when they are not markers.',
  'This lesson challenges the usual reading of an empty square.',
  'Uneven columns distinguish an upward pull from simply turning the picture over.',
  'A third copy makes a small motif legible as a repeating strip.',
  'The narrow and wide frames help readers track a corner through a turn.',
  'The unchanged anchors let readers separate copying from tinting.',
  'Rows of settled tiles become evidence for which way the tray turned.',
  'Readers must infer the repeating unit from a larger scene.',
  'The seams between copies reveal when the packing happened.',
  'A steady landmark lets readers follow a moving colour through the tint.',
  'The case adds an interior movement puzzle to the framing lessons.',
  'Readers can track one corner through both copies of the motif.',
  'The marker positions give the book a second way to teach a rotated frame.',
  'The distractor helps readers discover which colours now define the boundary.',
  'The reader has to follow both a moving cell and a disappearing margin.',
  'The lesson combines a geometric change with a separate colour clue.',
  'The worked scenes teach readers to distinguish two plausible operation orders.',
  'A moving landmark reveals how turning the tray changes the packing axis.',
  'An off-centre feature lets the reader recognize the frame inside each copy.',
  'The gaps show which cells became background before the copies appeared.',
  'The repeated packed edge gives readers a way to reconstruct the earlier tilt.',
  'Readers can use an off-centre landmark to test the handedness of the result.',
  'The interior gaps help readers tell which edge received the last movement.',
  'Unequal frame widths make the joins between settled copies visible.'];

export function makeItems() {
  const seeds = [
    ['Corner posts', 'Frame scattered markers with the tightest rectangle that contains them. The cropped scenes teach readers which interior colours survive.'],
    ['The settling tray', 'Let beads fall into gaps in each column. The uneven stacks show how the book represents stable ordering.'],
    ['Postcard press', 'Turn small asymmetric postcards before printing a second copy. The corners help readers distinguish rotation from reflection.'],
  ];
  const entries = [
    ...seeds.map(([title, brief]) => ({ title, brief, tier: 1 })),
    ...prompts.flatMap((tierPrompts, i) => tierPrompts.map(([title, brief]) => ({ title, brief, tier: i + 1 }))),
  ];
  return entries.map(({ title, brief, tier }, i) => {
    const itemId = slotId(i + 1);
    const size = 3 * tier + 3;
    const steps = 4 * tier;
    const level = ['starter', 'standard', 'showcase'][tier - 1];
    const quality = {
      min_side: 2, min_area: [4, 8, 12][tier - 1], min_edges: [8, 18, 30][tier - 1],
      min_variation: [10, 14, 16][tier - 1], min_demos: [2, 2, 3][tier - 1], min_distance: [12, 15, 18][tier - 1],
    };
    const needs = [
      `Teach one rule in three worked pairs and give the player a fresh fourth input.`,
      `Give each input two axes of at least 2 cells and at least ${quality.min_area} cells in total.`,
      `Show at least ${quality.min_edges} unlike horizontal or vertical neighbours across the three worked inputs.`,
      `Use ${tier} or more essential operation kinds and demonstrate each step in at least ${quality.min_demos} worked pairs.`,
      `Stay within ${size} × ${size} throughout and use at most ${steps} steps.`,
      `Vary the four input layouts by at least ${quality.min_variation}% even after turning or mirroring them.`,
      `Reach at least ${quality.min_distance}% teaching-grid distance from every neighbour.`,
    ];
    const minutes = [7, 16, 28][tier - 1];
    const why = [
      'Design four small grids and check that their landmarks make the change visible.',
      'Choose clues that distinguish the combined operations and check the intermediate grids.',
      'Arrange three interacting operations so all three examples need each step, then verify the held-out scene.',
    ][tier - 1];
    return {
      item_id: itemId, title, brief: `${brief} Build a ${level} lesson with at least ${quality.min_edges} visible colour boundaries across the worked inputs.`,
      acceptance: `Add only riddles/${itemId}.json. ${needs.join(' ')} Pass the base checker and all format checks.`,
      points: [1, 3, 6][tier - 1], slot_path: `riddles/${itemId}.json`, check_kind: 'auto', depends_on: [],
      spec: { max_width: size, max_height: size, max_steps: steps, min_kinds: tier, quality },
      detail: { summary: i < 3 ? brief : `${brief} ${readingNotes[i - 3]}`, tier: level, effort: { minutes, model: ['light', 'standard', 'heavy'][tier - 1], why },
        preview: `thumbs/slot-${itemId}.svg`, needs },
    };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = new URL('../../desk/items/', import.meta.url);
  mkdirSync(directory, { recursive: true });
  for (const item of makeItems()) {
    writeFileSync(new URL(item.item_id + '.json', directory), JSON.stringify(item, null, 2) + '\n');
  }
}
