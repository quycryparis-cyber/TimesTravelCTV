'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.27: side drawer & expanded accordion tabs scroll cleanly without clipping', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.css'), 'utf8');
  const start = css.indexOf('/* 3-Tier Accordion Side Drawer');
  assert.ok(start > 0, 'drawer CSS block must exist');
  const block = css.slice(start, start + 2200);

  assert.match(block, /body\.tt-drawer-open\{[^}]*overflow:hidden/, 'drawer open must lock background page scroll');
  assert.match(block, /\.tt-drawer-body\{[^}]*display:flex;flex-direction:column/, 'drawer body must be flex column instead of grid');
  assert.match(block, /\.tt-drawer-body\{[^}]*min-height:0/, 'drawer body must have min-height:0 for vertical scroll');
  assert.match(block, /\.tt-drawer-body\{[^}]*overflow-y:auto/, 'drawer body must allow vertical scrolling');
  assert.match(block, /\.tt-drawer-body\{[^}]*overscroll-behavior:contain/, 'drawer body must contain overscroll');
  assert.match(block, /\.tt-drawer-acc\{[^}]*flex-shrink:0/, 'accordion group must not shrink');
  assert.match(block, /\.tt-drawer-acc\{[^}]*overflow:visible/, 'accordion group must not clip expanded items');
  assert.match(block, /\.tt-drawer-acc-list\s+\.tt-drawer-item\{[^}]*flex-shrink:0/, 'drawer sub-tab buttons must not shrink');
});

test('v6.8.27+: 4 version files synced together (>= 6.8.27)', () => {
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const pwa = fs.readFileSync(path.join(ROOT, 'assets', 'pwa.js'), 'utf8');
  const lazy = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'lazyVendor.js'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const ver = String(vj.version || '').trim();
  const esc = ver.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  assert.match(ver, /^6\.8\.(?:2[7-9]|[3-9]\d|\d{3,})$/, `version.json must be >= 6.8.27 (got ${ver})`);
  assert.match(pwa, new RegExp(`const APP_VERSION='${esc}';`));
  assert.match(lazy, new RegExp(`export const VENDOR_VER = '${esc}';`));
  assert.match(sw, new RegExp(`VENDOR_CACHE='timestravel-ctv-vendor-v${esc}'`));
  assert.match(sw, new RegExp(`'v${esc}','v${esc}-pro'`));
});
