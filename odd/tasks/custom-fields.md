Objective: custom person fields (text or dropdown) defined per tree and as presets in settings, shown in a chosen tab of the person form.
Branch: none (folder is not a usable git repository). Delivery: local. Test runner: `npm test` (node:test via tests/run.mjs), `npm run build` (also copies the plugin to the vault).

## Specs

- S1. "allow the creation of custom fields, both per tree and in settings as presets that will extend to all trees." Tree fields are stored in the tree note's frontmatter (`custom-fields`); presets in the plugin settings. A tree sees presets + its own fields; a tree field with a preset's name replaces it in that tree (assumption A1).
- S2. "it allows to choose between tet and dropdown, create the options" — each field is `text` or `dropdown`; a dropdown has a list of options.
- S3. "where it'll show in the person modal" — each field names the person-form tab it appears in.
- S4 (assumption A2). Values are stored like hand-written properties: `- <name>: value` in the tree note, `<name>: value` in a person note's frontmatter. No new format; values already survive reading and writing. A dropdown value not among the options is still shown and kept.
- S5 (assumption A3). A field name cannot be empty, contain ":" or a line break, repeat another field of the same list, or be a property Chronicle already uses (born, occupation…).
- S6 (assumption A4). Deleting a field leaves saved values in the notes. Renaming a tree field moves that tree's values to the new name; renaming a preset does not move values.

## Tasks

- T1 [S1,S2,S4,S5] src/customFields.ts: definitions (read/write tree meta, validate, merge presets), values (get/set on a person); Create note moves custom values into note properties. Route: inline. Status: done (RED: module missing / Create-note test failing; GREEN: tests/custom-fields.test.ts 8 + 2 store tests, 164 pass)
- T2 [S3,S4] person form: custom fields in their tab, text box or dropdown; saved with the form. Route: inline. Status: done (RED: form test failing; GREEN: tests/fields.test.ts, 165 pass, build clean)
- T3 [S1,S2,S3,S5,S6] field editor modal; settings presets section; tree "Fields…" toolbar button and modal. Route: inline. Status: done (UI only, no runnable test; build clean, 165 pass; not yet tried in Obsidian)
- S7. "add custom fields to card contents, as well as the option to reorder them" — card ids `custom:<name>`; Card contents is one ordered list (photo stays under the name); presets listed in settings, tree fields switched on from the tree's Fields… popup.
- T4 [S7] cardFields ordered + custom ids, settings reorder arrows, tree "Show on cards". Route: inline. Status: done (RED: missing exports; GREEN: card-fields tests, 169 pass, build clean; not yet tried in Obsidian)

## Log

- L1 (2026-12-09) "we'll next allow the creation of custom fields, both per tree and in settings as presets that will extend to all trees. it allows to choose between tet and dropdown, create the options, where it'll show in the person modal"
- L2 (2026-12-09) Done: src/customFields.ts, form + PersonEditor custom fields per tab, CustomFieldModal + renderFieldList, settings presets section, TreeFieldsModal via toolbar "Fields…". No commits: folder is not a usable git repository. Next: user checks it in Obsidian; possible follow-ups: custom fields in Card contents, GEDCOM export of custom values.
- L3 (2026-12-09) "yes, add custom fields to card contents, as well as the option to reorder them"
