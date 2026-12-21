// What the ⋮ menu of a project row offers, from facts about the row.

export type MenuAction = 'closeWindow' | 'moveUp' | 'moveDown' | 'pin' | 'unpin' | 'openHere' | 'addToWorkspace' | 'reveal' | 'copyPath' | 'removeFromRecent';

/** The list a row is in: Go To Project, the recent list, or the projects in a directory. */
export type ListKind = 'open' | 'recent' | 'directory';

export interface RowFacts {
  readonly list: ListKind;
  /** The project of this window. */
  readonly current: boolean;
  /** On this machine's disk, so the OS file manager can show it. */
  readonly local: boolean;
  readonly workspaceFile: boolean;
  /** Already a folder of this window. */
  readonly inWorkspace: boolean;
  /** On the same machine as this window's folders (or this window has none), so it can be added to them. */
  readonly sameHost: boolean;
  /** Where the row is among the pinned rows on screen; null when it is not pinned. */
  readonly pin: { readonly index: number; readonly count: number } | null;
}

export function menuActions(row: RowFacts): MenuAction[] {
  const actions: MenuAction[] = [];
  if (row.list === 'open') {
    actions.push('closeWindow');
    if (row.pin) {
      if (row.pin.index > 0) actions.push('moveUp');
      if (row.pin.index < row.pin.count - 1) actions.push('moveDown');
      actions.push('unpin');
    } else {
      actions.push('pin');
    }
  } else if (!row.current) {
    actions.push('openHere');
  }
  if (!row.current && !row.workspaceFile && !row.inWorkspace && row.sameHost) actions.push('addToWorkspace');
  if (row.local) actions.push('reveal');
  actions.push('copyPath');
  if (row.list === 'recent') actions.push('removeFromRecent');
  return actions;
}
