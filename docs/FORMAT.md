# Grid Riddles format

Write one UTF-8 JSON file at the `slot_path` in your work item, such as
`riddles/q004.json`. Read `desk/items/q004.json` before designing the riddle.
The three worked examples teach a transformation. Players use it to paint the
answer to a fourth input.

## A small format illustration

```json
{
  "id": "q004",
  "title": "Double take",
  "examples": [
    { "input": ["10"], "output": ["1010"] },
    { "input": ["210"], "output": ["210210"] },
    { "input": ["2", "0"], "output": ["22", "00"] }
  ],
  "test": ["110"],
  "rule": [{ "op": "repeat", "across": "2", "down": "1" }]
}
```

The checker derives the test output `["110110"]`. The player sees the worked
examples and test input, plus the dimensions of the answer. The one-dimensional inputs make this illustration too small for admission. The [quality guide](QUALITY.md) includes a passing file for each tier.

## File fields

All five fields are required. Extra fields at any level are rejected.

| Field | Value |
| --- | --- |
| `id` | A string from `q001` to `q033`, matching the file name and work item. `q001`–`q003` are already filled. |
| `title` | 1–60 characters. Start with an ASCII letter or digit. Use only ASCII letters, digits, spaces, apostrophes, commas or hyphens. End without a space. |
| `examples` | Exactly three objects in display order. Each has exactly one `input` grid and one `output` grid. |
| `test` | One input grid. The answer is derived from the rule. |
| `rule` | An array of operation objects, applied in order, from 1 step to the item's `max_steps`. |

A grid is a nonempty array of equal-length, nonempty row strings. Each character
is a single colour digit from `0` to `9`. Row 1 is the top and column 1 the left.
Every digit, including `0`, is an ordinary colour. Only gravity gives its
specified background digit a special meaning.

The file is at most 4,096 bytes. JSON permits ordinary whitespace between
JSON elements. A byte-order mark, invalid UTF-8, NUL bytes, duplicate keys (including
escaped spellings of the same key), the keys `__proto__`, `prototype` and
`constructor`, and more than five levels of JSON containers are rejected.

## Operations

Each step must have exactly `op` and the parameters listed below. All scalar
parameters and all recolour pairs are JSON strings.

| Operation | Parameters and effect |
| --- | --- |
| `orient` | `kind` is `cw` (90° clockwise), `half` (180°), `ccw` (90° counterclockwise), `lr` (reverse each row), `tb` (reverse row order), `diag` (transpose so row and column swap), or `anti` (transpose and reverse both axes). Quarter turns and diagonal mirrors exchange width and height. |
| `recolour` | `map` is an array of 1–10 strings of exactly two digits, from then to. Each source digit must appear at most once and must differ from its destination. Unlisted colours stay unchanged. Replacements happen simultaneously. With `["12", "23"]`, an original `1` becomes `2`. Several sources may share a destination. |
| `crop` | `colour` is one digit. Keep the smallest axis-aligned rectangle containing every cell with that digit. Keep all cells inside it, in place relative to the rectangle. The colour must occur in the current grid. |
| `repeat` | `across` and `down` are whole-grid copy counts `"1"`, `"2"` or `"3"`, with at least one greater than one. Tile the current grid edge to edge with identical copies to make one larger grid. |
| `gravity` | `toward` is `up`, `right`, `down` or `left`. `background` is one digit. Pack all other cells to that edge independently in each row or column. Preserve their order along that line and fill the remaining spaces with the background. |

The language has no branching, loops or external references.

## Acceptance

1. The four input grids must differ from each other. At least two example
   outputs must differ. Across the three outputs, show at least two colours.
   The player already knows the dimensions, so a constant fill is a shortcut.
2. The single declared rule must produce each worked output exactly and must
   run successfully on the test input. Its test output must differ from the
   test input.
3. Every submitted grid and every result of an operation, including
   intermediate grids and the derived answer, must fit the base item's
   `max_width` and `max_height`. The item also sets `max_steps` and
   `min_kinds`. The checker enforces the following limits for the initial slots.

   | Items | Points | Max width and height | Max steps | Min operation kinds |
   | --- | --- | --- | --- | --- |
   | `q004`–`q013` | 1 | 6 | 4 | 1 |
   | `q014`–`q023` | 3 | 9 | 8 | 2 |
   | `q024`–`q033` | 6 | 12 | 12 | 3 |

4. A simple explanation must fail on at least one worked example. The checker
   tries identity, every turn and mirror, and each of those followed by a
   global recolour. For each orientation, one consistent map of original
   digit to result digit must fit all three pairs to count as a shortcut.
   This includes many-to-one recolours. For an item requiring two or more
   kinds, no single crop, repeat or gravity operation may fit all three
   outputs either. The checker also tries retaining only the steps of each
   subset of operation kinds, in their original order. A subset below the
   item minimum that still produces all three outputs disqualifies the rule.
   This checks specific simpler explanations. Finding the globally shortest
   equivalent program is outside the check.
5. Every declared step must matter on a worked example. For each step, the
   checker removes just that step and replays the worked examples. At least
   one replay must produce a different result or fail a format limit such as a
   missing crop colour or an oversized intermediate. A step demonstrated
   only by the test input is redundant. Within a recolour step, removing a
   single table entry that changes the test answer (or makes it undefined)
   must also change or invalidate at least one worked example. An unused
   table entry is allowed if removing it leaves the answer unchanged.
6. The three worked pairs must be original within the book. The checker
   compares them against all merged riddle files. It considers all eight
   ways to turn or mirror every grid **together**, any one consistent
   one-to-one renaming of all colour digits, and any permutation of the three
   pairs. Input and output roles are preserved. The title, test input and
   written rule are ignored for this comparison. A rewritten rule or a fresh
   test cannot be used to recycle the same teaching set. A crop or shift,
   separate orientations or colour maps per grid, and small edits are
   outside this exact equivalence. The additional distance check compares colour boundaries even after small edits.
7. Work is bounded by the file, grid, step and slot limits and by 4,000,000
   deterministic work units for the grid operations and copy comparison.
   A check that exhausts that budget rejects with “too large to verify.”

## Run the check

From the project folder, run the following on Node 22:

```sh
node tools/desk-check/local.mjs riddles/q004.json
```

The checker reads the work item and other riddles from the current local
checkout. In CI those paths come from the base branch. An accepted file prints an `ACCEPTED` line with its ID, dimensions, steps and colours.
The size is the maximum width and maximum height across the displayed grids.
A rejected file prints the first issue and exits with a nonzero status.

## Design a good riddle

Start with a transformation you can describe in one sentence. Use small,
asymmetric shapes and just a few colours. Give the three examples different
jobs. One can establish the core pattern, another can show orientation or
colour, and the last can rule out a tempting alternative. If you use several
operations, find examples where each changes the result. Give the test a fresh
configuration built from the same visual ideas.

Ask somebody to explain the rule using only the examples. The check proves
the declared rule agrees with the grids and defeats the listed shortcuts.
A reader still decides if the examples teach that rule clearly.
