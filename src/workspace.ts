import * as vscode from 'vscode';
import * as os from 'os';
import { isUriString, parseLocations, tildify, untildify } from './core/paths';
import type { ProjectUri } from './core/types';

const HOME = os.homedir();

export const projectUri = (uri: vscode.Uri): ProjectUri => uri.toString() as ProjectUri;

/** This window's project: its `.code-workspace` file, else its first folder. */
export function currentTarget(): vscode.Uri | undefined {
  const { workspaceFile, workspaceFolders } = vscode.workspace;
  if (workspaceFile && workspaceFile.scheme !== 'untitled') return workspaceFile;
  return workspaceFolders?.[0]?.uri;
}

export function ownProject(): ProjectUri | null {
  const target = currentTarget();
  return target ? projectUri(target) : null;
}

export interface Settings {
  readonly includeRecent: boolean;
  readonly showBranch: boolean;
  /** `goToProject.directories` as written (`~` not expanded). */
  readonly directories: readonly string[];
  /** `goToProject.pinned` as written: paths (`~` not expanded) and URIs. */
  readonly pinned: readonly string[];
}

/** A setting of the wrong type falls back to its default from package.json (the flags are on, no directories, nothing pinned). */
export function settings(): Settings {
  const config = vscode.workspace.getConfiguration('goToProject');
  const flag = (key: 'includeRecent' | 'showBranch'): boolean => {
    const value: unknown = config.get(key);
    return typeof value === 'boolean' ? value : true;
  };
  return { includeRecent: flag('includeRecent'), showBranch: flag('showBranch'), directories: parseLocations(config.get('directories')), pinned: parseLocations(config.get('pinned')) };
}

/** `goToProject.pinned` as projects: a path is a local folder or `.code-workspace` file, a URI a remote one. */
export function pinnedProjects(): ProjectUri[] {
  return settings().pinned.map((location) => projectUri(isUriString(location) ? vscode.Uri.parse(location) : vscode.Uri.file(untildify(location, HOME))));
}

/** Writes `goToProject.pinned`: a local project as its path, under `~` when it is in the home folder, a remote one as its URI. */
export async function setPinned(uris: readonly ProjectUri[]): Promise<void> {
  const locations = uris.map((u) => {
    const uri = vscode.Uri.parse(u);
    return uri.scheme === 'file' ? tildify(uri.fsPath, HOME) : u;
  });
  await vscode.workspace.getConfiguration('goToProject').update('pinned', locations, vscode.ConfigurationTarget.Global);
}
