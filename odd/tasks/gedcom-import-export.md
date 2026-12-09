# GEDCOM import and export

Objective: import any GEDCOM file into a new tree without losing data, and export trees as standard GEDCOM 5.5.1.
No valid git repository. Delivery: local only (no commits possible). Runner: `npm test`. Strategy: ask-on-risk.

## Specs

- S1: "next is gedcom import and export. this is extremely important to the plugin so it needs to be well built."
- S2: "i'd rather have the options to import and export in the settings." Import and export live in a GEDCOM section of the plugin settings.
- S3: "add validation layers so nothing gets lost if theres a faulty value in the ged file." Faulty values are kept as written (or flagged) instead of dropped; broken lines, pointers, levels and encodings never stop the import.
- S4: "if there are values that the plugin cannot read and import, make a list of them so i can review." Every GEDCOM line not imported appears in an import report note, with its line number, the person or family it belongs to, and the reason.
- S5: "also standardize the values when exported so other gedcom readers can read the file perfectly." Export writes valid GEDCOM 5.5.1, UTF-8: standard dates, names, line lengths, escaping, HEAD/SUBM/TRLR.
- Assumption A1: an import creates a new tree note; it never merges into an existing tree.
- Assumption A2: export writes `<tree name>.ged` next to the tree note, asking before replacing an existing file.
- Assumption A3: a copy of the original .ged file is kept in the tree's assets folder.

## Tasks

- T1 (S3, S4) inline: GEDCOM reader: encodings (UTF-8/16, ANSEL, ANSI), lines, levels, CONT/CONC, with tests. Status: done; RED observed (module missing), 6 tests green.
- T2 (S1, S3, S4) inline: import mapping to the tree, validation, unread-value list, with tests. Status: done; RED observed, 10 tests green (incl. garbage and real-world file).
- T3 (S5) inline: export to GEDCOM 5.5.1 with standardized values and self-check, with tests. Status: done; RED observed, 6 tests green incl. export→import round trip.
- T4 (S2, S4) inline: settings section, report note, copy of original file. Status: done; build green, report covered by 1 test; settings and vault wiring not run inside Obsidian (needs a manual try).

Route evidence: one feature with shared mapping between import and export; no parallel writer reason, so inline.

## Log

- L1 (2026-12-03): "next is gedcom import and export. this is extremely important to the plugin so it needs to be well built. i'd rather have the options to import and export in the settings. add validation layers so nothing gets lost if theres a faulty value in the ged file. if there are values that the plugin cannot read and import, make a list of them so i can review. also standardize the values when exported so other gedcom readers can read the file perfectly"
- L2 (2026-12-03): Performance check with a synthetic 5,000-person, 2,500-generation file: import took 163 s (cycle check and id lookup searched the whole list per link). Fixed with id maps in the importer and per-person family maps in the export: import ~4.4 s, export with self-check ~5 s. Saving and reading the tree note of that size takes ~2.7 s in the existing code.
- L3 (2026-12-03): Report writer (T4) was written before its test; the test was added right after and passes. All 103 tests pass; `npm run build` clean. No git repository, so no work-unit commits. Engram mirror pending (not written this session).
- L4 (2026-12-03): Known limits: GEDCOM 5.5.1 has no "other" gender (written as U), no same-sex partner roles (first partner written as HUSB), no surname field in the tree (export splits the name, keeping particles like "van"). Groups, card colours and linked notes are not exported. Each is listed in the export's "what was adjusted" window when it applies.
