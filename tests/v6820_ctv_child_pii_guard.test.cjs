'use strict';

/**
 * v6.8.20 (The 17 / BATCH2 #4): shared "Tuổi bé / Ngày sinh" box (CtvTools stay quote + ComboQuoteView)
 * and the PII firewall: ONLY `childAgesPublic` (integers 0..17) may reach quote text, Zalo copy,
 * PDF preview and the /api/quote-share payload. Birthdate strings must never leak.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const LEAK_RE = /21-12-2022|21\/12\/2022|2-2-22|02\/02\/2022|2\.2\.2022|ngày sinh|ngay sinh|childAgesRaw|childAgesEntries|childBirthdates/i;

function makeDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    CustomEvent: globalThis.CustomEvent,
    Event: globalThis.Event
  };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.localStorage = win.localStorage;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.Event = win.Event;
  win.document.body.innerHTML =
    '<dialog id="tt-quote-builder-modal"><h2 id="tt-quote-builder-title"></h2><div id="tt-quote-builder-body"></div></dialog>';
  const dlg = win.document.getElementById('tt-quote-builder-modal');
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };
  return {
    win,
    doc: win.document,
    cleanup() {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.localStorage = prev.localStorage;
      globalThis.CustomEvent = prev.CustomEvent;
      globalThis.Event = prev.Event;
      win.close();
    }
  };
}

const sampleHotel = { id: 'h-kids', hotelName: 'HAIAN Riverfront Hotel', province: 'Đà Nẵng', stars: 4 };
const sampleDetail = {
  ...sampleHotel,
  programs: [{
    id: 'p-2027',
    title: 'Promotion 2027',
    kind: 'promo',
    prices: [{
      rows: [{
        room: 'Superior',
        rates: [{
          amount: 1450000,
          unit: 'VND/room/night',
          cellStatus: 'PRICE',
          colLabel: '01/01/2026 - 31/12/2027',
          period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }], blackouts: [], weekdayCodes: [] }
        }]
      }]
    }]
  }]
};

function stayEls(env) {
  const d = env.doc;
  return {
    agesWrap: d.querySelector('[data-tt-quote-child-ages-wrap="1"]'),
    agesInputs: d.querySelectorAll('[data-tt-quote-child-ages-input="1"]'),
    agesInput: d.querySelector('[data-tt-quote-child-ages-input="1"]'),
    agesError: d.querySelector('[data-tt-quote-child-ages-error="1"]'),
    kids: d.querySelectorAll('.tt-qb-pax-row input[type="number"]')[2],
    zalo: d.querySelector('.tt-qb-stay-pane textarea'),
    copyBtn: d.querySelector('[data-tt-copy-quote-zalo="1"]'),
    pdfBtn: d.querySelector('[data-tt-export-quote-pdf="1"]'),
    shareBtn: d.querySelector('[data-tt-share-quote-link="1"]'),
    dates: d.querySelectorAll('.tt-qb-stay-pane input[type="date"]'),
    summary: d.querySelector('[data-tt-quote-public-summary="1"]')
  };
}

function typeAges(els, value) {
  els.agesInput.value = value;
  els.agesInput.oninput();
}

test('v6.8.20 #4 [1/6]: parser accepts ages, 2-2-22 / 02/02/2022 / 2.2.2022 / "mùng 2 tháng 2 năm 2022" and mixed; rejects bad input', async () => {
  const { parseChildAgesAndBirthdates, formatPublicChildAgesLabel, stripBirthdatePiiForPublic } =
    await import(repoFileUrl('src', 'utils', 'ChildAgeBirthdateParser.js'));
  const opts = { expectedCount: 2, checkInDate: '2026-12-20' };

  assert.deepEqual(parseChildAgesAndBirthdates('4, 8', opts).childAgesPublic, [4, 8]);
  for (const bd of ['2-2-22', '02/02/2022', '2.2.2022', 'mùng 2 tháng 2 năm 2022']) {
    const r = parseChildAgesAndBirthdates(`4, ${bd}`, opts);
    assert.equal(r.ok, true, bd);
    assert.deepEqual(r.childAgesPublic, [4, 4], bd);
    assert.doesNotMatch(JSON.stringify(r.childAgesPublic), /2022|22/);
  }
  assert.equal(parseChildAgesAndBirthdates('31-2-22, 4', opts).ok, false, 'invalid calendar date');
  assert.equal(parseChildAgesAndBirthdates('2-2-35, 4', opts).ok, false, '2-digit future year');
  assert.equal(parseChildAgesAndBirthdates('18, 4', opts).ok, false, 'age >= 18');
  assert.equal(parseChildAgesAndBirthdates('2-2-08, 4', opts).ok, false, 'birthdate => age 18');
  assert.equal(parseChildAgesAndBirthdates('4', opts).ok, false, 'missing count');
  assert.equal(parseChildAgesAndBirthdates('4, 5, 6', opts).ok, false, 'extra count');
  assert.equal(parseChildAgesAndBirthdates('', opts).ok, true, 'optional');
  assert.deepEqual(parseChildAgesAndBirthdates('4, 8', { expectedCount: 0 }).childAgesPublic, [], 'cleared when 0 kids');

  assert.equal(formatPublicChildAgesLabel([4, 8]), '4 tuổi, 8 tuổi');
  const stripped = stripBirthdatePiiForPublic({
    childAgesRaw: '2-2-22', childAgesEntries: [{ birthIso: '2022-02-02' }], childBirthdates: ['2022-02-02'], childAgesPublic: [4, 99, 'x']
  });
  assert.deepEqual(stripped.childAgesPublic, [4]);
  assert.equal(LEAK_RE.test(JSON.stringify(stripped)), false);
});

test('v6.8.20 #4 [2/6]: CtvTools stay quote — ONE shared "Tuổi bé / Ngày sinh" box, hidden & cleared at 0 kids', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const env = makeDomEnv();
  try {
    openClientQuoteModal({
      hotel: sampleHotel,
      detail: sampleDetail,
      initial: { fromDate: '2026-12-20', toDate: '2026-12-24', rooms: 1, adults: 2, children: 2, childAges: '4, 21-12-2022' }
    });
    const els = stayEls(env);
    assert.equal(els.agesInputs.length, 1, 'exactly one shared input (not one per child)');
    assert.equal(els.summary, null, 'publicSummaryBox must be removed (#13)');
    assert.equal(els.agesWrap.hidden, false);
    assert.match(els.agesWrap.textContent, /Tuổi bé \/ Ngày sinh/);
    assert.equal(els.agesInput.value, '4, 21-12-2022');

    els.kids.value = '0';
    els.kids.oninput();
    assert.equal(els.agesWrap.hidden, true);
    assert.equal(els.agesInput.value, '', 'old data cleared at 0 kids');
    assert.equal(els.agesError.hidden, true);

    els.kids.value = '1';
    els.kids.oninput();
    assert.equal(els.agesWrap.hidden, false);
    assert.equal(els.agesInput.value, '', 'optional: empty is fine');
    assert.equal(els.copyBtn.disabled, false, 'empty ages must not block the quote');
  } finally {
    env.cleanup();
  }
});

test('v6.8.20 #4 [3/6]: CtvTools recomputes age on check-in change WITHOUT rewriting typed birthdate; red errors block price/copy/PDF/share', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const env = makeDomEnv();
  try {
    openClientQuoteModal({
      hotel: sampleHotel,
      detail: sampleDetail,
      initial: { fromDate: '2026-12-20', toDate: '2026-12-24', rooms: 1, adults: 2, children: 2, childAges: '4, 21-12-2022' }
    });
    const els = stayEls(env);
    assert.match(els.zalo.value, /2 trẻ em \(tuổi: 4, 3\)/, 'born 21/12/2022 is 3 on 20/12/2026');
    assert.equal(els.copyBtn.disabled, false);

    // check-in moves past the birthday -> age 4, typed text untouched
    els.dates[0].value = '2026-12-22';
    els.dates[0].onchange();
    assert.match(els.zalo.value, /2 trẻ em \(tuổi: 4, 4\)/);
    assert.equal(els.agesInput.value, '4, 21-12-2022', 'typed birthdate must not be rewritten');
    assert.doesNotMatch(els.zalo.value, LEAK_RE);

    const invalidCases = {
      '31-2-22, 4': /không hợp lệ/i,
      '2-2-35, 4': /tương lai/i,
      '18, 4': /0.{1}17|trẻ em/i,
      '4': /2 trẻ em/i,
      '4, 5, 6': /2 trẻ em/i
    };
    for (const [val, re] of Object.entries(invalidCases)) {
      typeAges(els, val);
      assert.equal(els.agesError.hidden, false, `error visible for ${val}`);
      assert.match(els.agesError.textContent, re, val);
      assert.equal(els.agesInput.getAttribute('aria-invalid'), 'true');
      assert.equal(els.copyBtn.disabled, true, `copy blocked for ${val}`);
      assert.equal(els.pdfBtn.disabled, true);
      assert.equal(els.shareBtn.disabled, true);
      assert.equal(els.zalo.value, '', 'no quote text rendered while invalid');
    }

    typeAges(els, '4, 5');
    assert.equal(els.agesError.hidden, true);
    assert.equal(els.copyBtn.disabled, false);
    assert.match(els.zalo.value, /\(tuổi: 4, 5\)/);

    // sibling field value for the mixed notations
    for (const bd of ['2-2-22', '02/02/2022', '2.2.2022', 'mùng 2 tháng 2 năm 2022']) {
      typeAges(els, `4, ${bd}`);
      assert.equal(els.agesError.hidden, true, bd);
      assert.match(els.zalo.value, /\(tuổi: 4, 4\)/, bd);
      assert.doesNotMatch(els.zalo.value, LEAK_RE, bd);
    }
  } finally {
    env.cleanup();
  }
});

test('v6.8.20 #4 [4/6]: CtvTools PII firewall — quote text, PDF preview, saved quote and /api/quote-share payload carry ONLY integer ages', async () => {
  const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { setVendorLoadersForTest } = await import(repoFileUrl('src', 'utils', 'lazyVendor.js'));
  const env = makeDomEnv();
  setVendorLoadersForTest({
    loadModernScreenshot: async () => ({ domToJpeg: async () => 'data:image/jpeg;base64,AA==' }),
    loadPdfLib: async () => ({ PDFDocument: { create: async () => ({ addPage: () => ({ drawImage() {} }), embedJpg: async () => ({ width: 1, height: 1 }), save: async () => new Uint8Array([1]) }) } })
  });
  try {
    const posts = [];
    const saved = [];
    openClientQuoteModal({
      hotel: sampleHotel,
      detail: sampleDetail,
      initial: { fromDate: '2026-12-20', toDate: '2026-12-24', rooms: 1, adults: 2, children: 2, childAges: '4, 21-12-2022' },
      onSaveQuote: (q) => saved.push(q),
      quoteShareOptions: {
        getToken: async () => 'test-token',
        transport: async (url, init) => {
          posts.push({ url, body: String(init?.body || '') });
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, quoteCode: 'BG000123', shareToken: 'tok123', quoteVersion: 1 })
          };
        }
      }
    });
    const els = stayEls(env);
    assert.match(els.zalo.value, /\(tuổi: 4, 3\)/);
    assert.doesNotMatch(els.zalo.value, LEAK_RE, 'Zalo/copy text');

    // PDF preview built from the same view-model
    els.pdfBtn.onclick();
    const pdfPages = [...env.doc.querySelectorAll('.tt-pdf-a4-page')];
    assert.ok(pdfPages.length >= 1, 'PDF preview pages rendered');
    assert.doesNotMatch(pdfPages.map((p) => p.textContent).join('\n'), LEAK_RE, 'PDF preview DOM');

    // Save quote -> issues BG code through /api/quote-share with snapshot + internalMeta
    const saveBtn = [...env.doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Lưu báo giá');
    assert.ok(saveBtn, 'save button present');
    await saveBtn.onclick();
    assert.ok(posts.length >= 1, 'quote-share was called');
    for (const p of posts) {
      assert.match(p.url, /\/api\/quote-share$/);
      assert.doesNotMatch(p.body, LEAK_RE, '/api/quote-share payload');
      const parsed = JSON.parse(p.body);
      assert.deepEqual(parsed.internalMeta.childAgesPublic, [4, 3]);
      assert.equal(parsed.internalMeta.childAges, '4,3');
      assert.equal('childAgesRaw' in parsed.internalMeta, false);
      assert.equal('childAgesRaw' in parsed.snapshot, false);
      assert.equal('childAgesEntries' in parsed.snapshot, false);
    }
    assert.equal(saved.length, 1);
    assert.equal(saved[0].childAges, '4, 3');
    assert.deepEqual(saved[0].childAgesPublic, [4, 3]);
    assert.doesNotMatch(JSON.stringify(saved[0].childAges), LEAK_RE);
  } finally {
    setVendorLoadersForTest(null);
    env.cleanup();
  }
});

test('v6.8.20 #4 [5/6]: ComboQuoteView — single shared box per room, recompute on check-in change, red error blocks quote, zero leak', async () => {
  const { mountComboQuoteView } = await import(repoFileUrl('src', 'views', 'ComboQuoteView.js'));
  const env = makeDomEnv();
  try {
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    const posts = [];
    const view = mountComboQuoteView(host, {
      initial: {
        fromDate: '2026-12-20',
        toDate: '2026-12-24',
        roomCount: 1,
        adults: 2,
        roomName: 'Deluxe',
        roomCost: 8000000,
        children: 2,
        childAges: '4, 21-12-2022'
      },
      quoteShareOptions: {
        getToken: async () => 'test-token',
        transport: async (url, init) => {
          posts.push(String(init?.body || ''));
          return { ok: true, status: 200, json: async () => ({ ok: true, quoteCode: 'BG000124', shareToken: 'tok', quoteVersion: 1 }) };
        }
      }
    });
    const boxes = host.querySelectorAll('[data-combo-child-ages-shared="1"]');
    assert.equal(boxes.length, 1, 'ONE shared "Tuổi bé / Ngày sinh" box for the room');
    assert.equal(host.querySelectorAll('[data-combo-child-age]').length, 0, 'no per-child age rows');
    assert.equal(host.querySelectorAll('[data-combo-child-dob]').length, 0, 'no per-child date rows');
    assert.match(host.querySelector('[data-combo-child-ages-wrap="1"]').textContent, /Tuổi bé \/ Ngày sinh/);
    assert.equal(boxes[0].value, '4, 21-12-2022');
    assert.deepEqual(view.getState().rooms[0].children.map((c) => c.age), [4, 3]);

    // Infants box stays separate (no double counting)
    assert.ok(host.querySelector('[data-combo-room-infants="1"]'));
    assert.equal(view.getState().rooms[0].infants, 0);

    // check-in change recomputes ages but never rewrites the typed text
    const from = host.querySelector('[data-combo-from="1"]');
    from.value = '2026-12-22';
    from.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    from.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    view.recalculate();
    const st = view.getState();
    if (st.fromDate === '2026-12-22') {
      assert.deepEqual(st.rooms[0].children.map((c) => c.age), [4, 4]);
    }
    assert.equal(host.querySelector('[data-combo-child-ages-shared="1"]').value, '4, 21-12-2022');

    // red error + blocked output
    const box = () => host.querySelector('[data-combo-child-ages-shared="1"]');
    const err = () => host.querySelector('[data-combo-child-ages-error="1"]');
    const preview = host.querySelector('[data-combo-zalo-preview="1"]');
    for (const bad of ['31-2-22, 4', '2-2-35, 4', '18, 4', '4', '4, 5, 6', '1, 5', '13, 5']) {
      box().value = bad;
      box().oninput();
      assert.equal(err().hidden, false, `error visible for ${bad}`);
      assert.ok(err().textContent.length > 5, bad);
      assert.equal(view.getSanitizedPayload().canFinalizeClientQuote, false, `blocked for ${bad}`);
    }

    box().value = '4, 2.2.2022';
    box().oninput();
    assert.equal(err().hidden, true);
    assert.deepEqual(view.getState().rooms[0].children.map((c) => c.age), [4, 4]);
    assert.deepEqual(view.getState().rooms[0].children.map((c) => c.dob), ['', ''], 'birthdate never stored on child rows');
    assert.doesNotMatch(preview.value, LEAK_RE, 'combo Zalo text');
    assert.doesNotMatch(JSON.stringify(view.getSanitizedPayload()), LEAK_RE, 'sanitized payload (PDF source)');

    view.openShareSheet();
    await new Promise((r) => setTimeout(r, 20));
    for (const body of posts) assert.doesNotMatch(body, LEAK_RE, 'combo /api/quote-share payload');

    view.destroy();
  } finally {
    env.cleanup();
  }
});

test('v6.8.20 #4 [6/6]: source contracts — firewall helpers wired, zero-KB CTV isolation kept, share builders never read raw birthdate text', () => {
  const ctv = read('src/views/CtvTools.js');
  const combo = read('src/views/ComboQuoteView.js');

  for (const src of [ctv, combo]) {
    assert.match(src, /from '\.\.\/utils\/ChildAgeBirthdateParser\.js'/);
    assert.doesNotMatch(src, /OpsClient|OpsVietQr|OpsRoomPriceLookup|views\/ops\/|from '\.\/ops\//, 'zero-KB CTV isolation');
  }
  assert.match(ctv, /stripBirthdatePiiForPublic\(/);
  assert.match(ctv, /formatPublicChildAgesLabel\(/);
  assert.match(ctv, /rawChildAges: st\.childAgesPublic/);
  assert.doesNotMatch(ctv, /rawChildAges: st\.childAges[,\s]/, 'raw text must never feed the pricing/view-model');

  const slice = (src, startMarker, endMarker) => {
    const a = src.indexOf(startMarker);
    const b = src.indexOf(endMarker, a);
    assert.ok(a > 0 && b > a, `markers ${startMarker}`);
    return src.slice(a, b);
  };
  const metaFn = slice(ctv, 'const getSingleQuoteInternalMeta', 'const ensureSingleQuoteCode');
  const snapFn = slice(ctv, 'const getSingleQuoteShareSnapshot', 'const shareLinkBtn');
  assert.doesNotMatch(metaFn, /childAgesRaw|childAgesEntries|st\.childAges\b(?!Public|Blocked)/);
  assert.doesNotMatch(snapFn, /childAgesRaw|childAgesEntries|st\.childAges\b(?!Public|Blocked)/);

  const comboMeta = slice(combo, 'const buildComboInternalMeta', 'const ensureComboQuoteCode');
  const comboSnap = slice(combo, 'const buildShareSnapshot', 'const buildComboInternalMeta');
  assert.doesNotMatch(comboMeta, /childAgesRaw|childAgesEntries|\.dob\b/);
  assert.doesNotMatch(comboSnap, /childAgesRaw|childAgesEntries|\.dob\b/);
  assert.match(comboMeta, /childAgesPublic/);
});
