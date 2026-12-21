import * as vscode from 'vscode';
import * as path from 'path';
import { identify, renamedTo } from './core/rename';
import type { Identity } from './core/rename';
import { currentTarget } from './workspace';

const REOPEN = 'Reopen';

/**
 * Notices that this window's folder or `.code-workspace` file was renamed in its folder (VS Code stays on the old path,
 * which is gone), and offers to reopen the window under the new name.
 */
export class RenameFollower {
  private known: { readonly path: string; readonly identity: Identity } | null = null;
  /** The new path already offered, so a dismissed offer does not come back on every focus. */
  private offered: string | null = null;

  /** Takes note of what this window shows: at startup, and again when its folders change. */
  async remember(): Promise<void> {
    const target = currentTarget();
    const p = target?.scheme === 'file' ? target.fsPath : null;
    const identity = p ? await identify(p) : null;
    this.known = p && identity ? { path: p, identity } : null;
  }

  /** Run when the window gets focus: coming back from Finder is when a rename there shows. */
  async check(): Promise<void> {
    const known = this.known;
    if (!known) return;
    const to = await renamedTo(known.path, known.identity);
    if (!to || to === this.offered) return;
    this.offered = to;
    const answer = await vscode.window.showInformationMessage(
      `Go To Project: ${path.basename(known.path)} was renamed to ${path.basename(to)}. Reopen this window there?`,
      REOPEN
    );
    if (answer === REOPEN) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(to), { forceReuseWindow: true });
  }
}
