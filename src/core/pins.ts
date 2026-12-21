// The order of the Go To Project list: pinned projects first, in the order of `goToProject.pinned`.
import { previousFirst } from './state';
import type { ProjectUri } from './types';

interface ArrangeArgs {
  /** The project of the window focused before this one. */
  previous: ProjectUri | null;
  /** `goToProject.pinned`, in its order; a pinned project that is not open is not listed. */
  pinned: readonly ProjectUri[];
}

export interface Arranged {
  readonly order: ProjectUri[];
  /** The row Enter opens: the window you came from, even when pinned rows come before it. */
  readonly active: ProjectUri | null;
}

/** Open projects with the pinned ones first in their own order, then the one focused before this one, then the rest. */
export function arrange(open: readonly ProjectUri[], { previous, pinned }: ArrangeArgs): Arranged {
  const openSet = new Set(open);
  const pins = [...new Set(pinned)].filter((uri) => openSet.has(uri));
  const pinSet = new Set(pins);
  const order = [...pins, ...previousFirst(open.filter((uri) => !pinSet.has(uri)), previous)];
  return { order, active: previous && openSet.has(previous) ? previous : (order[0] ?? null) };
}

/** `pinned` with `uri` at the end; unchanged when it is pinned already. */
export const pin = (pinned: readonly ProjectUri[], uri: ProjectUri): ProjectUri[] => (pinned.includes(uri) ? [...pinned] : [...pinned, uri]);

export const unpin = (pinned: readonly ProjectUri[], uri: ProjectUri): ProjectUri[] => pinned.filter((u) => u !== uri);

interface MoveArgs {
  uri: ProjectUri;
  /** -1 moves it up the list, 1 down. */
  by: -1 | 1;
  /** The pinned projects on screen: a pinned project that is not open is stepped over. */
  shown: ReadonlySet<ProjectUri>;
}

/** `pinned` with `uri` swapped with the next shown pinned project above or below it; unchanged at either end. */
export function move(pinned: readonly ProjectUri[], { uri, by, shown }: MoveArgs): ProjectUri[] {
  const next = [...pinned];
  const from = next.indexOf(uri);
  if (from < 0) return next;
  let to = from + by;
  while (to >= 0 && to < next.length && !shown.has(next[to] as ProjectUri)) to += by;
  const other = next[to];
  if (other === undefined) return next;
  next[to] = uri;
  next[from] = other;
  return next;
}
