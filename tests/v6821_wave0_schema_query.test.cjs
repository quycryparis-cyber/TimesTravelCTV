'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { repoFileUrl } = require('./_portable.cjs');

test('v6.8.20 Wave 0 [1/3]: Canonical Staff ID (^NV\\d{3,}$) & legacy/canonical supplier code validation', async () => {
  const schema = await import(repoFileUrl('functions/_lib/opsSchema.js'));

  assert.equal(schema.isCanonicalStaffId('NV001'), true);
  assert.equal(schema.isCanonicalStaffId('nv009'), true);
  assert.equal(schema.normalizeCanonicalStaffId('  nv999  '), 'NV999');
  assert.equal(schema.isCanonicalStaffId('NV1000'), true);
  assert.equal(schema.isCanonicalStaffId('NV12'), false, 'Must require at least 3 digits');
  assert.equal(schema.isCanonicalStaffId('sales@timestravel.vn'), false, 'Email must NEVER pass as Staff ID');
  assert.equal(schema.isCanonicalStaffId(''), false);

  // Preserve 100% legacy NCC-000070 codes alongside canonical KS0001/XE0001/...
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('NCC-000070'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('KS0001'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('XE0012'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('VE0003'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('MB0004'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('LT0005'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('KHAC0006'), true);
  assert.equal(schema.isLegacyOrCanonicalSupplierCode('INVALID'), false);
});

test('v6.8.20 Wave 0 [2/3]: 4 independent fund groups + legacyCommitVoucherPending (0 fake labels) + commit_voucher filter alias', async () => {
  const schema = await import(repoFileUrl('functions/_lib/opsSchema.js'));

  // 1) Multi-select Commit + Top Account -> exact 2 flags, NOT legacy pending
  const multi = schema.normalizeSupplierFundGroupsV6820({ fundGroups: ['commit', 'Top Account'] });
  assert.deepEqual(multi.fundGroups, ['commit', 'top_account']);
  assert.equal(multi.hasCommit, true);
  assert.equal(multi.hasTopAccount, true);
  assert.equal(multi.hasVoucher, false);
  assert.equal(multi.hasQuyOm, false);
  assert.equal(multi.hasCommitVoucher, true);
  assert.equal(multi.legacyCommitVoucherPending, false);
  assert.equal(schema.matchesSupplierFundGroupFilter(multi, ['commit_voucher']), true);
  assert.equal(schema.matchesSupplierFundGroupFilter(multi, ['top_account']), true);
  assert.equal(schema.matchesSupplierFundGroupFilter(multi, ['quy_om']), false);

  // 2) Legacy ambiguous commit_voucher -> preserves membership via legacyCommitVoucherPending without fake-assigning Commit/Voucher/Top Account!
  const legacy = schema.normalizeSupplierFundGroupsV6820({ fundGroups: ['commit_voucher'], hasCommitVoucher: true });
  assert.deepEqual(legacy.fundGroups, []);
  assert.equal(legacy.hasCommit, false);
  assert.equal(legacy.hasVoucher, false);
  assert.equal(legacy.hasTopAccount, false);
  assert.equal(legacy.hasCommitVoucher, true);
  assert.equal(legacy.legacyCommitVoucherPending, true);
  assert.equal(schema.matchesSupplierFundGroupFilter(legacy, ['commit_voucher']), true, 'Legacy alias commit_voucher must keep matching');
  assert.equal(schema.matchesSupplierFundGroupFilter(legacy, ['commit']), false, 'Must NOT fake-assign Commit');

  // 3) Quy Om only -> never enters Commit/Voucher
  const qom = schema.normalizeSupplierFundGroupsV6820({ fundGroups: ['quy_om'] });
  assert.deepEqual(qom.fundGroups, ['quy_om']);
  assert.equal(qom.hasCommitVoucher, false);
  assert.equal(schema.matchesSupplierFundGroupFilter(qom, ['commit_voucher']), false);
  assert.equal(schema.matchesSupplierFundGroupFilter(qom, ['quy_om']), true);
});

test('v6.8.20 Wave 0 [3/3]: fsRunQuery chunks IN > 30 with zero orderBy & falls back cleanly to listCollectionBounded on mock 404', async () => {
  const { fsRunQuery } = await import(repoFileUrl('functions/_lib/opsFirestore.js'));
  const env = { FIREBASE_PROJECT_ID: 'demo-proj' };

  // A) 35 supplier codes -> 2 chunked :runQuery requests (30 + 5), zero orderBy
  const seenBodies = [];
  const fetcherOk = async (url, init) => {
    assert.ok(url.endsWith(':runQuery'));
    const body = JSON.parse(init.body);
    assert.equal(body.structuredQuery.orderBy, undefined, 'Must NEVER include orderBy (0 composite index)');
    seenBodies.push(body.structuredQuery.where.fieldFilter.value.arrayValue.values.length);
    return {
      ok: true,
      status: 200,
      async json() {
        return [
          {
            document: {
              name: `projects/demo-proj/databases/(default)/documents/ops_order_items/IT_${seenBodies.length}`,
              fields: { supplierCode: { stringValue: `KS000${seenBodies.length}` } }
            }
          }
        ];
      }
    };
  };

  const codes35 = Array.from({ length: 35 }, (_, i) => `KS${String(i + 1).padStart(4, '0')}`);
  const res1 = await fsRunQuery(env, 'tok', 'ops_order_items', { fieldPath: 'supplierCode', op: 'IN', values: codes35 }, fetcherOk);
  assert.equal(res1.driver, 'run_query');
  assert.deepEqual(seenBodies, [30, 5]);
  assert.equal(res1.docs.length, 2);

  // B) Mock that does NOT support :runQuery -> automatic fallback to listCollectionBounded with exact filter
  const fetcherFallback = async (url) => {
    if (url.endsWith(':runQuery')) return { ok: false, status: 404, async json() { return {}; } };
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          documents: [
            { name: 'projects/demo-proj/databases/(default)/documents/ops_order_items/A', fields: { supplierCode: { stringValue: 'NCC-000070' } } },
            { name: 'projects/demo-proj/databases/(default)/documents/ops_order_items/B', fields: { supplierCode: { stringValue: 'KS9999' } } }
          ]
        };
      }
    };
  };

  const res2 = await fsRunQuery(env, 'tok', 'ops_order_items', { fieldPath: 'supplierCode', op: 'IN', values: ['NCC-000070'] }, fetcherFallback);
  assert.equal(res2.driver, 'fallback_bounded');
  assert.equal(res2.docs.length, 1);
  assert.equal(res2.docs[0].id, 'A');
});
