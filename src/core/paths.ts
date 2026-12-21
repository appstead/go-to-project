import { promises as fs } from 'fs';
import * as path from 'path';

export function tildify(location: string, home: string): string {
  return location.startsWith(home + path.sep) ? `~${location.slice(home.length)}` : location;
}

/** `~` and `~/…` to the home folder; anything else is resolved as is. */
export function untildify(location: string, home: string): string {
  if (location === '~') return home;
  if (location.startsWith('~/') || location.startsWith(`~${path.sep}`)) return path.join(home, location.slice(2));
  return path.resolve(location);
}

/** Whether `location` is a URI (`file:///…`, `vscode-remote://…`) rather than a path; a Windows drive (`C:\`) is a path. */
export const isUriString = (location: string): boolean => /^[a-z][a-z0-9+.-]+:\/\//i.test(location);

/** A list setting of folders or projects (`goToProject.directories`, `goToProject.pinned`) as written: the non-empty strings, trimmed, in order. */
export function parseLocations(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim());
}

export function isUnder(p: string, dirs: readonly string[]): boolean {
  return dirs.some((dir) => p === dir || p.startsWith(dir + path.sep));
}

/** Whether `p` is still there: false once the folder or file was deleted or renamed. */
export const exists = (p: string): Promise<boolean> =>
  fs.access(p).then(
    () => true,
    () => false
  );
