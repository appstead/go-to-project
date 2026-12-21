// semantic-release config (see .github/workflows/release.yml). The tag keeps the name it had in the
// vs-code-extensions monorepo, `go-to-project-v<version>`, so the releases made there count.
module.exports = {
  branches: ['main'],
  tagFormat: 'go-to-project-v${version}',
  plugins: [
    ['@semantic-release/commit-analyzer', { preset: 'conventionalcommits' }],
    ['@semantic-release/release-notes-generator', { preset: 'conventionalcommits' }],
    ['@semantic-release/changelog', { changelogFile: 'CHANGELOG.md' }],
    // Sets the new version in package.json, builds the .vsix and publishes it
    // to the VS Code Marketplace (VSCE_PAT) and/or Open VSX (OVSX_PAT).
    ['semantic-release-vsce', { packageVsix: true }],
    [
      '@semantic-release/git',
      {
        assets: ['package.json', 'package-lock.json', 'CHANGELOG.md'],
        message: 'chore(release): ${nextRelease.gitTag} [skip ci]\n\n${nextRelease.notes}',
      },
    ],
    ['@semantic-release/github', { assets: [{ path: '*.vsix' }] }],
  ],
};
