# Designing a Grid Riddles lesson

A player gets three worked pairs and an empty answer board for the fourth. Give each pair a job. In *Against one wall*, a gap between two beads closes in the first scene. The second scene places two beads next to each other and leaves them in their original order. An empty row in the third scene shows that beads stay in their own row. [Passing starter file](../test/fixtures/q008.json)

| Slot requirement | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Points | 1 | 3 | 6 |
| Largest grid or intermediate, each side | 6 | 9 | 12 |
| Maximum steps | 4 | 8 | 12 |
| Essential operation kinds | 1 | 2 | 3 |
| Shortest side of each of the four inputs | 2 | 2 | 2 |
| Minimum cells in each input | 4 | 8 | 12 |
| Colour boundaries across the three worked inputs | 8 | 18 | 30 |
| Minimum layout distance between any two of the four inputs | 10% | 14% | 16% |
| Worked pairs that demonstrate **each** step | 2 | 2 | 3 |
| Minimum teaching-set distance from any accepted neighbour | 12% | 15% | 18% |

The last row uses the higher of your slot's and the neighbour's limits. The numbers live in each base work item's `spec`. Every earlier rule still applies, including the tests for a simpler explanation, exact copies and unused steps. [File and operation reference](FORMAT.md)

**Count the evidence.** A boundary is a horizontal or vertical contact between different digits. Count each contact once. Borders and diagonals earn zero. New colours alone add little if all four inputs share a layout. To count evidence for a step, omit it and replay the rest of the rule on each worked input. A different result or an undefined replay demonstrates the step. At showcase level, every worked pair must demonstrate every step.

**Compare the layouts.** Each cell records two facts, one for its right neighbour and one for the cell below. Each neighbour can have the same colour, another colour or lie beyond the grid. Align two grids at their top-left corners. Each difference in those facts costs one, and a cell outside their overlap costs two. Divide by twice the number of cells in their union. Identical boundaries score zero even after a palette change. For two inputs within a lesson, keep the smallest distance across all eight turns and reflections.

For two lessons, compare both input and output of each worked pair. Average the six grid distances, giving each picture the same weight. Try the eight joint orientations and six orders of worked pairs and keep the lowest mean. The title, answer and written program cannot raise this score. On a distance rejection, the checker names the neighbour and gives both percentages. Change the spatial evidence in the worked scenes.

## Studies to inspect

| Tier | Passing lesson | Rejected lesson |
| --- | --- | --- |
| Starter | Four rectangular bead trays retain colour order while gaps migrate to one edge. The worked inputs have 34 boundaries. [Study](../test/fixtures/q008.json) | The first tray is a single strip. Its shortest side is 1 and the floor is 2. [File](../test/fixtures/lazy-q008.json) |
| Standard | Move the frame markers between scenes before turning the cropped postcards. The three crops have distinct proportions. [Study](../test/fixtures/q014.json) | The worked pairs still teach the rule, but the held-out postcard has 6 cells. It needs 8. [File](../test/fixtures/lazy-q014.json) |
| Showcase | Crop a marked frame, settle the remaining beads, then change the ink of selected beads. All three steps matter in all three scenes. [Study](../test/fixtures/q024.json) | The last scene omits the colour the final step acts on. Only 2 pairs teach the tint and the slot needs 3. [File](../test/fixtures/lazy-q024.json) |

## Check a draft locally

Save the piece at the open item's slot path and run the first command below with your ID. To try the showcase study directly, use the second command. The checker reports the first shortfall and its target. A successful verdict begins with `ACCEPTED`.

```sh
node tools/desk-check/local.mjs riddles/q008.json
node tools/desk-check/riddle.mjs test/fixtures/q024.json
```

Each submission is bounded at 4,096 bytes, four inputs, three worked outputs, 12 operations and 144 cells per grid. Counting boundaries scans at most 432 input cells and two contacts per cell. Step evidence requires at most 36 omitted-step replays under the existing 4,000,000-unit interpreter and exact-copy budget. The layout check uses at most 6 input pairs × 8 views × 144 cells. Per neighbour the teaching-set check visits at most 8 views × 9 pair alignments × 2 grids × 144 cells with two comparisons per cell, then adds three distances for each of 48 possible matchings. There are at most 33 legal slot names.

CI takes the slot limits and comparison pieces from the trusted base checkout. The catalogue reads the base project's [historical record](../desk/legacy.json). Only the exact recorded bytes get their original admission during publication. They still supply comparison grids to every new submission. A reopened slot uses its current requirements.

**Your name beside a playable grid riddle.** Readers see your public handle next to the accepted riddle where they paint and check their answer. The credit stays with that riddle and appears on your contributor page.
