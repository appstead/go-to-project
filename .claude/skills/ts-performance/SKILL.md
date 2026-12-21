---
name: ts-performance
description: Use when writing or reviewing performance-sensitive TypeScript/Node.js code in this VS Code extension — activation, the heartbeat timer and the files windows share, building the quick pick lists (git branches, icons, directory listings), caching. For always-on type-safety rules (any/unknown, strict tsconfig, never-exhaustiveness), see `.claude/rules/typescript.md` — not repeated here.
---

# TypeScript Performance — VS Code Extension Hot-Paths

An extension runs inside the **extension host**, a Node process shared with every other extension in the window. A slow or blocking extension freezes the whole window, not one request. The bottlenecks here are:

- **Activation** — the extension activates on `onStartupFinished`; everything in `activate()` delays other extensions
- **The heartbeat** — every window reads and rewrites `windows.json` every 5 s for as long as it is open (`src/windows.ts`)
- **Opening a list** — the quick pick appears only once every row has its branch and icon (`src/items.ts`), and a directory can hold hundreds of projects (`src/core/directory.ts`)

Apply the patterns below only in these contexts. For ordinary command handlers and config code, readability trumps micro-optimisation. Measure before optimising.

---

## Keep Activation Cheap

`activate()` creates the storage folder, registers commands and listeners, starts the heartbeat, then returns. No directory scans, no git reads, no process spawns, no network.

- Defer work until a command runs. What must happen at startup is started with `void`, not awaited.
- `require()` a heavy module lazily inside the handler that needs it.

---

## Never Block the Extension Host

No `*Sync` I/O or `spawnSync` / `execFileSync` anywhere in the extension: every path is a command, a listener or a timer.

```typescript
// bad — blocks every extension in the window
const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8');

// good
const head = await fs.readFile(path.join(gitDir, 'HEAD'), 'utf8');
```

The branch is read from `.git/HEAD` rather than by running `git`: one small file read per row instead of one process. Keep it that way. If a process is ever needed, use async `execFile` with a timeout.

---

## Read Rows in Parallel

A list is as slow as its slowest row, not as the sum of them: read rows with `Promise.all`, never `await` in a loop. One unreadable project (a dead network mount, a deleted folder) costs its own branch, not the list: catch per row.

---

## Timers and Listeners

- The heartbeat does the least it can: read, stamp, write. Nothing that grows with the number of projects belongs in it.
- Do not add a second timer or poll where an event exists (`onDidChangeWindowState`, `onDidChangeWorkspaceFolders`, `onDidChangeConfiguration`).
- Every timer and listener is disposed with the extension (`context.subscriptions`).
- A watcher coalesces its events with a trailing debounce (100–300 ms): the storage folder is watched for `close.json` (`WindowRegistry.watchCloseRequests`, 150 ms), and every write there is a burst of events (the temp file, then the rename).

---

## Cache What Every Row Needs

Branches are cached by path for a few seconds (`BRANCH_TTL_MS` in `src/items.ts`), so going from one list to the next does not read them again. Icons are written once per initials and colour and reused. A cached value that could be stale for longer needs a file signature (`mtimeMs` + `size`), not a longer TTL.

---

## Map/Set over Dynamic Objects for Lookup Tables

If keys are frequently added and removed — use `Map`/`Set`, not `{ [key: string]: T }`. A plain object as a dictionary breaks hidden classes and is slower on key deletion, and keys like `__proto__` become a correctness hazard when the keys are window ids or file paths.

```typescript
// bad — for a table built and queried on every heartbeat
const registry: Record<string, WindowEntry> = {};

// good
const registry = new Map<WindowId, WindowEntry>();
```

---

## Not Relevant Here

These patterns do not pay off at this scale; do not add them:

- Streaming file reads — the files read here are a few hundred bytes
- Hidden-class tuning, classic loops instead of `.map()`/`.filter()`, allocation counting — the lists are tens to hundreds of rows
- Compiled validation schemas — a hand-written guard at the boundary is enough
