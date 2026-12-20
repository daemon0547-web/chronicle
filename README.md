# Chronicle

Interactive family trees for [Obsidian](https://obsidian.md). Each tree is a readable Markdown note, so your data stays in your vault as plain text. You don't need a separate note for every person.

> **Beta.** Chronicle is under active development (version 0.2.0). Back up your vault before trying it on important data.

## Features

- **Trees as Markdown notes.** Edit people in a form or by hand in the note; both stay in sync.
- **Interactive tree view.** Pan, zoom, search, focus on one person's branch, and undo/redo edits.
- **Families stay together.** The tree grows upward from one person, so their father's family and mother's family keep to their own sides and lines cross as little as possible. The person is picked automatically (the one with the most known ancestors); to choose another, type a name under **Layout** in the settings.
- **Person editor.** Names, dates, life events, photos, notes and files, in a modal or in the right sidebar.
- **Click to see the family, double-click to edit.** Clicking a card lights up their parents, brothers and sisters, children and partners, and fades the rest; it clears after a few seconds. Double-click a card, press Enter on the selected one, or choose Edit in its menu to open the person.
- **Quick menu on every card.** Right-click a card to add a parent, child or spouse, create or open the person's note, or ask how they are related to someone else.
- **Tree info panel.** A right-sidebar panel with numbers about the open tree (people, generations, couples, birth years, average lifespan, common surnames) and the answers to relationship questions.
- **Relationship calculator.** Works out relations such as "great-aunt", "2nd cousin once removed" or "mother-in-law" between any two people.
- **Mask living people.** For sharing screenshots: anyone without a death date is shown as "Living Smith" with only their birth year, and their photo and details are hidden. Nothing in your files changes.
- **Groups, custom fields and card contents.** Colour people by group, add your own fields, and choose what each card shows, including a line naming the person's parents.
- **Cross-tree links.** Link a person to another tree.
- **GEDCOM import and export.**
- **Embeds.** Put a tree, or one branch of it, inside any note.

## Installation

### With BRAT (recommended while in beta)

[BRAT](https://github.com/TfTHacker/obsidian42-brat) installs and updates beta plugins straight from GitHub.

1. In Obsidian, open **Settings → Community plugins**, install **BRAT** and enable it.
2. Open the command palette and run **BRAT: Add a beta plugin for testing**.
3. Paste this repository address: `daemon0547-web/chronicle`
4. Choose **Add plugin**, then enable **Chronicle** in **Settings → Community plugins**.

BRAT installs the latest GitHub release, so it needs a release that has `main.js`, `manifest.json` and `styles.css` attached.

### Manually

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/daemon0547-web/chronicle/releases/latest).
2. In your vault, create the folder `.obsidian/plugins/chronicle/` (the folder name must be exactly `chronicle`).
3. Copy the three files into it.
4. Restart Obsidian, or reload the plugins list, then enable **Chronicle** in **Settings → Community plugins**.

## Getting started

1. Run the command **Open family tree**, or create a new tree from the tree tab's toolbar.
2. Add the first person, then right-click their card to add parents, children and spouses.
3. To show a tree inside another note, add a code block like this:

   ````
   ```family-tree
   file: My Family
   ```
   ````

   To show only one branch, add `root: <person id>` and, optionally, `ancestors: <number>` and `descendants: <number>`. The tree tab's toolbar has a button that copies a ready-made block for you.

Most actions are also available as commands, so you can give them keyboard shortcuts in **Settings → Hotkeys**.

## Settings

Under **Settings → Chronicle** you can change where trees, pictures and person notes are stored, what cards show, custom fields, date formats, colours, where the person editor opens, whether the Tree info panel opens with a tree, and whether living people are masked.

## Development

You need [Node.js](https://nodejs.org).

```bash
npm install
npm test          # run the tests
npm run build     # type-check and build main.js
npm run dev       # rebuild whenever a file changes
```

To copy the built plugin into a vault automatically after every build, create a `deploy.local.json` file (it is ignored by git) in the project folder:

```json
{
  "pluginDir": "C:/path/to/your/vault/.obsidian/plugins/chronicle"
}
```

Then reload the plugin in Obsidian after each build.

## License

[MIT](LICENSE)
