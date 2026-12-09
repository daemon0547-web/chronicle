Objective: link people across trees; each tree shows the other tree's person as a faded "guest" card with a corner link to their own tree.
Branch: none (folder is not a usable git repository). Delivery: local. Test runner: `npm test`, `npm run build` (copies the plugin to the vault).

## Specs

- S1. "add a button limilar to "Link existing" but for other trees." In the person form's Parents, Spouses and Children sections: pick a tree, then a person in it.
- S2. "the card from people from other trees should be slightly less opaque to show that they dont belong in the tree"
- S3. "with a link in one of the corners to go to that person's tree, focused on their card."
- S4. "both trees should reflect the relation, so in persons B tree it should show Person A the same way"
- S5 (assumption A1). Storage: the relation is written once, on the side that holds it in this format (the child's `parents`, a spouse line), as a link to the other tree's person: `[[Tree B#Ben]]` or `[[People/Ben]]` for a person with their own note. Both trees list each other in a `linked-trees` property. Spouse lines may be written on both sides.
- S6 (assumption A2). A guest card shows only the linked person (not their relatives). Clicking it opens their form in their own tree. Relations to guests can be unlinked or added from either tree; the change is written to the file that holds it.
- S7 (assumption A3). Undo is per tree: undoing in one tree does not undo a write it caused in the other.

## Tasks

- T1 [S5] markdown/types: foreign refs stay as written when parsing (option `isForeign`); guests and mirrored spouse entries are never written; links to guests are written in brackets. Route: inline. Status: done (RED: 3 failing in tests/cross-tree.test.ts; GREEN: 173 pass; foreign links keep brackets via foreignRefs)
- T2 [S4,S5,S6] store: read linked trees, add guests both ways, write guest relation changes through to their tree, `linkAcross`. Route: inline. Status: done (RED: 9 failing store tests; GREEN: 184 pass, tsc clean)
- T3 [S2,S3,S6] cards: faded guest card with a corner button opening their tree focused on them; clicking opens their form in their tree. Route: inline. Status: done (RED: guest card test failing; GREEN: 185 pass; corner link opens tree focused, card opens form in own tree; GEDCOM export leaves guests out)
- T4 [S1] person form: "Link from another tree" button and tree picker. Route: inline. Status: done (UI only, no runnable test; tsc clean)
- T5 [S4] a change in one tree redraws the trees linked to it. Route: inline. Status: done (test written after the code (no RED seen); 186 pass, build clean)

## Log

- L1 (2026-12-09) "now i want the option to link people in different trees. add a button limilar to "Link existing" but for other trees. the card from people from other trees should be slightly less opaque to show that they dont belong in the tree, with a link in one of the corners to go to that person's tree, focused on their card. both trees should reflect the relation, so in persons B tree it should show Person A the same way"
- L2 (2026-12-09) All tasks done; Risk: item 1 (a save can rewrite another tree's note). Independent verifier requested. Not yet tried in Obsidian. Known gap: deleting a person in their own tree leaves the other tree's link to them dangling (kept as written, no fix-it button yet).
- L3 (2026-12-09) Verifier found D1 (second link into the same tree dropped), D2 (write into the other tree outside its queue lost its own change), D3 (delete left a dangling link), D4 (rename not written through). Fixed in src/store.ts: wanted lines computed in writeGuests, written via `later()` in the other tree's queue; update/linkAcross await `settle()`; `pointsInto` matches any link into the tree; snapshot via `guestWritten`. 5 regression tests added (RED 5 failing → GREEN 191 pass). Recheck: D1–D4 fixed. Open: undo is per tree, so undoing a link added from A leaves B's relation line in place. Not tried in Obsidian yet; not committed.
