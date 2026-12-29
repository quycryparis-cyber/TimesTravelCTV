const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

test('v6.9.2 [1/4]: Order index & UI badge cleanly separate QR Tingee, QR + CK thường (0 double-count) and CK thường', async () => {
  const { encodeOrderIndexEntry, decodeOrderIndexEntry } = await import('../functions/_lib/opsSchema.js');
  const { resolveOrderQrBadgeState, computeQrOrderStats } = await import('../src/views/ops/OpsOrderListView.js');

  const qrOnlyOrder = decodeOrderIndexEntry(encodeOrderIndexEntry({
    orderCode: 'TIMESBK2001',
    status: 'completed',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    bookedDate: '2026-12-25',
    totalReceivable: 2000,
    actualReceived: 2000,
    dynamicQrReceivedTotal: 2000,
    qrPointAwarded: true
  }));
  assert.equal(qrOnlyOrder.paymentMethodTag, 'qr_tingee');
  assert.equal(qrOnlyOrder.paymentMethodLabel, 'QR Tingee');
  assert.equal(qrOnlyOrder.dynamicQrReceivedTotal, 2000);
  assert.equal(qrOnlyOrder.normalBankReceivedTotal, 0);
  assert.equal(qrOnlyOrder.qrPointAwarded, true);
  assert.equal(resolveOrderQrBadgeState(qrOnlyOrder).label, 'QR Tingee');

  const mixedOrder = decodeOrderIndexEntry(encodeOrderIndexEntry({
    orderCode: 'TIMESBK2002',
    status: 'completed',
    salesEmail: 'sales10@timestravel.vn',
    salesName: 'Nguyễn Minh Thắng',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    bookedDate: '2026-12-25',
    totalReceivable: 5000000,
    actualReceived: 5000000,
    dynamicQrReceivedTotal: 2000000,
    qrPointAwarded: true
  }));
  assert.equal(mixedOrder.paymentMethodTag, 'mixed_qr_and_transfer');
  assert.equal(mixedOrder.dynamicQrReceivedTotal, 2000000);
  assert.equal(mixedOrder.normalBankReceivedTotal, 3000000);
  assert.equal(mixedOrder.dynamicQrReceivedTotal + mixedOrder.normalBankReceivedTotal, mixedOrder.actualReceived);
  assert.equal(resolveOrderQrBadgeState(mixedOrder).label, 'QR + CK thường');

  const normalOrder = decodeOrderIndexEntry(encodeOrderIndexEntry({
    orderCode: 'TIMESBK2003',
    status: 'completed',
    salesEmail: 'sales08@timestravel.vn',
    salesName: 'Nguyễn Thị Hồng Hoa',
    branch: 'VP Phú Thọ',
    branchCode: 'VPPT',
    bookedDate: '2026-12-25',
    totalReceivable: 3000000,
    actualReceived: 3000000,
    dynamicQrReceivedTotal: 0,
    qrPointAwarded: false
  }));
  assert.equal(normalOrder.paymentMethodTag, 'bank_transfer');
  assert.equal(normalOrder.qrPointAwarded, false);
  assert.equal(resolveOrderQrBadgeState(normalOrder).label, 'CK thường');

  const stats = computeQrOrderStats([qrOnlyOrder, mixedOrder, normalOrder]);
  assert.equal(stats.qrOrdersCount, 2);
  assert.equal(stats.mixedOrdersCount, 1);
  assert.equal(stats.qrAmountTotal, 2002000);
  assert.equal(stats.qrPointsTotal, 2);
  assert.equal(stats.bySales.length, 2);
  assert.equal(stats.byBranch.length, 1);
  assert.equal(stats.byBranch[0].label, 'VPĐN');
  assert.equal(stats.byMonth.length, 1);
  assert.equal(stats.byMonth[0].label, '2026-12');
});

test('v6.9.2 [2/4] (updated Thẻ 32 M08 [8.2] + M05): +1 QR point ONLY at 100% dynamic QR payment, TEST isolated into testQrPaidPoints (0 real pollution) & real order awards qrPaidPoints=1 with 5x replay idempotency', async () => {
  const { onRequestPost } = await import('../functions/api/tingee-webhook.js');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  const secret = 'test-tingee-secret-live-v692';
  const clientId = 'test-tingee-client-live-v692';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TINGEE_CLIENT_ID_LIVE: clientId,
    TINGEE_SECRET_LIVE: secret,
    TINGEE_VA_ACCOUNT_LIVE: 'VQRQAORXB8695',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'
  };

  const fsStore = new Map();
  const sheetAppends = [];
  const encodeVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeVal) } };
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = encodeVal(val);
    return { mapValue: { fields } };
  };
  const decodeVal = (fv) => {
    if (!fv || typeof fv !== 'object') return null;
    if ('stringValue' in fv) return fv.stringValue;
    if ('booleanValue' in fv) return fv.booleanValue;
    if ('integerValue' in fv) return Number(fv.integerValue);
    if ('doubleValue' in fv) return Number(fv.doubleValue);
    if ('nullValue' in fv) return null;
    if ('arrayValue' in fv) return (fv.arrayValue.values || []).map(decodeVal);
    if ('mapValue' in fv) {
      const o = {};
      for (const [k, v] of Object.entries(fv.mapValue.fields || {})) o[k] = decodeVal(v);
      return o;
    }
    return null;
  };
  const docPath = (col, id) => `projects/timestravelctv/databases/(default)/documents/${col}/${id}`;
  const setDoc = (col, id, data) => fsStore.set(docPath(col, id), data);
  const toFsDoc = (name, data) => ({ name, fields: encodeVal(data).mapValue.fields });

  // Seed system config (tingeeAutoReceiptLiveEnabled: FALSE — normal live orders blocked, acceptance TEST allowed!)
  setDoc('ops_system_config', 'default', {
    activeDataEnv: 'live',
    tingeeAutoReceiptLiveEnabled: false,
    financeLiveConfig: { tingeeAutoReceiptLiveEnabled: false }
  });
  setDoc('ops_staff_profiles', 'NV014', {
    staffId: 'NV014',
    fullName: 'Nguyễn Thị Lệ Trinh',
    email: 'sales12@timestravel.vn',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN'
  });

  // Case (a) Acceptance TEST order: 2.000đ + 2.000đ / 4.000đ (isAcceptanceTest -> propagates isTestData: true)
  setDoc('ops_orders', 'TIMESBK2026', {
    orderCode: 'TIMESBK2026',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 4000,
    actualReceived: 0,
    bookedDate: '2026-12-25'
  });
  setDoc('ops_qr_webhook_events', 'TINGEE_INTENT__INTENT1', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'INTENT1',
    dataEnv: 'live',
    tingeeEnv: 'live',
    isAcceptanceTest: true,
    orderCode: 'TIMESBK2026',
    amount: 2000,
    billId: 'QRBILL1',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2026-12-26T00:00:00.000Z'
  });
  setDoc('ops_qr_webhook_events', 'TINGEE_INTENT__INTENT2', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'INTENT2',
    dataEnv: 'live',
    tingeeEnv: 'live',
    isAcceptanceTest: true,
    orderCode: 'TIMESBK2026',
    amount: 2000,
    billId: 'QRBILL2',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2026-12-26T00:00:00.000Z'
  });

  const mockFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes(':append')) {
        const parsed = JSON.parse(opts.body || '{}');
        sheetAppends.push(parsed.values?.[0] || []);
        return new Response(JSON.stringify({ updates: { updatedRange: `'ĐỐI SOÁT QR TINGEE'!A${sheetAppends.length + 1}:O${sheetAppends.length + 1}` } }), { status: 200 });
      }
      if (u.includes('?fields=sheets')) {
        return new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 99, title: 'ĐỐI SOÁT QR TINGEE' } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx-1' }), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const req = JSON.parse(opts.body || '{}');
      const rows = (req.documents || []).map((dn) => fsStore.has(dn) ? { found: toFsDoc(dn, fsStore.get(dn)) } : { missing: dn });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const req = JSON.parse(opts.body || '{}');
      for (const w of (req.writes || [])) {
        if (w.update) {
          const obj = {};
          for (const [k, v] of Object.entries(w.update.fields || {})) obj[k] = decodeVal(v);
          fsStore.set(w.update.name, obj);
        } else if (w.delete) {
          fsStore.delete(w.delete);
        }
      }
      return new Response(JSON.stringify({ commitTime: new Date().toISOString() }), { status: 200 });
    }
    if (opts.method === 'PATCH' && u.includes('/documents/')) {
      const pathPart = u.split('/v1/')[1].split('?')[0];
      const parsed = JSON.parse(opts.body || '{}');
      const prev = fsStore.get(pathPart) || {};
      const next = { ...prev };
      for (const [k, v] of Object.entries(parsed.fields || {})) next[k] = decodeVal(v);
      fsStore.set(pathPart, next);
      return new Response(JSON.stringify(toFsDoc(pathPart, next)), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const pathPart = u.split('/v1/')[1].split('?')[0];
      const segs = pathPart.split('/documents/')[1].split('/');
      if (segs.length === 1) {
        const prefix = `projects/timestravelctv/databases/(default)/documents/${segs[0]}/`;
        const documents = [];
        for (const [k, v] of fsStore.entries()) {
          if (k.startsWith(prefix)) documents.push(toFsDoc(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (fsStore.has(pathPart)) return new Response(JSON.stringify(toFsDoc(pathPart, fsStore.get(pathPart))), { status: 200 });
      return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const nowMs = Date.parse('2026-12-25T13:20:00.000Z');
  const sendSigned = async (payloadObj, tsOverrideMs = nowMs) => {
    const rawBody = JSON.stringify(payloadObj);
    const ts = String(tsOverrideMs);
    const sig = crypto.createHmac('sha512', secret).update(`${ts}:${rawBody}`).digest('hex');
    const req = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': clientId,
        'x-request-timestamp': ts,
        'x-signature': sig
      },
      body: rawBody
    });
    const res = await onRequestPost({ request: req, env, fetcher: mockFetcher, nowMs: tsOverrideMs });
    return { status: res.status, json: await res.json() };
  };

  // TEST Payment 1 (2.000đ out of 4.000đ): partial receipt -> remaining=2.000đ, qrPointAwarded: false, Sheet col J = 0!
  const r1 = await sendSigned({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    transactionCode: 'FT2612250001',
    amount: 2000,
    content: 'TIMESBK2026 DOT 1',
    billId: 'QRBILL1',
    transactionDate: '2026-12-25'
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.code, '00');
  assert.equal(r1.json.autoIssuedPt, true);
  assert.equal(r1.json.remainingReceivableAfter, 2000);
  assert.equal(r1.json.isTestData, true);
  assert.equal(r1.json.qrPointAwarded, false);
  assert.equal(r1.json.testQrPointAwarded, false);
  assert.equal(r1.json.sheetSync?.ok, true);
  assert.equal(sheetAppends.length, 1);
  assert.equal(sheetAppends[0][2], 'TIMESBK2026');
  assert.equal(sheetAppends[0][3], 'FT2612250001');
  assert.equal(sheetAppends[0][5], 'QR Tingee');
  assert.equal(sheetAppends[0][6], 2000);
  assert.equal(sheetAppends[0][9], 0, 'Partial payment MUST keep Sheet col J = 0');

  // Replay exact same webhook 5 times -> code '02' Duplicate, 0 extra PT, 0 extra Sheet rows, 0 extra points!
  for (let i = 0; i < 5; i++) {
    const rep = await sendSigned({
      bank: 'MBB',
      accountNumber: '9991995119999',
      vaAccountNumber: 'VQRQAORXB8695',
      transactionCode: 'FT2612250001',
      amount: 2000,
      content: 'TIMESBK2026 DOT 1',
      billId: 'QRBILL1',
      transactionDate: '2026-12-25'
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.code, '02');
    assert.equal(rep.json.qrPointAwarded, false);
  }
  assert.equal(sheetAppends.length, 1);

  // TEST Payment 2 (2.000đ -> 100% paid): TEST order isolated into testQrPaidPoints === 1, real qrPaidPoints === 0!
  const r2 = await sendSigned({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    transactionCode: 'FT2612250002',
    amount: 2000,
    content: 'TIMESBK2026 DOT 2',
    billId: 'QRBILL2',
    transactionDate: '2026-12-25'
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.code, '00');
  assert.equal(r2.json.autoIssuedPt, true);
  assert.equal(r2.json.remainingReceivableAfter, 0);
  assert.equal(r2.json.isTestData, true);
  assert.equal(r2.json.qrPointAwarded, false, 'TEST order MUST NOT count as real QR point');
  assert.equal(r2.json.testQrPointAwarded, true);
  assert.equal(sheetAppends.length, 2);
  assert.equal(sheetAppends[1][9], 0, 'TEST order MUST NOT pollute real Sheet col J');

  const summaryAfterTest = fsStore.get(docPath('ops_sales_points_summary', 'NV014'));
  assert.equal(summaryAfterTest.qrPaidPoints, 0, 'Real qrPaidPoints stays 0 after TEST order');
  assert.equal(summaryAfterTest.qrPaidOrdersCount, 0);
  assert.equal(summaryAfterTest.testQrPaidPoints, 1, 'TEST point tracked separately in testQrPaidPoints');
  assert.equal(summaryAfterTest.testQrPaidOrdersCount, 1);

  // Case (b) REAL order 2027: 2.000.000đ + 2.000.000đ / 4.000.000đ
  // Enable live auto-receipt for 2027 real order test
  setDoc('ops_system_config', 'default', {
    activeDataEnv: 'live',
    tingeeAutoReceiptLiveEnabled: true,
    financeLiveConfig: { tingeeAutoReceiptLiveEnabled: true }
  });
  setDoc('ops_orders', 'TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 4000000,
    actualReceived: 0,
    bookedDate: '2027-01-10'
  });
  setDoc('ops_qr_webhook_events', 'TINGEE_INTENT__REAL1', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'REAL1',
    dataEnv: 'live',
    tingeeEnv: 'live',
    orderCode: 'TIMESBK2701',
    amount: 2000000,
    billId: 'QRREAL1',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-01-12T00:00:00.000Z'
  });
  setDoc('ops_qr_webhook_events', 'TINGEE_INTENT__REAL2', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'REAL2',
    dataEnv: 'live',
    tingeeEnv: 'live',
    orderCode: 'TIMESBK2701',
    amount: 2000000,
    billId: 'QRREAL2',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-01-12T00:00:00.000Z'
  });

  const realNowMs = Date.parse('2027-01-10T10:00:00.000Z');
  // Real Payment 1 (2.000.000đ / 4.000.000đ): partial -> 0 QR points yet!
  const real1 = await sendSigned({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    transactionCode: 'FT2701100001',
    amount: 2000000,
    content: 'TIMESBK2701 DOT 1',
    billId: 'QRREAL1',
    transactionDate: '2027-01-10'
  }, realNowMs);
  assert.equal(real1.status, 200);
  assert.equal(real1.json.code, '00');
  assert.equal(real1.json.autoIssuedPt, true);
  assert.equal(real1.json.isTestData, false);
  assert.equal(real1.json.remainingReceivableAfter, 2000000);
  assert.equal(real1.json.qrPointAwarded, false, 'Real partial 2M/4M MUST NOT award QR point yet');
  assert.equal(sheetAppends.length, 3);
  assert.equal(sheetAppends[2][9], 0);
  assert.equal(fsStore.get(docPath('ops_sales_points_summary', 'NV014')).qrPaidPoints, 0);

  // Real Payment 2 (2.000.000đ / 4.000.000đ -> 100% paid via dynamic QR): awards +1 real QR point!
  const real2 = await sendSigned({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    transactionCode: 'FT2701100002',
    amount: 2000000,
    content: 'TIMESBK2701 DOT 2',
    billId: 'QRREAL2',
    transactionDate: '2027-01-10'
  }, realNowMs);
  assert.equal(real2.status, 200);
  assert.equal(real2.json.code, '00');
  assert.equal(real2.json.autoIssuedPt, true);
  assert.equal(real2.json.isTestData, false);
  assert.equal(real2.json.remainingReceivableAfter, 0);
  assert.equal(real2.json.qrPointAwarded, true, 'Reaching 100% via dynamic QR awards +1 real QR point');
  assert.equal(sheetAppends.length, 4);
  assert.equal(sheetAppends[3][9], 1);

  // Replay Real Payment 2 five times -> still strictly 1 real QR point & 0 extra Sheet row!
  for (let i = 0; i < 5; i++) {
    const repReal = await sendSigned({
      bank: 'MBB',
      accountNumber: '9991995119999',
      vaAccountNumber: 'VQRQAORXB8695',
      transactionCode: 'FT2701100002',
      amount: 2000000,
      content: 'TIMESBK2701 DOT 2',
      billId: 'QRREAL2',
      transactionDate: '2027-01-10'
    }, realNowMs);
    assert.equal(repReal.status, 200);
    assert.equal(repReal.json.code, '02');
    assert.equal(repReal.json.qrPointAwarded, false);
  }
  assert.equal(sheetAppends.length, 4);

  const summaryFinal = fsStore.get(docPath('ops_sales_points_summary', 'NV014'));
  assert.equal(summaryFinal.qrPaidPoints, 1, 'Real qrPaidPoints MUST be strictly 1');
  assert.equal(summaryFinal.qrPaidOrdersCount, 1);
  assert.equal(summaryFinal.testQrPaidPoints, 1, 'TEST qrPaidPoints remains isolated at 1');
  assert.equal(summaryFinal.testQrPaidOrdersCount, 1);
});

test('v6.9.2 [3/4]: Non-acceptance live order stays safely gated with 503 while tingeeAutoReceiptLiveEnabled=false', async () => {
  const { onRequestPost } = await import('../functions/api/tingee-webhook.js');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const secret = 'test-tingee-secret-gate';
  const clientId = 'test-tingee-client-gate';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TINGEE_CLIENT_ID_LIVE: clientId,
    TINGEE_SECRET_LIVE: secret
  };
  const mockFetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify({ fields: {} }), { status: 200 });
  };
  const nowMs = Date.parse('2026-12-25T13:20:00.000Z');
  const rawBody = JSON.stringify({ bank: 'MBB', accountNumber: '9991995119999', transactionCode: 'FT_BLOCKED', amount: 50000, content: 'TIMESBK9999' });
  const ts = String(nowMs);
  const sig = crypto.createHmac('sha512', secret).update(`${ts}:${rawBody}`).digest('hex');
  const req = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-client-id': clientId, 'x-request-timestamp': ts, 'x-signature': sig },
    body: rawBody
  });
  const res = await onRequestPost({ request: req, env, fetcher: mockFetcher, nowMs });
  assert.equal(res.status, 503);
  const json = await res.json();
  assert.equal(json.error, 'TINGEE_AUTO_RECEIPT_LIVE_OFF');
});

test('v6.9.2 [4/4]: Normal manual transfer (non-QR) routes to PTC and NEVER awards QR point', async () => {
  const { classifyTingeeCreditEvent } = await import('../functions/api/tingee-webhook.js');
  const out = classifyTingeeCreditEvent({
    isCompanyAccount: true,
    fundAccountGroup: 'COMPANY_BANK',
    order: { orderCode: 'TIMESBK3001', dataEnv: 'live', status: 'confirmed', totalReceivable: 1000000, actualReceived: 0 },
    orderCode: 'TIMESBK3001',
    intent: null,
    amount: 1000000,
    isDynamicQrMatch: false,
    dataEnv: 'live'
  });
  assert.equal(out.route, 'PTC');
  assert.equal(out.autoIssuePt, false);
});
