'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6113-comm-cfg') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'super_admin', isSuperAdmin = true }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);

  function toFsDoc(rel, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: projectPrefix + rel, fields, updateTime: '2027-01-15T00:00:00Z' };
  }

  function relPath(full) {
    return full.startsWith(projectPrefix) ? full.slice(projectPrefix.length) : full;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6113-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = relPath(full);
        return docs.has(rel) ? { found: toFsDoc(rel, docs.get(rel)) } : { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          docs.delete(relPath(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const rest = url.slice(idx + marker.length);
      const [rawPath] = rest.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const list = [];
          const pfx = `${rel}/`;
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
              list.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(rel)) return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        return new Response('{}', { status: 404 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

test('v6.11.3 [TC01] normalizeCommissionCustomerSource normalizes all personal/company variants & defaults missing to company', async () => {
  const { normalizeCommissionCustomerSource } = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  for (const raw of ['personal', 'PERSONAL', 'ca nhan', 'Cá nhân', 'khach ca nhan', 'Khách cá nhân', 'self', 'ctv_personal', 'self_found']) {
    assert.equal(normalizeCommissionCustomerSource(raw), 'personal', `Expected personal for "${raw}"`);
  }

  for (const raw of ['company', 'cong ty', 'Công ty', 'facebook', 'fb', 'page', 'tiktok', 'zalo', 'zalo oa', 'zalo_oa', 'website', 'hotline']) {
    assert.equal(normalizeCommissionCustomerSource(raw), 'company', `Expected company for "${raw}"`);
  }

  for (const raw of ['', null, undefined, 'all', 'other_channel']) {
    assert.equal(normalizeCommissionCustomerSource(raw), 'company', `Expected default fallback company for "${String(raw)}"`);
  }
});

test('v6.11.3 [TC02] Split customerSource (personal vs company) base commission across NV004/NV011/NV016/NV023 + split retroactive catch-up', async () => {
  const { computeCommission2027Engine } = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const rules = [
    {
      staffId: 'NV004',
      staffName: 'Sale NV004',
      role: 'sales',
      branch: 'VPHN',
      tiers: [
        { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 30, label: 'Cá nhân 30%' },
        { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20, label: 'Công ty 20%' }
      ],
      retentionEnabled: false
    },
    {
      staffId: 'NV011',
      staffName: 'Sale NV011',
      role: 'sales',
      branch: 'VPHN',
      profitTiers: [
        { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 30 },
        { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }
      ],
      retentionEnabled: false
    },
    {
      staffId: 'NV016',
      staffName: 'Sale NV016',
      role: 'sales',
      branch: 'VPHN',
      tiers: [
        { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 },
        { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }
      ],
      retentionEnabled: false
    },
    {
      staffId: 'NV023',
      staffName: 'Sale NV023',
      role: 'sales',
      branch: 'VPĐN',
      tiers: [
        { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 },
        { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 10 }
      ],
      retentionEnabled: false
    }
  ];

  const w1 = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    rules,
    orders: [
      // NV004: 10M personal (30% = 3M) + 20M fb/company (20% = 4M) + 5M missing source -> company (20% = 1M) => 8M
      { orderCode: 'O04-P', staffId: 'NV004', customerSource: 'Khách cá nhân', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 10000000 },
      { orderCode: 'O04-C1', staffId: 'NV004', customerSource: 'fb', bookingDate: '2027-01-06', eligibleDate: '2027-01-11', isFullyPaid: true, orderProfitVnd: 20000000 },
      { orderCode: 'O04-C2', staffId: 'NV004', bookingDate: '2027-01-07', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 5000000 },

      // NV011: 10M ctv_personal (30% = 3M) + 20M zalo oa (25% = 5M) => 8M
      { orderCode: 'O11-P', staffId: 'NV011', customerSource: 'ctv_personal', bookingDate: '2027-01-08', eligibleDate: '2027-01-15', isFullyPaid: true, orderProfitVnd: 10000000 },
      { orderCode: 'O11-C', staffId: 'NV011', customerSource: 'zalo oa', bookingDate: '2027-01-09', eligibleDate: '2027-01-16', isFullyPaid: true, orderProfitVnd: 20000000 },

      // NV016: 40M self (25% = 10M) + 60M website (20% = 12M) => 22M
      { orderCode: 'O16-P', staffId: 'NV016', customerSource: 'self', bookingDate: '2027-01-10', eligibleDate: '2027-01-18', isFullyPaid: true, orderProfitVnd: 40000000 },
      { orderCode: 'O16-C', staffId: 'NV016', customerSource: 'website', bookingDate: '2027-01-11', eligibleDate: '2027-01-19', isFullyPaid: true, orderProfitVnd: 60000000 },

      // NV023: 15M personal (20% = 3M) + 25M tiktok (10% = 2.5M) => 5.5M
      { orderCode: 'O23-P', staffId: 'NV023', customerSource: 'personal', bookingDate: '2027-01-12', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 15000000 },
      { orderCode: 'O23-C', staffId: 'NV023', customerSource: 'tiktok', bookingDate: '2027-01-13', eligibleDate: '2027-01-21', isFullyPaid: true, orderProfitVnd: 25000000 }
    ]
  });

  const r04 = w1.rows.find((r) => r.staffId === 'NV004');
  assert.equal(r04.splitByCustomerSource, true);
  assert.equal(r04.orderProfitVnd, 35000000);
  assert.equal(r04.baseCommissionVnd, 8000000);
  assert.equal(r04.sourceBreakdown.personal.profitVnd, 10000000);
  assert.equal(r04.sourceBreakdown.personal.commissionVnd, 3000000);
  assert.equal(r04.sourceBreakdown.company.orderCount, 2);
  assert.equal(r04.sourceBreakdown.company.profitVnd, 25000000);
  assert.equal(r04.sourceBreakdown.company.commissionVnd, 5000000);

  const r11 = w1.rows.find((r) => r.staffId === 'NV011');
  assert.equal(r11.baseCommissionVnd, 8000000);
  assert.equal(r11.sourceBreakdown.personal.ratePct, 30);
  assert.equal(r11.sourceBreakdown.company.ratePct, 25);

  const r16 = w1.rows.find((r) => r.staffId === 'NV016');
  assert.equal(r16.baseCommissionVnd, 22000000);
  assert.equal(r16.tierRatePct, 22);

  const r23 = w1.rows.find((r) => r.staffId === 'NV023');
  assert.equal(r23.baseCommissionVnd, 5500000);
  assert.equal(r23.sourceBreakdown.personal.commissionVnd, 3000000);
  assert.equal(r23.sourceBreakdown.company.commissionVnd, 2500000);

  // Wave 2 late payment for NV004 (booked 2027-01, settled 2027-02):
  // +10M personal (30% = +3M) + +10M hotline/company (20% = +2M) => exact retro delta +5,000,000 (0 double count!)
  const w2 = computeCommission2027Engine({
    payoutPeriod: '2027-02',
    rules: [rules[0]],
    bookingMonthLedger: w1.nextBookingMonthLedger,
    orders: [
      { orderCode: 'O04-LATE-P', staffId: 'NV004', customerSource: 'ca nhan', bookingDate: '2027-01-26', eligibleDate: '2027-02-04', isFullyPaid: true, orderProfitVnd: 10000000 },
      { orderCode: 'O04-LATE-C', staffId: 'NV004', customerSource: 'hotline', bookingDate: '2027-01-27', eligibleDate: '2027-02-05', isFullyPaid: true, orderProfitVnd: 10000000 }
    ]
  });
  const r04w2 = w2.rows.find((r) => r.staffId === 'NV004');
  assert.equal(r04w2.retroactiveAdjustmentVnd, 5000000);
  assert.equal(w2.nextBookingMonthLedger.NV004['2027-01'].cumulativeProfitVnd, 55000000);
  assert.equal(w2.nextBookingMonthLedger.NV004['2027-01'].cumulativeCreditedVnd, 13000000);
  assert.equal(w2.nextBookingMonthLedger.NV004['2027-01'].bySource.personal.cumulativeCreditedVnd, 6000000);
  assert.equal(w2.nextBookingMonthLedger.NV004['2027-01'].bySource.company.cumulativeCreditedVnd, 7000000);
});

test('v6.11.3 [TC03] Non-split NV019 cumulative full-profit tier & retroactive catch-up preserved 100% + single-source tier fallback intact', async () => {
  const { computeCommission2027Engine } = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const nv19Rule = {
    staffId: 'NV019',
    role: 'sales',
    branch: 'VPĐN',
    tiers: [
      { customerSource: 'all', minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
      { customerSource: 'all', minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
    ],
    retentionEnabled: false
  };
  const singleSourceRule = {
    staffId: 'NV010',
    role: 'sales',
    branch: 'VPHN',
    profitTiers: [{ label: 'Khách cá nhân', customerSource: 'self_found', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }],
    retentionEnabled: false
  };

  const w1 = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    rules: [nv19Rule, singleSourceRule],
    orders: [
      { staffId: 'NV019', customerSource: 'personal', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 80000000 },
      { staffId: 'NV010', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 40000000 }
    ]
  });
  const r19w1 = w1.rows.find((r) => r.staffId === 'NV019');
  assert.equal(r19w1.splitByCustomerSource, false);
  assert.equal(r19w1.baseCommissionVnd, 16000000);
  const r10w1 = w1.rows.find((r) => r.staffId === 'NV010');
  assert.equal(r10w1.splitByCustomerSource, false);
  assert.equal(r10w1.baseCommissionVnd, 10000000);

  // Wave 2 lifts NV019 2027-01 from 80M (20%=16M) to 105M (25%=26.25M) => retro delta = +10,250,000
  const w2 = computeCommission2027Engine({
    payoutPeriod: '2027-02',
    rules: [nv19Rule],
    bookingMonthLedger: w1.nextBookingMonthLedger,
    orders: [
      { staffId: 'NV019', customerSource: 'company', bookingDate: '2027-01-25', eligibleDate: '2027-02-05', isFullyPaid: true, orderProfitVnd: 25000000 }
    ]
  });
  assert.equal(w2.rows[0].retroactiveAdjustmentVnd, 10250000);
  assert.equal(16000000 + 10250000, 26250000);
});

test('v6.11.3 [TC04] KPI Exceed Bonus (+5% * (LN - KPI)) across PENALTY_95, HARD_GATE_100, standard KPI, NO_KPI & unset kpiBonusPct', async () => {
  const { computeCommission2027Engine } = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const res = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    rules: [
      // NV016: PENALTY_95 + split 25%/20% + kpiBonusPct=5 + 5% retention -> 120M profit > 100M KPI => +1M bonus
      {
        staffId: 'NV016',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        tiers: [
          { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 },
          { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }
        ],
        retentionEnabled: true,
        retentionPct: 5
      },
      // NV017: PENALTY_95 + kpiBonusPct=5, profit 96M (96% KPI) -> 0 penalty, 0 bonus
      {
        staffId: 'NV017',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        flatRatePct: 20,
        retentionEnabled: false
      },
      // NV018: PENALTY_95 + kpiBonusPct=5, profit 94M (<95% KPI) -> penalty 50,000, bonus 0
      {
        staffId: 'NV018',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        flatRatePct: 20,
        retentionEnabled: false
      },
      // NV021: HARD_GATE_100 + kpiBonusPct=5, profit 110M (>100M KPI) -> gate passed + 500,000 bonus
      {
        staffId: 'NV021',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'HARD_GATE_100',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        flatRatePct: 20,
        retentionEnabled: false
      },
      // NV012: standard KPI group + kpiBonusPct=5, profit 100M (exact KPI) -> 0 bonus
      {
        staffId: 'NV012',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        flatRatePct: 20,
        retentionEnabled: false
      },
      // NV014: NO_KPI even with kpiBonusPct=5 -> 0 bonus
      {
        staffId: 'NV014',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'NO_KPI',
        kpiTargetVnd: 100000000,
        kpiBonusPct: 5,
        flatRatePct: 20,
        retentionEnabled: false
      },
      // NV015: KPI set, kpiBonusPct unset -> 0 bonus (backward compatibility!)
      {
        staffId: 'NV015',
        role: 'sales',
        branch: 'VPHN',
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 100000000,
        flatRatePct: 20,
        retentionEnabled: false
      }
    ],
    orders: [
      // NV016: 40M personal (25% = 10M) + 80M company (20% = 16M) = 120M profit, 26M base + 1M kpiBonus = 27M gross
      { staffId: 'NV016', customerSource: 'personal', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 40000000 },
      { staffId: 'NV016', customerSource: 'facebook', bookingDate: '2027-01-06', eligibleDate: '2027-01-11', isFullyPaid: true, orderProfitVnd: 80000000 },
      { staffId: 'NV017', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 96000000 },
      { staffId: 'NV018', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 94000000 },
      { staffId: 'NV021', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 110000000 },
      { staffId: 'NV012', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 100000000 },
      { staffId: 'NV014', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 150000000 },
      { staffId: 'NV015', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 150000000 }
    ],
    qrTingeeRewardByStaff: {
      NV016: { payoutVnd: 300000, pointsRedeemed: 300, carryOverPoints: 0 }
    }
  });

  const r16 = res.rows.find((r) => r.staffId === 'NV016');
  assert.equal(r16.baseCommissionVnd, 26000000);
  assert.equal(r16.kpiPenaltyVnd, 0);
  assert.equal(r16.kpiBonusVnd, 1000000);
  assert.equal(r16.grossCommissionVnd, 27000000);
  // 5% retention on 27,000,000 = 1,350,000; + 300,000 QR Tingee (0% retention) = 25,950,000
  assert.equal(r16.retained5PctVnd, 1350000);
  assert.equal(r16.netPayableThisPeriodVnd, 25950000);

  const r17 = res.rows.find((r) => r.staffId === 'NV017');
  assert.equal(r17.kpiPenaltyVnd, 0);
  assert.equal(r17.kpiBonusVnd, 0);

  const r18 = res.rows.find((r) => r.staffId === 'NV018');
  assert.equal(r18.kpiPenaltyVnd, 50000);
  assert.equal(r18.kpiBonusVnd, 0);

  const r21 = res.rows.find((r) => r.staffId === 'NV021');
  assert.equal(r21.kpiGatePassed, true);
  assert.equal(r21.baseCommissionVnd, 22000000);
  assert.equal(r21.kpiBonusVnd, 500000);
  assert.equal(r21.grossCommissionVnd, 22500000);

  assert.equal(res.rows.find((r) => r.staffId === 'NV012').kpiBonusVnd, 0);
  assert.equal(res.rows.find((r) => r.staffId === 'NV014').kpiBonusVnd, 0);
  assert.equal(res.rows.find((r) => r.staffId === 'NV015').kpiBonusVnd, 0);
});

test('v6.11.3 [TC05] NV005 Lan Anh adds personal/company booking commission on top of +1% confirmed company net profit (0% retention) & preserves PENDING_CONFIRMATION when unconfirmed', async () => {
  const { computeCommission2027Engine } = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const nv005RuleWithTiers = {
    staffId: 'NV005',
    staffName: 'Kế toán Lan Anh',
    role: 'accountant_general',
    branch: 'HQ',
    exceptionType: 'COMPANY_NET_PROFIT_1PCT',
    exceptionRatePct: 1,
    tiers: [
      { customerSource: 'personal', minProfitVnd: 0, maxProfitVnd: null, ratePct: 30 },
      { customerSource: 'company', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }
    ]
  };

  const nv005Orders = [
    { orderCode: 'LA-P1', staffId: 'NV005', customerSource: 'personal', bookingDate: '2027-01-08', eligibleDate: '2027-01-15', isFullyPaid: true, orderProfitVnd: 10000000 },
    { orderCode: 'LA-C1', staffId: 'NV005', customerSource: 'company', bookingDate: '2027-01-09', eligibleDate: '2027-01-16', isFullyPaid: true, orderProfitVnd: 15000000 }
  ];

  // 1. Confirmed prev-month company net profit = 500M (1% = 5M) + personal 10M*30% (3M) + company 15M*20% (3M) = 11M + 100k QR = 11.1M (0% retention!)
  const confirmed = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    confirmedCompanyNetProfitPrevMonth: 500000000,
    companyNetProfitPrevMonthConfirmed: true,
    rules: [nv005RuleWithTiers],
    orders: nv005Orders,
    qrTingeeRewardByStaff: { NV005: { payoutVnd: 100000, pointsRedeemed: 100, carryOverPoints: 0 } }
  });
  const rowOk = confirmed.rows[0];
  assert.equal(rowOk.statusCode, 'READY');
  assert.equal(rowOk.companyNetProfitBonusVnd, 5000000);
  assert.equal(rowOk.bookingProfitVnd, 25000000);
  assert.equal(rowOk.bookingCommissionVnd, 6000000);
  assert.equal(rowOk.baseCommissionVnd, 11000000);
  assert.equal(rowOk.grossCommissionVnd, 11000000);
  assert.equal(rowOk.retentionPct, 0);
  assert.equal(rowOk.retained5PctVnd, 0);
  assert.equal(rowOk.netPayableThisPeriodVnd, 11100000);

  // 2. Unconfirmed prev-month company net profit -> stays PENDING_CONFIRMATION with netPayableThisPeriodVnd=null
  const pending = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    confirmedCompanyNetProfitPrevMonth: null,
    companyNetProfitPrevMonthConfirmed: false,
    rules: [nv005RuleWithTiers],
    orders: nv005Orders
  });
  const rowPending = pending.rows[0];
  assert.equal(rowPending.statusCode, 'PENDING_CONFIRMATION');
  assert.equal(rowPending.netPayableThisPeriodVnd, null);
  assert.equal(rowPending.bookingCommissionVnd, 6000000);

  // 3. No booking orders -> 100% backward compatible (1% * 500M = 5M)
  const noOrders = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    confirmedCompanyNetProfitPrevMonth: 500000000,
    companyNetProfitPrevMonthConfirmed: true,
    rules: [nv005RuleWithTiers],
    orders: []
  });
  assert.equal(noOrders.rows[0].netPayableThisPeriodVnd, 5000000);
  assert.equal(noOrders.rows[0].bookingCommissionVnd, 0);
});

test('v6.11.3 [TC06] normalizeFinanceLiveConfig & save_finance_live_config preserve commission2027LiveEnabled without wiping it', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsConfig = await importEsm('functions', 'api', 'ops-config.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct unit checks
  assert.equal(opsConfig.normalizeFinanceLiveConfig({}, {}).commission2027LiveEnabled, false);
  assert.equal(
    opsConfig.normalizeFinanceLiveConfig({ commission2027LiveEnabled: true }, { vatRate: 8 }).commission2027LiveEnabled,
    true,
    'Unrelated finance config patch MUST preserve commission2027LiveEnabled: true'
  );
  assert.equal(
    opsConfig.normalizeFinanceLiveConfig({ commission2027LiveEnabled: false }, { commission2027LiveEnabled: true }).commission2027LiveEnabled,
    true
  );
  assert.equal(
    opsConfig.normalizeFinanceLiveConfig({ commission2027LiveEnabled: true }, { commission2027LiveEnabled: false }).commission2027LiveEnabled,
    false
  );

  // End-to-end RS256 HTTP save_finance_live_config check
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      commission2027LiveEnabled: true
    }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    staffId: 'NV001',
    staffRole: 'super_admin',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'uid-founder',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });

  const req = new Request('https://ctv.timestravel.vn/api/ops-config', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify({
      action: 'save_finance_live_config',
      financeLiveConfig: {
        vatRuleConfigured: true,
        vatRate: 8
      }
    })
  });

  const res = await opsConfig.onRequestPost({
    request: req,
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: pem,
      SESSION_HMAC_SECRET: 'v6113-test-secret'
    },
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.financeLiveConfig.vatRate, 0.08);
  assert.equal(json.financeLiveConfig.commission2027LiveEnabled, true, 'HTTP save_finance_live_config MUST preserve commission2027LiveEnabled');
  assert.equal(plat.getDoc('ops_system_config/default').financeLiveConfig.commission2027LiveEnabled, true);
});

test('v6.11.3 [TC07] Static hygiene: Zero Unicode Emoji & Zero External CDN across owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  for (const rel of [
    'functions/_lib/opsFinanceSchema.js',
    'functions/api/ops-config.js',
    'tests/v6113_commission_engine_100pct.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must contain Zero Unicode Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain Zero External CDN`);
  }
});
