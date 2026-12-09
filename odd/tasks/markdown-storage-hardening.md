# Markdown tree storage hardening

Objective: find and patch storage, formatting and conflict issues in the Markdown tree format.
No valid git repository (backup lives in the session scratchpad). Delivery: local only. Runner: `npm test`.

## Specs

- S1: "run tests to identify any issues with storing information" - saving and re-reading a tree loses nothing.
- S2: "formatting" - hand-written and user text survives a read/save cycle.
- S3: "conflicts, etc" - duplicate ids, contradicting values and overlapping saves are handled and reported.
- S4: "patch them so we get a good base to continue working" - fixes come with tests; build passes.

## Tasks

- T1 (S4) test runner with an Obsidian stand-in. Route: inline. Status: done.
- T2 (S1-S3) failing tests, then fixes in markdown.ts / types.ts. Route: inline. Status: done.
- T3 (S1, S3) failing tests, then fixes in store.ts and save flows. Route: inline. Status: done (GroupsModal itself has no UI test).
- T4 (S4) build, independent verification, report. Route: inline + verifier. Status: partial (blockers fixed; two follow-ups open, see L7).

## Log

- L1: "i recently switched to storing family trees in markdown instead of json extension, so first i want you to run tests to identify any issues with storing information, formatting, conflicts, etc and patch them so we get a good base to continue working"
- L2 (2026-11-30): RED 29 of 34 tests failing before fixes; GREEN 36 of 36 after. Type check and build pass.
- L3: 3000 random trees written by the previous code are read and rewritten identically by the new code.
- L4: native review assessment unavailable (no valid git repository). Risk: item 1 (persisted note format).
- L5: original sources backed up in the session scratchpad, folder `original`.
- L6: independent verification found blockers B1 (removed data returned from kept lines) and B2 (repeated line replaced the used value). One correction batch; recheck confirms both fixed. 47/47 tests, build passes, 3000-tree comparison identical.
- L7: open follow-ups: (a) "- spouse: [[#B]], 1920, to 1930" no longer reads the start date; (b) indented notes under an unreadable spouse line are dropped on save; (c) kept lines may swap order once; (d) non-list groups are replaced when a group is created; (e) person editor saves do not use the update queue; (f) a ## heading inside notes is read as a person.
