#!/usr/bin/env node
// Builds the extension for release (.vsix), versioned as semantic-release versions it in CI (release.config.cjs),
// while releases are made by hand:
//
// - The last release is the newest git tag `go-to-project-v<version>`.
// - The commits since then decide the next version, read by semantic-release's own commit analyzer with the
//   conventionalcommits preset: `feat` → minor, `fix`/`perf` → patch, `!` or `BREAKING CHANGE` → major,
//   `refactor`/`test`/`docs`/`chore`/`ci`/`build`/`style` → no release.
// - Nothing is built when the repo holds exactly what the last release held (their git tree hashes match), or when no
//   commit since then calls for a release. Hashes, not commit lists, so a squash merge or a rebase that brings the
//   same content is no new release.
// - A release writes the version (package.json and its lock) and the release notes (CHANGELOG.md), builds and verifies
//   the .vsix, then commits `chore(release): <tag> [skip ci]` and tags it, as semantic-release does, so the next run
//   (or CI, once turned back on) starts from there. Nothing is pushed or published.
//
// Usage (from the repo root): node scripts/release.mjs [build|test] [--dry-run] [--force]
//   build      build and verify what is due (the default)
//   test       typecheck, lint and every test first, then build
//   --dry-run  build and verify, then put the version files back: no commit, no tag
//   --force    with nothing due, build at the last released version (no commit, no tag)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeCommits } from '@semantic-release/commit-analyzer';
import { generateNotes } from '@semantic-release/release-notes-generator';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const NAME = 'go-to-project';
const TAG_PREFIX = `${NAME}-v`;
const CHANGELOG = 'CHANGELOG.md';
/** The files a release writes. */
const RELEASE_FILES = ['package.json', 'package-lock.json', CHANGELOG];
/** The rules of release.config.cjs: the same preset for the version and for the notes. */
const PRESET = { preset: 'conventionalcommits' };
const SILENT = { log() {}, error() {}, warn() {}, success() {} };

// ---------- command line ----------

function parseArgs(argv) {
  const opts = { mode: 'build', dryRun: false, force: false };
  for (const a of argv) {
    if (['build', 'test'].includes(a)) opts.mode = a;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '-h' || a === '--help') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
      process.exit(0);
    } else throw new Error(`unknown argument ${a} (see --help)`);
  }
  return opts;
}

// ---------- processes ----------

/** Runs a command and returns its stdout; throws with its stderr when it fails. */
function out(cmd, args, { input } = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...(input !== undefined && { input }) });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}): ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}
const git = (...args) => out('git', args).trim();

/** Runs a step with its output on the terminal; throws when it fails. */
function step(title, cmd, args) {
  console.log(`\n▶ ${title}\n  $ ${[cmd, ...args].join(' ')}`);
  const started = Date.now();
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: WIN });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${title} failed (exit ${r.status})`);
  console.log(`✔ ${title} (${Math.round((Date.now() - started) / 1000)}s)`);
}

const npm = WIN ? 'npm.cmd' : 'npm';

// ---------- versions ----------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const parseVersion = (v) => SEMVER.exec(v)?.slice(1).map(Number) ?? null;
const compareVersions = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};
function increment(version, type) {
  const [major, minor, patch] = parseVersion(version);
  if (type === 'major') return `${major + 1}.0.0`;
  if (type === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** What the repo holds at a commit: its git tree hash, which changes with any file. */
const contentAt = (commit) => git('rev-parse', `${commit}^{tree}`);

/** The last release: the newest tag by version. */
function lastRelease() {
  const [newest] = git('tag', '--list', `${TAG_PREFIX}*`)
    .split('\n')
    .map((tag) => ({ tag, version: tag.slice(TAG_PREFIX.length) }))
    .filter((t) => parseVersion(t.version))
    .sort((a, b) => compareVersions(b.version, a.version));
  if (!newest) throw new Error(`no release tag ${TAG_PREFIX}<version> here: fetch the tags (git fetch --tags)`);
  return { ...newest, commit: git('rev-list', '-n', '1', newest.tag) };
}

/**
 * The commit since which this branch holds what is not released yet: the release's own commit when it is in this
 * branch's history, else the newest commit here that holds exactly what the release did (the release came in by a
 * squash merge or a rebase). Null: this branch never had the released content.
 */
function releasedHere(release) {
  if (spawnSync('git', ['merge-base', '--is-ancestor', release.commit, 'HEAD'], { cwd: ROOT }).status === 0) return release.commit;
  const released = contentAt(release.commit);
  const match = git('log', '--format=%H %T', 'HEAD').split('\n').find((l) => l.endsWith(` ${released}`));
  return match ? match.split(' ')[0] : null;
}

/** The commits after `since`, as semantic-release reads them: `{ hash, message }`. */
function commitsSince(since) {
  return out('git', ['log', '--format=%H%x1f%B%x1e', `${since}..HEAD`])
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [hash, message] = r.split('\x1f');
      return { hash, message: message.trim() };
    });
}

/** How many commits of each type: `12 fix, 2 feat, 30 other`. */
function tally(commits) {
  const counts = {};
  for (const { message } of commits) {
    const type = (/^(\w+)(?:\([^)]*\))?(!?):/.exec(message) || [])[1] || 'other';
    counts[type] = (counts[type] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${t}`).join(', ');
}

/** What is due: a release with its next version and notes, or nothing. */
async function plan() {
  const release = lastRelease();
  if (contentAt('HEAD') === contentAt(release.commit)) return { release, due: false, why: `the repo holds exactly what ${release.tag} did` };
  const since = releasedHere(release);
  if (!since) {
    throw new Error(`${release.tag} (${release.commit.slice(0, 7)}) is not in this branch's history, and no commit here holds what it released. Build on the branch it was released from, or delete the tag if that release never shipped.`);
  }
  const commits = commitsSince(since);
  const type = await analyzeCommits(PRESET, { commits, logger: SILENT, cwd: ROOT });
  if (!type) return { release, due: false, why: `no commit since ${release.tag} calls for a release (${tally(commits) || 'none'})` };
  const version = increment(release.version, type);
  const tag = `${TAG_PREFIX}${version}`;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const notes = await generateNotes(PRESET, {
    commits,
    lastRelease: { gitTag: release.tag, gitHead: release.commit, version: release.version },
    nextRelease: { gitTag: tag, gitHead: git('rev-parse', 'HEAD'), version, type },
    options: { repositoryUrl: manifest.repository.url },
    cwd: ROOT,
    logger: SILENT,
  });
  return { release, due: true, version, tag, notes, why: `${type}: ${tally(commits)}` };
}

// ---------- writing the version ----------

/** The files a release writes, as they are, to put back after a dry run or a failure. */
const snapshot = () => RELEASE_FILES.map((rel) => ({ file: path.join(ROOT, rel), text: fs.readFileSync(path.join(ROOT, rel), 'utf8') }));
const restore = (saved) => saved.forEach(({ file, text }) => fs.writeFileSync(file, text));

function writeVersion(version) {
  // package.json and package-lock.json together, as semantic-release-vsce does (npm version, no git).
  out(npm, ['version', version, '--no-git-tag-version', '--allow-same-version']);
}

/** The notes on top of CHANGELOG.md, as @semantic-release/changelog writes them. */
function writeChangelog(notes) {
  const file = path.join(ROOT, CHANGELOG);
  fs.writeFileSync(file, `${notes.trim()}\n\n${fs.readFileSync(file, 'utf8').trim()}\n`);
}

// ---------- building and verifying ----------

const zipEntries = (file) => out('unzip', ['-Z1', file]).split('\n').filter(Boolean);
const zipFile = (file, entry) => out('unzip', ['-p', file, entry]);

function buildVsix(version) {
  const vsix = path.join(ROOT, 'vsix', `${NAME}-${version}.vsix`);
  fs.mkdirSync(path.dirname(vsix), { recursive: true });
  // vsce runs vscode:prepublish (the build) and checks the manifest.
  step('Package', path.join(ROOT, 'node_modules', '.bin', WIN ? 'vsce.cmd' : 'vsce'), ['package', '--out', vsix]);
  return vsix;
}

function verifyVsix(vsix, version) {
  const entries = zipEntries(vsix);
  const manifest = JSON.parse(zipFile(vsix, 'extension/package.json'));
  const problems = [];
  if (manifest.version !== version) problems.push(`its package.json says ${manifest.version}, not ${version}`);
  const inPackage = (file) => `extension/${path.posix.normalize(file)}`;
  for (const need of [inPackage(manifest.main), inPackage(manifest.icon), 'extension/readme.md', 'extension/changelog.md']) {
    if (!entries.some((e) => e.toLowerCase() === need.toLowerCase())) problems.push(`${need} is missing`);
  }
  const stray = entries.filter((e) => /^extension\/(src|test|dist\/test|scripts|node_modules|\.[^/]+)(\/|$)/.test(e) || /\.ts$/.test(e) || /^extension\/claude\.md$/i.test(e));
  if (stray.length) problems.push(`it ships what it should not: ${stray.slice(0, 5).join(', ')}${stray.length > 5 ? '…' : ''}`);
  const size = fs.statSync(vsix).size;
  if (size > 1024 * 1024) problems.push(`it is ${(size / 1024 / 1024).toFixed(1)} MB`);
  if (problems.length) throw new Error(`${path.relative(ROOT, vsix)}: ${problems.join('; ')}`);
  console.log(`✔ Verified ${path.relative(ROOT, vsix)}: version ${version}, ${entries.length} files, ${(size / 1024).toFixed(0)} KB`);
}

// ---------- the run ----------

function preflight(opts) {
  if (!fs.existsSync(path.join(ROOT, 'node_modules', '@semantic-release'))) throw new Error('the dependencies are not installed: run npm ci');
  const dirty = git('status', '--porcelain');
  if (dirty && !opts.dryRun) throw new Error(`uncommitted changes: a release builds what is committed. Commit or stash them, or use --dry-run.\n${dirty}`);
  if (dirty) console.log('! uncommitted changes: the dry run builds them, though the version is worked out from the commits');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== 'main') console.log(`! on ${branch}: semantic-release releases from main. This builds what ${branch} holds; after a squash merge, main holds the same content, and the next run starts from it.`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  preflight(opts);

  const p = await plan();
  console.log(p.due ? `\n${p.release.tag} → ${p.tag}  (${p.why})` : `\nNothing to release: ${p.why}${opts.force ? `; rebuilt at ${p.release.version} (--force)` : ''}`);
  if (!p.due && !opts.force) return;

  if (opts.mode === 'test') {
    step('Typecheck', npm, ['run', 'typecheck']);
    step('Lint', npm, ['run', 'lint']);
    step('Test', npm, ['test']);
  }

  const version = p.due ? p.version : p.release.version;
  const saved = snapshot();
  let vsix;
  try {
    writeVersion(version);
    if (p.due) writeChangelog(p.notes);
    vsix = buildVsix(version);
    verifyVsix(vsix, version);
  } catch (e) {
    restore(saved);
    throw e;
  }
  console.log(`\nBuilt ${path.relative(ROOT, vsix)}`);

  if (opts.dryRun || !p.due) {
    restore(saved);
    console.log('The version files are as they were; nothing was committed or tagged.');
    return;
  }
  // Recorded as semantic-release records a release: the version files and notes in one commit, tagged.
  out('git', ['commit', '--quiet', '-F', '-', '--', ...RELEASE_FILES], { input: `chore(release): ${p.tag} [skip ci]\n\n${p.notes.trim()}\n` });
  git('tag', '-a', p.tag, '-m', p.tag);
  console.log(`\nRecorded ${p.tag} (a chore(release) commit and a tag). Next:`);
  console.log('  git push --follow-tags        # the release commit and its tag');
  console.log(`  npx vsce publish --packagePath ${path.relative(ROOT, vsix)}`);
}

main().catch((e) => {
  console.error(`\n✖ ${e.message}`);
  process.exitCode = 1;
});
