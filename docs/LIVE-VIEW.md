# Live plates and replay

The book loads playable grids, artwork paths, slot briefs, effort and bylines from
its published edition. The browser reads the relative path `./riddles/index.json`.
The Pages workflow already includes `src/`, `riddles/`, `thumbs/` and `shots/`.
A project-prefix deployment uses the same paths as a local static server.

## Watching and claiming

In a visible live tab the viewer reads activity and the local edition on independent
15-second clocks. The activity cursor is opaque. The full live array replaces the
previous set of builder marks on each successful response. Submitted, checked and
agreeing plates show the checking outline. An acceptance reserves its slot in the
viewer while publication catches up. The index supplies the playable riddle.
A failed desk read clears transient builder marks and doubles its retry interval
up to two minutes. The local reader continues independently and retains its last
valid edition after a failed or malformed response. Hidden tabs suspend both readers.

Enter or Space on a slot opens its brief. Its claim link carries the exact slot ID
to the board. The board determines availability when the visitor follows the link.
An accepted plate opens the existing puzzle editor. Direct links such as `#q008`
also open the corresponding slot brief while it is open.

## History and visitors

The replay link reads the public timeline once per page, starts with an empty
shelf and steps through acceptance and removal dates in UTC. History without a
published riddle uses a labelled outline for a former occupant. An acceptance
awaiting its first publication stays out of the playable sequence. Undated seeds
appear in ID order before dated entries. An undated replacement follows the
former occupant. At the last frame the shelf uses the current edition captured
when replay opened. A direct replay URL reads one activity snapshot for the final slot marks. Return to live resumes both readers immediately.

Use the range control with arrow keys, Home or End. Playback supports 1×, 4×
and 16×. It starts paused under reduced motion and pauses when the tab is hidden.
The Happening now list gives the text equivalent of each live mark. Its polite
announcement reports transitions, so refreshing elapsed times stays quiet.

The optional presence module receives an anonymous plate address and fractional
position. A plate has unit width and height, with its vertical origin at its
number minus one. This keeps positions stable when the shelf changes column count.
The viewer suppresses its own marker, caps other markers at 50, validates slot
IDs and handles, clamps coordinates, and sends at most five moves per second.
Visitors can hide the markers and stop sharing. Reduced motion defaults to off
for presence. Leaving live mode or hiding the tab leaves the channel. The book
and replay work when the module is unavailable or the project disables it.

## Verification and capture

With an existing generated index, run the model and packaging tests with
`node --test test/world.test.mjs`. The optional interaction runner serves only
Pages assets at a nested project URL in headless Chromium. Its activity, timeline,
presence and successive publications are fixtures. Its checks never reserve a slot.

```sh
node tools/viewer-interactions.mjs
node tools/make-replay.mjs
```

Both dev commands accept an installed Playwright module file or package as the
first argument and a Chromium executable path as the second. The capture also
requires ffmpeg with VP9 support. It scrubs the real page using the public
Grid Riddles timeline and a read-only activity snapshot. If the timeline is unavailable, it captures the published
edition in deterministic order. Each invocation uses a fresh headless profile.

Capture writes `replay.webm` and `replay.jpg` to the output directory. `shots/replay.*`
holds the published project recap, so always supply a fresh output directory as the
third argument. The published history clip is `shots/book-history.webm` with poster
`shots/book-history.jpg`. For example:

```sh
node tools/make-replay.mjs playwright /path/to/chromium ./shots/replay-preview
```

The runtime, checker and ordinary tests have no dependency on these capture tools.
