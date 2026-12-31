'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function importEsm(...segments) {
  return import(pathToFileURL(path.join(ROOT, ...segments)).href);
}

function encodeFsVal(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFsVal) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = encodeFsVal(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFsVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeFsVal);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsVal(val);
    return out;
  }
  return null;
}

function createMockFirestoreFetcher(seedDocs = {}) {
  const db = new Map();
  for (const [col, docs] of Object.entries(seedDocs)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, structuredClone(data));
    }
    db.set(col, colMap);
  }
  const projectId = 'demo-project';
  const basePrefix = `projects/${projectId}/databases/(default)/documents/`;

  const fetcher = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();
    const pathname = u.pathname;

    if (pathname.endsWith('/documents:beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_1' }), { status: 200 });
    }
    if (pathname.endsWith('/documents:commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.delete) {
          const rel = String(w.delete).split('/documents/')[1] || '';
          const [col, ...rest] = rel.split('/');
          const id = rest.join('/');
          db.get(col)?.delete(id);
        } else if (w.update) {
          const rel = String(w.update.name).split('/documents/')[1] || '';
          const [col, ...rest] = rel.split('/');
          const id = rest.join('/');
          if (!db.has(col)) db.set(col, new Map());
          const obj = {};
          for (const [k, v] of Object.entries(w.update.fields || {})) obj[k] = decodeFsVal(v);
          db.get(col).set(id, obj);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = pathname.indexOf('/documents/');
    const rel = idx >= 0 ? pathname.slice(idx + '/documents/'.length) : '';
    const parts = rel.split('/').filter(Boolean);

    if (method === 'GET' && parts.length === 1) {
      const col = decodeURIComponent(parts[0]);
      const colMap = db.get(col) || new Map();
      const documents = [];
      for (const [id, data] of colMap.entries()) {
        const fields = {};
        for (const [k, v] of Object.entries(data)) fields[k] = encodeFsVal(v);
        documents.push({ name: `${basePrefix}${col}/${id}`, fields });
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }

    if (method === 'GET' && parts.length >= 2) {
      const col = decodeURIComponent(parts[0]);
      const id = parts.slice(1).map(decodeURIComponent).join('/');
      const data = db.get(col)?.get(id);
      if (!data) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      const fields = {};
      for (const [k, v] of Object.entries(data)) fields[k] = encodeFsVal(v);
      return new Response(JSON.stringify({ name: `${basePrefix}${col}/${id}`, fields }), { status: 200 });
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  return { db, fetcher, env: { FIREBASE_PROJECT_ID: projectId } };
}

test('v6.11.86 [TC01] Vietnam-midnight predicate protects 2027-01-01 00:01+07:00 (UTC 2026-12-31T17:01Z) and wipes 2026-12-31 23:59+07:00', async () => {
  const { isRecordBefore2027VnMidnight, AUTO_RESET_2027_CUTOFF_ISO } = await importEsm('functions', 'api', 'ops-config.js');
  assert.equal(AUTO_RESET_2027_CUTOFF_ISO, '2026-12-31T17:00:00.000Z');

  // 2026-12-31 23:59:59+07:00 === 2026-12-31T16:59:59.000Z -> MUST DELETE
  assert.equal(
    isRecordBefore2027VnMidnight('ops_orders', 'ord_old', { dataEnv: 'live', createdAt: '2026-12-31T16:59:59.000Z', bookedDate: '2026-12-31' }),
    true
  );

  // 2027-01-01 00:00:00+07:00 === 2026-12-31T17:00:00.000Z -> MUST KEEP (exact start of 2027!)
  assert.equal(
    isRecordBefore2027VnMidnight('ops_orders', 'ord_2027_exact', { dataEnv: 'live', createdAt: '2026-12-31T17:00:00.000Z', bookedDate: '2027-01-01' }),
    false
  );

  // 2027-01-01 00:05:00+07:00 === 2026-12-31T17:05:00.000Z (UTC date is still 2026-12-31!) -> MUST KEEP!
  assert.equal(
    isRecordBefore2027VnMidnight('ops_orders', 'ord_2027_early', { dataEnv: 'live', createdAt: '2026-12-31T17:05:00.000Z' }),
    false
  );

  // Pilot doc even with 2027 date -> MUST DELETE
  assert.equal(
    isRecordBefore2027VnMidnight('ops_orders', 'ord_pilot', { dataEnv: 'pilot', createdAt: '2027-01-02T03:00:00.000Z' }),
    true
  );
});

test('v6.11.86 [TC02] Before 2027-01-01 00:00:00+07:00 returns ARMED_WAITING_2027 with 0 deletes', async () => {
  const { executeAutoReset2027CutoverPass } = await importEsm('functions', 'api', 'ops-config.js');
  const { db, fetcher, env } = createMockFirestoreFetcher({
    ops_orders: {
      TIMESBK4326: { dataEnv: 'live', createdAt: '2026-12-31T10:00:00.000Z' }
    }
  });

  // 1 second before midnight VN: 2026-12-31T16:59:59.000Z
  const res = await executeAutoReset2027CutoverPass(env, 'mock_token', fetcher, {
    nowMs: Date.parse('2026-12-31T16:59:59.000Z')
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'ARMED_WAITING_2027');
  assert.equal(res.deletedThisPass, 0);
  assert.equal(db.get('ops_orders').size, 1, 'Must NOT delete anything before 2027-01-01 00:00:00+07:00');
});

test('v6.11.86 [TC03] At 2027-01-01 00:00:00+07:00 wipes all 2026 KLV test data in bounded passes, keeps 2027 & master data, resets counters to 1, and seals COMPLETED idempotently', async () => {
  const { executeAutoReset2027CutoverPass, AUTO_RESET_2027_DOC_ID } = await importEsm('functions', 'api', 'ops-config.js');
  const { db, fetcher, env } = createMockFirestoreFetcher({
    ops_orders: {
      TIMESBK4326: { dataEnv: 'live', createdAt: '2026-12-31T10:00:00.000Z', bookedDate: '2026-12-31' },
      TIMESBK0001_NEW: { dataEnv: 'live', createdAt: '2026-12-31T17:01:00.000Z', bookedDate: '2027-01-01' }
    },
    ops_vouchers_cash: {
      PC0001: { dataEnv: 'live', createdAt: '2026-12-30T08:00:00.000Z', voucherDate: '2026-12-30' }
    },
    ops_disbursement_proposals: {
      DNC0001: { dataEnv: 'live', createdAt: '2026-12-30T08:00:00.000Z' }
    },
    ops_notifications: {
      noti_2026: { dataEnv: 'live', createdAt: '2026-12-31T15:00:00.000Z' }
    },
    ops_suppliers: {
      sup_adaline: { name: 'ADALINE HOTEL', createdAt: '2026-06-01T00:00:00.000Z' }
    },
    ops_kpi_targets: {
      '2027-01__NV019': { ym: '2027-01', kpiTargetVnd: 70000000, createdAt: '2026-12-31T10:00:00.000Z' }
    },
    portal_public: {
      design: { brand: 'Times Travel', updatedAt: '2026-12-31T10:00:00.000Z' }
    }
  });

  const midnightMs = Date.parse('2026-12-31T17:00:01.000Z');
  let res;
  let guard = 0;
  do {
    res = await executeAutoReset2027CutoverPass(env, 'mock_token', fetcher, {
      nowMs: midnightMs,
      maxCollectionsPerPass: 8
    });
    guard += 1;
    assert.ok(guard <= 10, 'Should complete within 10 bounded passes');
  } while (res.hasMore);

  assert.equal(res.status, 'COMPLETED');
  assert.equal(res.totalDeleted, 4);
  // 2026 test records wiped
  assert.equal(db.get('ops_orders').has('TIMESBK4326'), false);
  assert.equal(db.get('ops_vouchers_cash').size, 0);
  assert.equal(db.get('ops_disbursement_proposals').size, 0);
  assert.equal(db.get('ops_notifications').size, 0);
  // 2027 record & master data 100% preserved
  assert.equal(db.get('ops_orders').has('TIMESBK0001_NEW'), true);
  assert.equal(db.get('ops_suppliers').has('sup_adaline'), true);
  assert.equal(db.get('ops_kpi_targets').has('2027-01__NV019'), true);
  assert.equal(db.get('portal_public').has('design'), true);
  // Live counters reset to 1 (currentSeq: 0)
  assert.equal(db.get('ops_counters').get('live_TIMESBK')?.currentSeq, 0);
  assert.equal(db.get('ops_counters').get('live_PT')?.currentSeq, 0);
  assert.equal(db.get('ops_counters').get('live_PC')?.currentSeq, 0);
  // Sealed COMPLETED in ops_system_config
  assert.equal(db.get('ops_system_config').get(AUTO_RESET_2027_DOC_ID)?.status, 'COMPLETED');

  // Re-running after COMPLETED is an idempotent no-op
  const res2 = await executeAutoReset2027CutoverPass(env, 'mock_token', fetcher, { nowMs: midnightMs + 60000 });
  assert.equal(res2.status, 'COMPLETED');
  assert.equal(res2.alreadyCompleted, true);
  assert.equal(res2.deletedThisPass, 0);
  assert.equal(db.get('ops_orders').has('TIMESBK0001_NEW'), true);
});
