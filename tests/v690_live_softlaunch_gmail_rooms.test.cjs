/**
 * Times Travel CTV v6.9.0 — Live Soft-Launch (Pre-2027), Order Delete, Clean Room Dropdown & Web Gmail Tests
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v6.9.0 [1/2]: extractRoomTypesFromHotelObject strips non-room Sheet rows (Mô tả, Đêm Noel, Năm mới, Gala, Phụ thu)', async () => {
  const { extractRoomTypesFromHotelObject } = await loadEsm('src/utils/OpsClient.js');
  const rooms = extractRoomTypesFromHotelObject({
    rooms: [
      { roomName: 'Deluxe' },
      { roomName: 'Tropical Garden' },
      { roomName: 'Mô tả' },
      { roomName: 'Đêm Noel (Tùy chọn)' },
      { roomName: 'Năm mới (Bắt buộc)' },
      { roomName: 'Gala Dinner 31/12' },
      { roomName: 'Phụ thu trẻ em' },
      { roomName: 'Ocean Deluxe' },
      { roomName: 'Beachside Bungalow (*)' },
      { roomName: '2 Bedroom Pool Villa' }
    ]
  });
  assert.deepEqual(rooms, [
    'Deluxe',
    'Tropical Garden',
    'Ocean Deluxe',
    'Beachside Bungalow (*)',
    '2 Bedroom Pool Villa'
  ]);
});

test('v6.9.0 [2/2]: buildGoogleOAuthAuthorizeUrl uses prompt=select_account consent and strips non-company login_hint', async () => {
  const { buildGoogleOAuthAuthorizeUrl } = await loadEsm('functions/_lib/opsGmailAdapter.js');
  const env = { GOOGLE_OAUTH_CLIENT_ID: 'cid-123.apps.googleusercontent.com' };

  const urlPersonal = new URL(buildGoogleOAuthAuthorizeUrl(env, {
    state: 'st1',
    redirectUri: 'https://ctv.timestravel.vn/api/ops-email?action=oauth_callback',
    loginHint: 'quycryparis@gmail.com'
  }));
  assert.equal(urlPersonal.searchParams.get('prompt'), 'select_account consent');
  assert.equal(urlPersonal.searchParams.get('hd'), 'timestravel.vn');
  assert.equal(urlPersonal.searchParams.get('login_hint'), null);

  const urlCompany = new URL(buildGoogleOAuthAuthorizeUrl(env, {
    state: 'st2',
    redirectUri: 'https://ctv.timestravel.vn/api/ops-email?action=oauth_callback',
    loginHint: 'founder@timestravel.vn'
  }));
  assert.equal(urlCompany.searchParams.get('login_hint'), 'founder@timestravel.vn');
});
