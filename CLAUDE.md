# go-to-project

Go To Project: a VS Code extension that switches between open project windows with a searchable quick pick (names, git branches, paths), opens recent projects or the projects in a directory, and jumps back to the last project. One package, no runtime dependencies, no webview. What the user sees is described in `README.md`: keep it in step with the commands, keys and settings in `package.json`.

It moved here from the `github.com/yurii-bondar/vs-code-extensions` monorepo with its history and release tags.

| Path | What |
|---|---|
| `extension.ts` | only wires `activate()`: commands, the heartbeat timer, listeners, disposables |
| `src/commands.ts` | what each command does: the quick picks, opening a project, adding a directory |
| `src/items.ts` | the rows of a list: icon, name, git branch (cached for a few seconds), path |
| `src/windows.ts` | `WindowRegistry`: which project each window shows and which was focused last |
| `src/rename.ts` | `RenameFollower`: notices this window's folder was renamed next to where it was (same inode) and offers to reopen it there |
| `src/workspace.ts` | this window's project and the `goToProject.*` settings, narrowed |
| `src/core/` | pure logic with no `vscode` import: cross-window state, git branch, icons, paths, directories, recent list, pins, the row menu, finding a renamed folder |
| `test/` | `node --test` on `src/core/` and `WindowRegistry` |
| `scripts/release.mjs` | builds, versions and tags a release (`rules/git.md`) |
| `media/icon.png` | the marketplace icon; `npm run icon` (`scripts/icon.mjs`) renders it from `media/icon.blender.py` (Blender) on the tile of `media/icon.svg` (headless Chrome) |

**How windows find each other.** Every window shares the extension's global storage folder. `windows.json` maps a window to its project and the time it last said so (a heartbeat every 5 s; an entry older than `STALE_MS` is a closed window), `focus.json` holds the focused project and the one before it, and `close.json` the projects a window's ⋮ menu asked to close, with when it asked. Every window watches the folder for `close.json` (`WindowRegistry.watchCloseRequests`, no polling) and closes itself when its project was asked after the window started and less than `STALE_MS` ago. Any window may write at any moment, so a file is written to a temp file and renamed, and is parsed as `unknown` on every read.

**The nine directory commands** (`goToProject.directory1…9`) are declared one by one in `package.json`; their number is `DIRECTORY_SLOTS` in `src/core/directory.ts`. Change both together.

**The recent list** comes from the internal command `_workbench.getRecentlyOpened`: its result is checked, never trusted, and the command falls back to VS Code's own *Open Recent*.

## Build

Node 22.14 or newer. `npm ci`, then `npm run build | typecheck | lint | test`. TypeScript is strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), compiled by `tsc` to `dist/` (git-ignored, `main` is `./dist/extension.js`). `npm test` builds, then runs `node --test dist/test/*.test.js`. F5 runs the extension in a development window (build first).

A new file in the root ends up in the `.vsix` unless `.vscodeignore` lists it.

## Rules and skills

| File | Covers |
|---|---|
| `.claude/rules/git.md` | commit format, GitHub account, semantic-release behaviour (no manual version/CHANGELOG edits), no AI attribution |
| `.claude/rules/typescript.md` | strict tsconfig, no `any`, the boundaries of this repo, branded IDs |
| `.claude/rules/principles.md` | SOLID/KISS/DRY/YAGNI applied to the extension: thin `extension.ts`, injectable seams, disposables |
| `.claude/skills/ts-performance` | extension-host hot paths: cheap activation, no `*Sync` in the host, the heartbeat, child processes, caching |

`principles.md` and `typescript.md` apply to every `.ts`. `ts-performance` is loaded only for the hot paths listed in its description, and readability wins elsewhere.

The only git hook is husky's `commit-msg` (`.husky/commit-msg`), which strips AI-attribution trailers from commit messages. `npm install` activates it through the `prepare` script, so run it once after cloning. CI (`ci.yml`) and releases (`release.yml`) are paused (`workflow_dispatch` only): run the checks locally and verify PR titles by hand.

## Writing code

Hold every change to `typescript.md` and `principles.md`:
- Match the surrounding style (naming, comment density).
- Data from outside arrives as `unknown` and is narrowed once, at the boundary: `getConfiguration().get()`, the shared JSON files, `_workbench.getRecentlyOpened`. Downstream code sees one shape.
- Functions with 3+ positional parameters take an options object.
- Pure logic goes in `src/core/` and does not import `vscode`, so it is tested with `node --test` against the build. Edges (the storage folder, the clock) come in as arguments where a test needs its own. Keep `extension.ts` thin.
- No `*Sync` I/O in the extension host (`ts-performance`).
- Add a test in `test/` for logic changes.
- Delete dead code. No flags or parameters "for the future".
