'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('v5.0 Đợt 3 — Persistent JSON SessionState saves, patches, restores, respects deep links, and clears ONLY on logout', async () => {
  const { SESSION_STATE_KEY, readAppState, saveAppState, patchAppState, clearAppState, shouldRestoreSavedState } = await import('../src/SessionState.js');

  const mem = new Map();
  const mockStorage = {
    getItem: (k) => mem.has(k) ? mem.get(k) : null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };

  assert.equal(shouldRestoreSavedState(''), true);
  assert.equal(shouldRestoreSavedState('#hub'), true);
  assert.equal(shouldRestoreSavedState('#hotel/abc123'), false, 'Must respect direct Zalo deep links');
  assert.equal(shouldRestoreSavedState('#stay/abc123'), false, 'Must respect direct stay deep links');

  assert.equal(readAppState(mockStorage), null);
  saveAppState({
    route: 'hub',
    hubTab: 'hotels',
    selectedId: '7b50c7e6cf3f08030442aee3400cd616',
    selectedItemKind: 'hotel',
    detailView: 'rates',
    q: 'Ba Vi',
    province: 'Hà Nội',
    stay: { from: '2027-02-15', to: '2027-02-17', rooms: 2, adults: 4, ages: '6', market: 'domestic', segment: 'FIT' },
    scrollY: 420
  }, mockStorage);

  const rawJson = mem.get(SESSION_STATE_KEY);
  assert.ok(rawJson && rawJson.startsWith('{'), 'State must be stored as clean JSON');
  const loaded = readAppState(mockStorage);
  assert.equal(loaded.selectedId, '7b50c7e6cf3f08030442aee3400cd616');
  assert.equal(loaded.q, 'Ba Vi');
  assert.equal(loaded.scrollY, 420);
  assert.equal(loaded.stay.from, '2027-02-15');

  patchAppState({ scrollY: 880, detailView: 'album' }, mockStorage);
  const patched = readAppState(mockStorage);
  assert.equal(patched.scrollY, 880);
  assert.equal(patched.detailView, 'album');
  assert.equal(patched.selectedId, '7b50c7e6cf3f08030442aee3400cd616', 'Patch must preserve existing hotel selection');

  clearAppState(mockStorage);
  assert.equal(readAppState(mockStorage), null, 'Logout must wipe saved JSON state cleanly');
});

test('v5.0 Đợt 3 — SessionState wired to logout & BenchmarkHub.restoreSnapshot', () => {
  const p4 = read('assets/prompt4.js');
  const p5 = read('assets/pilot5.js');
  const bh = read('src/views/BenchmarkHub.js');
  const ss = read('src/SessionState.js');

  assert.ok(p5.includes('clearAppState()'), 'pilot5 performFullLogout must call clearAppState()');
  assert.ok(p4.includes('readAppState') && p4.includes('patchAppState') && p4.includes('shouldRestoreSavedState'));
  assert.ok(p4.includes('benchmarkHub?.restoreSnapshot(savedSnap)'));
  assert.ok(bh.includes('restoreSnapshot(snap)'));
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(ss), 'Zero emojis in SessionState.js');
});

test('v5.0 Đợt 3 — DuyetThongMinh skill upgraded with Auto-Release & Forced PWA Sync', () => {
  const skill = read('.agents/skills/DuyetThongMinh/SKILL.md');
  const agents = read('AGENTS.md');
  assert.ok(skill.includes('UpdateWeb.ps1'), 'DuyetThongMinh skill must invoke UpdateWeb.ps1 automatically');
  assert.ok(skill.includes('version.json') && skill.includes('sw.js') && skill.includes('assets/pwa.js'), 'Must bump all PWA sync files');
  assert.ok(skill.includes('Cập nhật ngay'), 'Must verify forced PWA update pop-up');
  assert.ok(agents.includes('UpdateWeb.ps1') && agents.includes('version.json'), 'AGENTS.md must reflect upgraded DuyetThongMinh');
});
