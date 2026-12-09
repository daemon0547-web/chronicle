# Person details in tabs

Objective: more information per person, edited in tabs in both the modal and the sidebar.
No valid git repository. Delivery: local only. Runner: `npm test`. Strategy: ask-on-risk.

## Specs

- S1: "i want to keep the modal and the sidebar editing, but add "tabs" within them with various fields you can fill. the names of each tab and the fields can be renamed to be more understandable"
- S2: tabs and fields as sent by the user:

```
**Core**
Name
Nickname / Aliases
Gender
Date of Birth
Date of Death (section living/deceased gets auto filled)
Image

**Additional info**
Birth Name / Maiden Name
Titles (Prefix/Suffix)
Place of Birth
Place of Death
Cause of Death

**Static Attributes**
Religion
Occupation
Education
Socioeconomic Status
Nationality / Ethnicity / Origin

**4. Physical / Worldbuilding**
Height
Weight
Race / Species (e.g., Human, Elf)

**5. Life Events (Dynamic Array with Date, Place, Description)**
Census
Migration (Immigration/Emigration)
Military Service
Medical / Illness
Engagement
Residence / Address

**6. End of Life**
Burial Date / Place
Funeral Details
```

- S3 (assumption): existing controls stay, in extra tabs Family, Notes & files, Card. Tree cards look the same.
- S4 (assumption): "Deceased" when any death or burial information is filled, otherwise "Living"; shown, not stored.
- S5: new information is saved in the tree note and survives reading, saving, deleting and hand editing.

## Tasks

- T1 (S2, S4, S5) fields, saving and reading, with tests. Route: inline. Status: done.
- T2 (S1, S2, S4) form state for the new fields, with tests. Route: inline. Status: done.
- T3 (S1-S3) tabbed editor and styles. Route: inline. Status: done.
- T4 build and browser check. Route: inline. Status: done.

## Log

- L1: "we'll expand the information supported by person. i want to keep the modal and the sidebar editing, but add "tabs" within them with various fields you can fill. the names of each tab and the fields can be renamed to be more understandable:" followed by a first list; asked about it, the user chose "I have more tabs first" and then sent the list in S2.
- L2 (2026-11-30): user sent the full tab and field list (S2).
- L3: 67/67 tests, type check and build pass; 3000-tree comparison (without now-known custom keys) identical; headless Chrome check of the editor with an Obsidian stand-in passed (11 checks, screenshot). Failing-test-first run was not observed for this feature. Not tried inside Obsidian. Risk: none (optional fields added).
- L4: existing hand-typed lines matching a new field (e.g. "- occupation: baker") are now read into that field.
