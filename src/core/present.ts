// Whether a project is still where it was. A window whose folder was deleted or renamed stays open on a
// path that is gone, and the recent list keeps such paths too.
import { fileURLToPath } from 'url';
import { exists, isUnder } from './paths';
import type { ProjectUri } from './types';

/** The local path of `uri`; null for a remote project (ssh, WSL, a container) or one that does not parse. */
function localPath(uri: ProjectUri): string | null {
  try {
    const url = new URL(uri);
    return url.protocol === 'file:' ? fileURLToPath(url) : null;
  } catch {
    return null;
  }
}

/** Whether the project at `uri` is still there. A remote one cannot be checked from here, so it counts as there. */
export async function isThere(uri: ProjectUri): Promise<boolean> {
  const p = localPath(uri);
  return p === null ? true : exists(p);
}

interface PresentArgs {
  /** Folders whose projects are left out, such as the Trash. */
  hidden?: readonly string[];
}

/** The projects of `uris` that are still there, in the same order; those in a `hidden` folder are left out too. */
export async function present(uris: readonly ProjectUri[], { hidden = [] }: PresentArgs = {}): Promise<ProjectUri[]> {
  const keep = (uri: ProjectUri): Promise<boolean> => {
    const p = localPath(uri);
    return p !== null && isUnder(p, hidden) ? Promise.resolve(false) : isThere(uri);
  };
  const kept = await Promise.all(uris.map(keep));
  return uris.filter((_, i) => kept[i]);
}
