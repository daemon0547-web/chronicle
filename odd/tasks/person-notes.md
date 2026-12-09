Objective: "Create note" on the card ring turns a person into their own Markdown note, kept in sync with the tree both ways.
Branch: none (folder is not a git repository). Delivery: local. Test runner: `npm test` (node:test via tests/run.mjs), `npm run build`.

## Specs

- S1. The first card-ring action: "the first functionality it'll have is create a note per person."
- S2. "it should create a markdown note of the person with all their information either in yaml or md." Decision: all fields as YAML frontmatter; the person's free text (and any hand-written list lines and notes from the tree) as the note body. Nothing is lost.
- S3. "the tree markdown should be updated, so instead of having a header for the person it links to their note." The person's `## Heading` section leaves the tree note; the tree's frontmatter lists `person-notes: ["[[Note]]", …]`. Relatives' lines in the tree link to the note (`[[Note]]` instead of `[[#Heading]]`).
- S4. "the card in the tree automatically links to their note as a linked note." The card's name opens and previews the person note.
- S5. "make sure you add bidirectional linking." The note has `tree: "[[Tree]]"` plus links to relatives (their note, or `[[Tree#Heading]]`); the tree links to the note.
- S6. "If a person has a note in the vault, editing the person in the tree should update the note's frontmatter (and vice versa)." The note is the only copy of that person's data: saving the tree rewrites the note's frontmatter (only when changed); editing the frontmatter redraws the tree. Unknown frontmatter keys (tags, aliases…) are kept.
- S7 (assumption A1). If the person already has a linked note that exists, "Create note" turns that note into the person note: the frontmatter is added to it and its text is kept.
- S8 (assumption A2). New notes go to a "People" folder next to the tree; a setting can name another folder. Names never replace an existing file.
- S9 (assumption A3). Undo and redo cover the tree note and person notes together. A missing person note keeps its link in the tree and shows a warning.

## Tasks

- T1 [S2,S3,S5,S6,S9] markdown: read and write person notes; tree format with `person-notes`. Route: inline. Status: done (RED: missing exports personNoteLinks/serializePersonNote; GREEN: tests/person-notes.test.ts 8 tests)
- T2 [S6,S8,S9] store: read and write person notes with the tree, multi-file undo, notify the tree when a note changes. Route: inline. Status: done (RED: 13 failing in history/store tests; GREEN: 132 pass)
- T3 [S1,S4,S7,S8] "Create note" on the ring, plugin action, setting. Route: inline. Status: done (RED: ring test failing; GREEN: 133 pass, build clean)

## Log

- L1 (2026-12-04, user): "the first functionality it'll have is create a note per person. it should create a markdown note of the person with all their information either in yaml or md. the tree markdown should be updated, so instead of having a header for the person it links to their note. the card in the tree automatically links to their note as a linked note. make sure you add bidirectional linking. If a person has a note in the vault, editing the person in the tree should update the note's frontmatter (and vice versa)."
- L2: Route: inline for all tasks; there is no reason to start a writer (one connected behavior, no parallel units). Risk: item 1 (persisted format: tree notes gain `person-notes`, person notes are new files).
- L3: Undo history became multi-file (one step = tree note + person notes; a created note is removed on undo). The store owns it (`store.history`, `store.applyHistory`).
- L4: Verified with `npm test` (133 pass) and `npm run build` (clean). No independent verifier ran (no subagent was spawned); untested in a live Obsidian vault. Old trees without person notes are written exactly as before (the existing markdown format tests pass unchanged).
- L5 (2026-12-04, user): "spouses and anyone with additional details (marriage dates, adoption dates, etc) are not linked in the notes yaml, the lists property doesnt allow links + text in the same item"
- L6: Fix: in a person note, the relationship lists hold links only. Details go in `spouse details` (spouse, status, from, to, other) and `parent details` (parent, date). The old one-line form is still read. RED: 3 failing; GREEN: 135 pass, build clean.
- L7 (2026-12-04, user): "i don't think that's the answer, the formatting is still not showing correctly." Screenshot: Obsidian showed `spouse details` with an unknown-type icon and raw JSON.
- L8: Cause: Obsidian's Properties panel can't show lists of records (and `events` had the same problem). Fix: details go in the link's display text, `[[X|Name (divorced, from 1533)]]`, and an adoption date becomes `[[X|Name (1990)]]`. Events are one line each: `Type · date: … · place: …`. Both earlier forms are still read. A new test checks that every note property is a plain value or a list of plain values. GREEN: 138 pass, build clean.
