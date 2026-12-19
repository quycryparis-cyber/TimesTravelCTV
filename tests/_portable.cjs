'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

function detectMainRepoRoot(repoRoot) {
  try {
    const dotGit = path.join(repoRoot, '.git');
    if (fs.existsSync(dotGit) && fs.statSync(dotGit).isFile()) {
      const content = fs.readFileSync(dotGit, 'utf8');
      const m = content.match(/^gitdir:\s*(.+)$/im);
      if (m) {
        const gitDir = path.resolve(repoRoot, m[1].trim());
        // Typical worktree gitdir: <MAIN_REPO>/.git/worktrees/<name>
        const wtMarker = path.sep + '.git' + path.sep + 'worktrees' + path.sep;
        const idx = gitDir.toLowerCase().lastIndexOf(wtMarker.toLowerCase());
        if (idx > 0) {
          return gitDir.slice(0, idx);
        }
        const parent = path.dirname(gitDir);
        if (path.basename(parent).toLowerCase() === 'worktrees') {
          return path.dirname(path.dirname(parent));
        }
      }
    }
  } catch (_) {}
  return repoRoot;
}

const MAIN_REPO_ROOT = detectMainRepoRoot(REPO_ROOT);

function resolveRepo(...parts) {
  return path.join(REPO_ROOT, ...parts);
}

function resolveWork(...parts) {
  const localCandidate = path.join(REPO_ROOT, '_work', ...parts);
  if (fs.existsSync(localCandidate)) return localCandidate;
  return path.join(MAIN_REPO_ROOT, '_work', ...parts);
}

function repoFileUrl(...parts) {
  return pathToFileURL(resolveRepo(...parts)).href;
}

function loadHappyDom() {
  const candidates = [
    resolveWork('tools', 'node_modules', 'happy-dom'),
    path.join(REPO_ROOT, 'node_modules', 'happy-dom'),
    path.join(MAIN_REPO_ROOT, 'node_modules', 'happy-dom'),
    'happy-dom'
  ];
  let lastErr = null;
  for (const cand of candidates) {
    try {
      return require(cand);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('happy-dom not found');
}

module.exports = {
  REPO_ROOT,
  MAIN_REPO_ROOT,
  resolveRepo,
  resolveWork,
  repoFileUrl,
  loadHappyDom
};
