import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import { DIRECTORY_SLOTS, projectsIn } from './core/directory';
import { menuActions } from './core/menu';
import type { ListKind, MenuAction, RowFacts } from './core/menu';
import { tildify, untildify } from './core/paths';
import { arrange, move, pin, unpin } from './core/pins';
import { present } from './core/present';
import { parseRecent } from './core/recent';
import type { ProjectUri } from './core/types';
import { currentTarget, ownProject, pinnedProjects, projectUri, setPinned, settings } from './workspace';
import type { ProjectItem, ProjectItems } from './items';
import type { WindowRegistry } from './windows';

const RECENT_KEY = process.platform === 'darwin' ? '⌥⌘E' : 'Ctrl+Alt+E';
const PLACEHOLDER = 'Type a project name, branch or path';
const HOME = os.homedir();
const ADD_DIRECTORY = 'Add Directory';
/** The `when` of the key that opens the ⋮ menu of the active row (package.json). */
const PICKING = 'goToProject.picking';
const REVEAL = process.platform === 'darwin' ? 'Reveal in Finder' : process.platform === 'win32' ? 'Reveal in File Explorer' : 'Open Containing Folder';

// Recent entries that cannot be (or should not be) opened: deleted folders, the Trash, temp folders.
const HIDDEN = [path.join(os.homedir(), '.Trash'), os.tmpdir(), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders'];

interface RecentListItem extends vscode.QuickPickItem {
  readonly action: 'recent';
}
interface SeparatorItem extends vscode.QuickPickItem {
  readonly action: 'separator';
}
type OpenWindowsItem = ProjectItem | RecentListItem | SeparatorItem;

interface OpenWindows {
  readonly items: OpenWindowsItem[];
  /** The row of the window you came from, which Enter opens. */
  readonly active: OpenWindowsItem | undefined;
  /** The pinned projects on screen, in their order. */
  readonly pins: ProjectUri[];
}

interface MenuItem extends vscode.QuickPickItem {
  readonly action: MenuAction;
}

interface MenuContext {
  list: ListKind;
  /** The pinned projects on screen, in their order (Go To Project only). */
  pins?: readonly ProjectUri[];
  /** Projects whose windows were asked to close while the list was open, left out until they are gone (Go To Project only). */
  closing?: Set<ProjectUri>;
}

/** 'back' shows the list again (Escape, or an action that changed it); 'done' when the action took over. */
type MenuResult = 'back' | 'done';

interface PickArgs<T extends vscode.QuickPickItem> {
  title: string;
  placeholder: string;
  value?: string;
  /** The row to start on; the first one when not given. */
  active?: T | undefined;
}

interface Picked<T extends vscode.QuickPickItem> {
  readonly item: T | undefined;
  /** What was typed. */
  readonly value: string;
  /** The row's ⋮ was pressed (or its key), not Enter. */
  readonly menu: boolean;
}

/** Opens the ⋮ menu of the active row of the list on screen; set while a list with ⋮ buttons is shown. */
let openActiveMenu: (() => void) | undefined;

/** Resolves to the picked item, what was typed and whether its ⋮ was pressed, or undefined when dismissed. */
function pick<T extends vscode.QuickPickItem>(items: readonly T[], { title, placeholder, value = '', active }: PickArgs<T>): Promise<Picked<T> | undefined> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<T>();
    qp.title = title;
    qp.placeholder = placeholder;
    qp.value = value;
    qp.items = items;
    if (active) qp.activeItems = [active];
    qp.matchOnDescription = true;
    qp.matchOnDetail = true;
    const hasMenu = items.some((item) => item.buttons?.length);
    const menuOfActive = (): void => {
      const item = qp.activeItems[0];
      if (item?.buttons?.length) finish({ item, value: qp.value, menu: true });
    };
    let done = false;
    const finish = (r: Picked<T> | undefined): void => {
      if (done) return;
      done = true;
      if (hasMenu) {
        if (openActiveMenu === menuOfActive) openActiveMenu = undefined;
        void vscode.commands.executeCommand('setContext', PICKING, false);
      }
      resolve(r);
      qp.dispose();
    };
    qp.onDidAccept(() => finish({ item: qp.selectedItems[0], value: qp.value, menu: false }));
    qp.onDidTriggerItemButton((e) => finish({ item: e.item, value: qp.value, menu: true }));
    qp.onDidHide(() => finish(undefined));
    if (hasMenu) {
      openActiveMenu = menuOfActive;
      void vscode.commands.executeCommand('setContext', PICKING, true);
    }
    qp.show();
  });
}

function menuItem(action: MenuAction, row: ProjectItem): MenuItem {
  const item = (label: string, icon: string): MenuItem => ({ action, label, iconPath: new vscode.ThemeIcon(icon) });
  switch (action) {
    case 'closeWindow':
      return item(row.current ? 'Close This Window' : 'Close Window', 'close');
    case 'moveUp':
      return item('Move Up', 'arrow-up');
    case 'moveDown':
      return item('Move Down', 'arrow-down');
    case 'pin':
      return item('Pin to Top', 'pin');
    case 'unpin':
      return item('Unpin', 'pinned');
    case 'openHere':
      return item('Open in This Window', 'window');
    case 'addToWorkspace':
      return item('Add Folder to This Workspace', 'root-folder');
    case 'reveal':
      return item(REVEAL, 'folder-opened');
    case 'copyPath':
      return item('Copy Path', 'copy');
    case 'removeFromRecent':
      return item('Remove from Recent', 'remove');
    default: {
      const unknownAction: never = action;
      return unknownAction;
    }
  }
}

// VS Code focuses the existing window when the target is already open there; otherwise it opens a new
// window. Without forceNewWindow it falls back to `window.openFoldersInNewWindow`, which by default
// replaces the current window.
async function openTarget(uri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand('vscode.openFolder', uri, {
    forceNewWindow: true,
    forceReuseWindow: false,
    noRecentEntry: false,
  });
}

// `_workbench.getRecentlyOpened` is internal (there is no public API for the recent list): null when it is gone.
async function recentUris(): Promise<vscode.Uri[] | null> {
  try {
    return parseRecent(await vscode.commands.executeCommand<unknown>('_workbench.getRecentlyOpened'))?.map((parts) => vscode.Uri.from(parts)) ?? null;
  } catch {
    return null;
  }
}

export class Commands {
  constructor(
    private readonly windows: WindowRegistry,
    private readonly items: ProjectItems
  ) {}

  async open(): Promise<void> {
    const closing = new Set<ProjectUri>();
    let value = '';
    for (;;) {
      const { items, active, pins } = await this.openItems(closing);
      const r = await pick(items, { title: 'Open Project Windows', placeholder: PLACEHOLDER, value, active });
      const item = r?.item;
      if (!r || !item) return;
      value = r.value;
      switch (item.action) {
        case 'recent':
          return this.recent(r.value);
        case 'project':
          if (r.menu) {
            if ((await this.menu(item, { list: 'open', pins, closing })) === 'back') continue;
            return;
          }
          if (!item.current) await openTarget(item.uri);
          return;
        case 'separator':
          return;
        default: {
          const unknownItem: never = item;
          return unknownItem;
        }
      }
    }
  }

  async recent(typed = ''): Promise<void> {
    let value = typed;
    for (;;) {
      const items = await this.recentItems();
      if (!items) {
        // This VS Code does not hand out the recent list: its own picker still works.
        await vscode.commands.executeCommand('workbench.action.openRecent');
        return;
      }
      if (!items.length) {
        vscode.window.showInformationMessage('Go To Project: no recent projects.');
        return;
      }
      const r = await pick(items, { title: 'Recent Projects', placeholder: PLACEHOLDER, value });
      if (!r?.item) return;
      value = r.value;
      if (!r.menu) return openTarget(r.item.uri);
      if ((await this.menu(r.item, { list: 'recent' })) === 'done') return;
    }
  }

  async last(): Promise<void> {
    const last = await this.windows.lastThere(ownProject());
    if (!last) {
      vscode.window.showInformationMessage('Go To Project: no previous project yet.');
      return;
    }
    await openTarget(vscode.Uri.parse(last));
  }

  /** Projects inside the folder open in this window (the first one of a multi-root workspace). */
  async currentDirectory(): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (folder?.scheme !== 'file') {
      vscode.window.showInformationMessage('Go To Project: this window has no local folder open.');
      return;
    }
    return this.inDirectory(folder.fsPath);
  }

  /** Projects in the `slot`th entry of `goToProject.directories` (from 1). */
  async directory(slot: number): Promise<void> {
    const dir = settings().directories[slot - 1];
    if (dir) return this.inDirectory(untildify(dir, HOME));
    const answer = await vscode.window.showInformationMessage(`Go To Project: there is no directory ${slot} in goToProject.directories.`, ADD_DIRECTORY);
    if (answer === ADD_DIRECTORY) await this.addDirectory();
  }

  /** Appends a folder to `goToProject.directories`, then opens Keyboard Shortcuts at its command to give it a key. */
  async addDirectory(): Promise<void> {
    const { directories } = settings();
    if (directories.length >= DIRECTORY_SLOTS) {
      vscode.window.showWarningMessage(`Go To Project: ${DIRECTORY_SLOTS} directories is the most; remove one from goToProject.directories first.`);
      return;
    }
    const target = currentTarget();
    const picked = await vscode.window.showOpenDialog({
      title: 'Add a Projects Directory',
      openLabel: ADD_DIRECTORY,
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      ...(target?.scheme === 'file' ? { defaultUri: vscode.Uri.file(path.dirname(target.fsPath)) } : {}),
    });
    const dir = picked?.[0]?.fsPath;
    if (!dir) return;
    const shown = tildify(dir, HOME);
    const existing = directories.findIndex((d) => untildify(d, HOME) === dir);
    if (existing >= 0) {
      vscode.window.showInformationMessage(`Go To Project: ${shown} is already directory ${existing + 1}.`);
      return;
    }
    await vscode.workspace.getConfiguration('goToProject').update('directories', [...directories, shown], vscode.ConfigurationTarget.Global);
    const slot = directories.length + 1;
    await vscode.commands.executeCommand('workbench.action.openGlobalKeybindings', `goToProject.directory${slot}`);
    vscode.window.showInformationMessage(`Go To Project: ${shown} is directory ${slot}. Double-click "Go To Project in Directory ${slot}" to give it a key.`);
  }

  private async inDirectory(dir: string): Promise<void> {
    const shown = tildify(dir, HOME);
    let found: string[];
    try {
      found = await projectsIn(dir);
    } catch {
      vscode.window.showWarningMessage(`Go To Project: cannot read ${shown}.`);
      return;
    }
    if (!found.length) {
      vscode.window.showInformationMessage(`Go To Project: no projects in ${shown}.`);
      return;
    }
    const items = await this.items.list(found.map((f) => vscode.Uri.file(f)));
    let value = '';
    for (;;) {
      const r = await pick(items, { title: `Projects in ${shown}`, placeholder: PLACEHOLDER, value });
      if (!r?.item) return;
      value = r.value;
      if (!r.menu) {
        if (!r.item.current) await openTarget(r.item.uri);
        return;
      }
      if ((await this.menu(r.item, { list: 'directory' })) === 'done') return;
    }
  }

  /** Opens the ⋮ menu of the active row of the list on screen: the keyboard's way to the row's button. */
  projectActions(): void {
    openActiveMenu?.();
  }

  /** Closes this window when another one asked to. With unsaved changes it comes to the front first, so VS Code's prompt to save them is seen. */
  async answerCloseRequest(): Promise<void> {
    if (!(await this.windows.askedToClose(ownProject()))) return;
    const target = currentTarget();
    if (target && vscode.workspace.textDocuments.some((d) => d.isDirty)) await openTarget(target);
    await vscode.commands.executeCommand('workbench.action.closeWindow');
  }

  private async menu(row: ProjectItem, context: MenuContext): Promise<MenuResult> {
    const items = menuActions(this.facts(row, context)).map((action) => menuItem(action, row));
    const r = await pick(items, { title: row.label, placeholder: row.detail ?? '' });
    if (!r?.item) return 'back';
    return this.act(r.item.action, row, context);
  }

  private facts(row: ProjectItem, { list, pins = [] }: MenuContext): RowFacts {
    const uri = projectUri(row.uri);
    const here = currentTarget();
    const index = pins.indexOf(uri);
    return {
      list,
      current: row.current,
      local: row.uri.scheme === 'file',
      workspaceFile: row.uri.path.endsWith('.code-workspace'),
      inWorkspace: (vscode.workspace.workspaceFolders ?? []).some((f) => projectUri(f.uri) === uri),
      sameHost: !here || (here.scheme === row.uri.scheme && here.authority === row.uri.authority),
      pin: index >= 0 ? { index, count: pins.length } : null,
    };
  }

  private async act(action: MenuAction, row: ProjectItem, { pins = [], closing }: MenuContext): Promise<MenuResult> {
    const uri = projectUri(row.uri);
    switch (action) {
      case 'closeWindow':
        if (row.current) {
          await vscode.commands.executeCommand('workbench.action.closeWindow');
          return 'done';
        }
        await this.windows.askToClose(uri);
        closing?.add(uri);
        return 'back';
      case 'moveUp':
      case 'moveDown':
        await setPinned(move(pinnedProjects(), { uri, by: action === 'moveUp' ? -1 : 1, shown: new Set(pins) }));
        return 'back';
      case 'pin':
        await setPinned(pin(pinnedProjects(), uri));
        return 'back';
      case 'unpin':
        await setPinned(unpin(pinnedProjects(), uri));
        return 'back';
      case 'openHere':
        await vscode.commands.executeCommand('vscode.openFolder', row.uri, { forceReuseWindow: true });
        return 'done';
      case 'addToWorkspace':
        vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, { uri: row.uri });
        return 'done';
      case 'reveal':
        await vscode.commands.executeCommand('revealFileInOS', row.uri);
        return 'done';
      case 'copyPath':
        await vscode.env.clipboard.writeText(row.uri.scheme === 'file' ? row.uri.fsPath : row.uri.toString());
        vscode.window.setStatusBarMessage(`Go To Project: copied the path of ${row.label}`, 3000);
        return 'done';
      case 'removeFromRecent':
        await vscode.commands.executeCommand('vscode.removeFromRecentlyOpened', row.uri);
        return 'back';
      default: {
        const unknownAction: never = action;
        return unknownAction;
      }
    }
  }

  /**
   * Open windows: the pinned ones first, then the one focused before this one, which Enter opens even below pinned rows;
   * then a way to the recent list.
   */
  private async openItems(closing: ReadonlySet<ProjectUri>): Promise<OpenWindows> {
    const [open, { previous }] = await Promise.all([this.windows.open(ownProject()), this.windows.focusState()]);
    const pinned = pinnedProjects();
    const pinSet = new Set(pinned);
    const { order, active } = arrange(open.filter((u) => !closing.has(u)), { previous, pinned });
    const items: OpenWindowsItem[] = await this.items.list(order.map((u) => vscode.Uri.parse(u)), { pinned: pinSet });
    if (settings().includeRecent) {
      items.push({ action: 'separator', label: '', kind: vscode.QuickPickItemKind.Separator });
      // Shown whatever is typed, so a project that is not open is one Enter away.
      items.push({ action: 'recent', label: 'Recent projects…', iconPath: new vscode.ThemeIcon('history'), description: RECENT_KEY, alwaysShow: true });
    }
    return {
      items,
      active: items.find((item) => item.action === 'project' && projectUri(item.uri) === active),
      pins: order.filter((u) => pinSet.has(u)),
    };
  }

  private async recentItems(): Promise<ProjectItem[] | null> {
    const [open, recent] = await Promise.all([this.windows.open(ownProject()), recentUris()]);
    if (!recent) return null;
    const openSet = new Set(open);
    const candidates = recent.filter((u) => !openSet.has(projectUri(u)));
    const listed = new Set(await present(candidates.map(projectUri), { hidden: HIDDEN }));
    return this.items.list(candidates.filter((u) => listed.has(projectUri(u))));
  }
}
