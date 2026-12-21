import { promises as fs, watch } from 'fs';
import * as path from 'path';
import { isThere, present } from './core/present';
import { beat, focused, isAskedToClose, lastProject, openProjects, parseCloseRequests, parseFocus, parseRegistry, serializeCloseRequests, serializeRegistry, withCloseRequest } from './core/state';
import type { Focus } from './core/state';
import type { ProjectUri, WindowId } from './core/types';

/** Coalesces the burst of events one write makes (the temp file, then the rename). */
const WATCH_DEBOUNCE_MS = 150;

interface WindowRegistryArgs {
  /** The extension's global storage dir, which every window shares. */
  dir: string;
  windowId: WindowId;
  now?: () => number;
}

/** Which projects are open in which window and which was focused last, in files every window reads and writes. */
export class WindowRegistry {
  private readonly registryFile: string;
  private readonly focusFile: string;
  private readonly closeFile: string;
  private readonly dir: string;
  private readonly windowId: WindowId;
  private readonly now: () => number;
  /** A request to close this project from before this window started was for a window gone since. */
  private readonly startedAt: number;
  private writes = 0;

  constructor({ dir, windowId, now = Date.now }: WindowRegistryArgs) {
    this.registryFile = path.join(dir, 'windows.json');
    this.focusFile = path.join(dir, 'focus.json');
    this.closeFile = path.join(dir, 'close.json');
    this.dir = dir;
    this.windowId = windowId;
    this.now = now;
    this.startedAt = now();
  }

  /** Says this window is alive and shows `own`, and drops windows that stopped saying so. */
  async heartbeat(own: ProjectUri | null): Promise<void> {
    const registry = parseRegistry(await this.read(this.registryFile));
    await this.write(this.registryFile, serializeRegistry(beat(registry, { windowId: this.windowId, uri: own, now: this.now() })));
  }

  async focus(own: ProjectUri): Promise<void> {
    const next = focused(await this.focusState(), own);
    if (next) await this.write(this.focusFile, next);
  }

  async focusState(): Promise<Focus> {
    return parseFocus(await this.read(this.focusFile));
  }

  /** The project focused before this one. It does not look at the disk, so the heartbeat can ask it every few seconds. */
  async last(own: ProjectUri | null): Promise<ProjectUri | null> {
    return lastProject(await this.focusState(), own);
  }

  /** The project to jump back to: `last`, unless its folder was deleted or renamed since. */
  async lastThere(own: ProjectUri | null): Promise<ProjectUri | null> {
    const last = await this.last(own);
    return last && (await isThere(last)) ? last : null;
  }

  /** Projects open in a live window whose folder is still there; a window whose folder was deleted or renamed is left out. */
  async open(own: ProjectUri | null): Promise<ProjectUri[]> {
    const registry = parseRegistry(await this.read(this.registryFile));
    return present(openProjects(registry, { windowId: this.windowId, own, now: this.now() }));
  }

  /** Asks every window showing `uri` to close; each one hears it through `watchCloseRequests`. */
  async askToClose(uri: ProjectUri): Promise<void> {
    const requests = parseCloseRequests(await this.read(this.closeFile));
    await this.write(this.closeFile, serializeCloseRequests(withCloseRequest(requests, { uri, now: this.now() })));
  }

  /** Whether another window asked this one, showing `own`, to close since it started. */
  async askedToClose(own: ProjectUri | null): Promise<boolean> {
    if (!own) return false;
    return isAskedToClose(parseCloseRequests(await this.read(this.closeFile)), { own, since: this.startedAt, now: this.now() });
  }

  /** Calls `onRequest` when any window writes a close request; check `askedToClose` to see whether it is for this one. */
  watchCloseRequests(onRequest: () => void): { dispose(): void } {
    const file = path.basename(this.closeFile);
    let timer: NodeJS.Timeout | undefined;
    // The folder is watched, not the file: the file is replaced on every write, and may not be there yet.
    const watcher = watch(this.dir, (_event, name) => {
      if (name !== file) return;
      clearTimeout(timer);
      timer = setTimeout(onRequest, WATCH_DEBOUNCE_MS);
    });
    // The storage folder going away ends the watch; it must not end the extension host with an unhandled error.
    watcher.on('error', () => watcher.close());
    return {
      dispose: () => {
        clearTimeout(timer);
        watcher.close();
      },
    };
  }

  async leave(): Promise<void> {
    const registry = parseRegistry(await this.read(this.registryFile));
    registry.delete(this.windowId);
    await this.write(this.registryFile, serializeRegistry(registry));
  }

  private async read(file: string): Promise<unknown> {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch {
      return undefined;
    }
  }

  // Written to a temp file first, so another window never reads half a file.
  private async write(file: string, data: unknown): Promise<void> {
    const tmp = `${file}.${this.windowId}.${++this.writes}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(data));
      await fs.rename(tmp, file);
    } catch {
      // best effort; another window may be writing
    }
  }
}
