const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('v6.8.47 [1/3]: renderOpsLoadMoreButton preserves window & ancestor scroll positions (no jump to top)', async () => {
  const mod = await import('../src/utils/OpsPaginationBar.js');
  let curScrollY = 1450;
  let curScrollX = 0;
  const scrollCalls = [];
  const ancestor = { scrollTop: 320, scrollLeft: 0, parentElement: null };
  const body = {};
  const scrollingElement = { scrollTop: 1450 };
  const rafQueue = [];

  const mockWin = {
    get scrollY() { return curScrollY; },
    get scrollX() { return curScrollX; },
    scrollTo(arg1, arg2) {
      if (typeof arg1 === 'object' && arg1) {
        curScrollX = Number(arg1.left || 0);
        curScrollY = Number(arg1.top || 0);
      } else {
        curScrollX = Number(arg1 || 0);
        curScrollY = Number(arg2 || 0);
      }
      scrollCalls.push({ x: curScrollX, y: curScrollY });
    },
    requestAnimationFrame(cb) { rafQueue.push(cb); },
    setTimeout(cb) { cb(); }
  };

  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    children: [],
    listeners: {},
    parentElement: ancestor,
    setAttribute() {},
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    addEventListener(evt, fn) { this.listeners[evt] = fn; },
    blur() {}
  });

  const mockDoc = {
    defaultView: mockWin,
    body,
    documentElement: scrollingElement,
    scrollingElement,
    createElement: makeEl
  };

  let loadMoreCalled = 0;
  const wrap = mod.renderOpsLoadMoreButton({
    doc: mockDoc,
    remainingCount: 136,
    batchSize: 100,
    unitLabel: 'cơ sở',
    onLoadMore: () => {
      loadMoreCalled++;
      // Simulate DOM innerHTML clear causing browser scroll reset to 0!
      curScrollY = 0;
      ancestor.scrollTop = 0;
    }
  });
  assert.ok(wrap);
  const btn = wrap.children[0];
  assert.match(btn.textContent, /Tải thêm 100 cơ sở \(còn 136\)/);

  btn.listeners.click();
  assert.equal(loadMoreCalled, 1);
  assert.equal(curScrollY, 1450, 'must immediately restore window.scrollY without jumping to top');
  assert.equal(ancestor.scrollTop, 320, 'must immediately restore ancestor scrollTop');

  // Flush rAF restoration too
  while (rafQueue.length) rafQueue.shift()();
  assert.equal(curScrollY, 1450);
  assert.ok(scrollCalls.length >= 2);
});

test('v6.8.47 [2/3]: ops-suppliers accepts X-TT-Bridge-Secret for real-time GAS sync_supplier_emails_from_sheet', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'api', 'ops-suppliers.js'), 'utf8');
  assert.match(src, /X-TT-Bridge-Secret/);
  assert.match(src, /timingSafeEqualStr\(bridgeSecretHdr,\s*expectedBridgeSecret\)/);

  // Verify standalone GAS script for NGUON HANG TIMES TRAVEL parses cleanly & uses Rule #8 fixed handlers
  const gsPath = path.join(__dirname, '..', 'scripts', 'gas_nguon_hang_autosync.gs');
  const gsCode = fs.readFileSync(gsPath, 'utf8');
  new vm.Script(gsCode, { filename: 'gas_nguon_hang_autosync.gs' });
  assert.match(gsCode, /timesNguonHangOnEdit_/);
  assert.match(gsCode, /timesNguonHangOnChange_/);
  assert.match(gsCode, /timesNguonHangHourlySync_/);
  assert.match(gsCode, /sync_supplier_emails_from_sheet/);
});

test('v6.8.47 [3/3]: BenchmarkHub photo upload enforces WebP conversion & OpsGmailConnectGuideView includes Zalo/Tingee playbook', async () => {
  const bh = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(bh, /toDataURL\('image\/webp',\s*0\.84\)/);

  const guide = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'ops', 'OpsGmailConnectGuideView.js'), 'utf8');
  assert.match(guide, /data-gmail-section', 'zalo-tingee-playbook'/);
  assert.match(guide, /3056119660362701399/);
  assert.match(guide, /9991995119999/);
});
