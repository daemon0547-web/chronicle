import { Notice } from "obsidian";
import type FamilyTreePlugin from "./main";
import { noteLink } from "./service";
import { TreeView } from "./view/TreeView";

/**
 * The tree's most used actions as commands, so each can get a keyboard shortcut
 * in Settings → Hotkeys. They work in the family tree tab that is open; those
 * about one person act on the selected card (the last one clicked), or ask which
 * person when none is selected.
 */
export function registerTreeCommands(plugin: FamilyTreePlugin): void {
  const inTree = (id: string, name: string, run: (view: TreeView) => void): void => {
    plugin.addCommand({
      id,
      name,
      checkCallback: (checking) => {
        const view = plugin.app.workspace.getActiveViewOfType(TreeView);
        if (!view?.filePath) return false;
        if (!checking) run(view);
        return true;
      },
    });
  };
  const forPerson = (id: string, name: string, run: (treePath: string, personId: string, view: TreeView) => void): void =>
    inTree(id, name, (view) => view.withPerson((treePath, personId) => run(treePath, personId, view)));

  inTree("add-person", "Add person", (view) => view.addPerson());
  forPerson("add-parent", "Add parent to selected person", (tree, id) => void plugin.addRelative(tree, id, "parent"));
  forPerson("add-child", "Add child to selected person", (tree, id) => void plugin.addRelative(tree, id, "child"));
  forPerson("add-spouse", "Add spouse to selected person", (tree, id) => void plugin.addRelative(tree, id, "spouse"));
  forPerson("edit-person", "Edit selected person", (tree, id) => void plugin.openPerson({ filePath: tree, personId: id }));
  forPerson("open-person-note", "Open or create selected person's note", (tree, id) => void openOrCreateNote(plugin, tree, id));
  inTree("search-people", "Search people", (view) => view.focusSearch());
  inTree("fit-tree", "Fit tree on screen", (view) => view.fitTree());
  forPerson("focus-branch", "Focus on selected person's branch", (_tree, id, view) => view.focusBranch(id));
  inTree("show-whole-tree", "Show the whole tree", (view) => view.showWholeTree());
}

async function openOrCreateNote(plugin: FamilyTreePlugin, treePath: string, personId: string): Promise<void> {
  try {
    const person = (await plugin.readTree(treePath)).people.find((p) => p.id === personId);
    if (!person) return void new Notice("That person is not in this tree any more.");
    if (person.file) plugin.openNote(noteLink(person.note) || person.file, treePath);
    else await plugin.createPersonNote(treePath, personId);
  } catch (error) {
    new Notice((error as Error).message);
  }
}
