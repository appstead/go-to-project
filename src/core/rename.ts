// Finding a folder (or `.code-workspace` file) again after it was renamed in its folder, say in Finder:
// a rename keeps the inode, so the entry next to the old name with the same one is the renamed project.
import { promises as fs } from 'fs';
import * as path from 'path';
import { exists } from './paths';

/** What stays the same when a folder or file is renamed. */
export interface Identity {
  readonly dev: number;
  readonly ino: number;
  /** Tells a new folder from the renamed one where the file system reuses inodes; 0 where it is not known. */
  readonly birthtimeMs: number;
}

/**
 * The identity of `p` itself, not of what a link points to: a link next to the project is not the project.
 * Null when `p` is not there.
 */
export async function identify(p: string): Promise<Identity | null> {
  try {
    const { dev, ino, birthtimeMs } = await fs.lstat(p);
    return { dev, ino, birthtimeMs };
  } catch {
    return null;
  }
}

const same = (a: Identity, b: Identity): boolean => a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;

/**
 * Where `p`, known as `was`, went when it was renamed within its folder. Null when `p` is still there, was deleted,
 * or was moved to another folder.
 */
export async function renamedTo(p: string, was: Identity): Promise<string | null> {
  if (await exists(p)) return null;
  const dir = path.dirname(p);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return null;
  }
  const candidates = names.map((name) => path.join(dir, name)).filter((c) => c !== p);
  const identities = await Promise.all(candidates.map(identify));
  const i = identities.findIndex((id) => id !== null && same(id, was));
  return candidates[i] ?? null;
}
