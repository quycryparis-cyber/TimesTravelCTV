# REPO_MAP — Bản đồ Ngữ cảnh Kho mã nguồn `TimesTravelCTV` (v6.8.0 Wave 0)

## 1. Tổng quan Dự án
- **Tên dự án:** `TimesTravelCTV` (Cổng Bảng giá & Tác nghiệp CTV Times Travel)
- **Công nghệ chính:** Zero-build, Zero-CDN, Static Vanilla ES Modules PWA + Cloudflare Pages Functions (`functions/`) + Firestore REST + Google Sheets/Apps Script (`Code.js`).
- **Môi trường triển khai:** `https://ctv.timestravel.vn` (tên miền khách hàng duy nhất) & `https://quycryparis-cyber.github.io/TimesTravelCTV/` (GitHub Pages nhánh `main`).

## 2. Cấu trúc Thư mục & Vai trò Tệp chính
| Đường dẫn | Vai trò | Mức độ nhạy cảm |
|---|---|---|
| `index.html`, `catalog.html` | HTML entry points (viết thường `index.html`, 0 Google Fonts CDN, query `?v=vX.Y`) | Shell (`w1-hub-shell-ui`, `Wave 2`) |
| `assets/prompt4.js`, `assets/prompt4.css` | Điều phối trung tâm, RBAC nav, `#tt-ve-fab`, mở Admin Modals & VisualEditor lazy-load | Shell (`w1-hub-shell-ui`) |
| `assets/pilot5.js` | Xác thực Firebase, Roleplay `CTVAdmin` cô lập, Quản lý đơn hàng & `#p5-workspace` | Shell (`w1-hub-shell-ui`) |
| `functions/_lib/edgeAuth.js` | Edge crypto, `REVOKED_ACCESS_CODES`, `DEFAULT_QUICK_ACCESS_CODE` (`TIMES160120`), `FORBIDDEN_PRICE_SHEET_ID`, mã NV 7 ký tự, OWASP Sheet sanitizer | **Shared Core (`Wave 0`)** |
| `src/FirestoreCatalog.js` | Firestore REST client (`_patchDoc` merge/updateMask Zero-Wipe), danh bạ 7 nhóm v6.8, Loyalty pure helpers, Edge-First Adapters | **Shared Core (`Wave 0`)** |
| `src/RequestClient.js` | Firebase Auth client hỗ trợ đa App (`appName`), `ephemeralSession` & `roleplay` cô lập Tab 2 (`browserSessionPersistence`, `credentials: 'omit'`) | **Shared Core (`Wave 0`)** |
| `src/utils/HotelPhotoStandards.js` | Chuẩn 5 ảnh KS, khử trùng Drive ID, 4 mức ưu tiên `resolveOrderedHotelPhotos` (`mediaDoc.orderedUrls` theo `mediaRev` → `hm.orderedUrls` → `pinnedOrder` → base) | **Shared Core (`Wave 0`)** |
| `src/utils/FontRegistry.js` | 10 họ Font VN (8 WOFF2 tự host trong `assets/vendor/fonts/` + 2 system font), `ensureFontsLoaded` tiêm `@font-face` lười vào `<style id="tt-lazy-fonts">` | **Shared Core (`Wave 0`)** |
| `src/utils/DateRangePicker.js` | Lịch 1 ô chọn kỳ nghỉ nhận–trả phòng (giữ 2 proxy `<input type="date" class="sr-only">`, mobile dọc / desktop 2 tháng ngang, chặn `toDate <= fromDate`) | **Shared Core (`Wave 0`)** |
| `src/utils/CurrencyMarkupInput.js` | Chuẩn tiền `1.000.000đ` (`formatVndDot`, `parseVndInput`), 1 ô Cộng lãi có dropdown bậc + `↑↓` dừng biên + giữ nguyên số tự gõ | **Shared Core (`Wave 0`)** |
| `src/utils/TicketCatalogNormalizer.js` | Chuẩn hóa danh mục Vé vui chơi idempotent: chặn ngày thành giá (`5012026`/`15012026`), giữ giá tròn nghìn, gom 1 thẻ/khu vui chơi, Fansipan Cáp treo chính | **Shared Core (`Wave 0`)** |
| `scripts/fetch_vn_fonts_vendor.mjs`, `assets/vendor/fonts/*` | Bộ tải & kiểm định 32 tệp `.woff2` (`wOF2` binary + `manifest.json` SHA-256, `<= 750 KB`) | **Shared Core (`Wave 0`)** |
| `src/utils/LayerOverrides.js` | Dual-Path 1-Click Layer Engine (Zero-FOUC CSS compiler + 3-way rebase + quota guard) | `w1-visual-editor` |
| `src/views/BenchmarkHub.js`, `src/views/HomeBannerGrid.js`, `src/views/CtvHub.js`, `src/views/DesignStudio.js`, `src/views/LoyaltyAdminPanel.js` | Giao diện CTV Hub, Trang chủ, Danh bạ 7 nhóm, Quản trị & Loyalty Admin (lazy import) | `w1-hub-shell-ui` |
| `src/views/CtvTools.js`, `src/views/ComboQuoteView.js`, `src/ComboEngine.js`, `src/views/QuotePdfBuilder.js` | Báo giá lưu trú khung hồng, Combo 1 màn hình, PDF 4/4 loại `"Thương hiệu của tôi"` | `w1-quote-combo-pdf` |
| `src/views/VisualEditor.js`, `assets/visual-editor.css`, `src/views/ve/*` | Visual Live Editor Pro (lazy-loaded: 0 KB trên máy CTV thường) | `w1-visual-editor` |
| `functions/api/*` | Cloudflare Pages Functions (`ctv-login`, `ctv-otp`, `ctv-register`, `loyalty-ledger`, `hotel-media`, `ctv-export`, `catalog-edge`, `sync-claims`, `ctv-refresh`) | `w1-edge-loyalty` |
| `version.json`, `sw.js`, `assets/pwa.js`, `src/utils/lazyVendor.js` | Đồng bộ phiên bản PWA & precache shell | Release (`Wave 2`) |
| `tests/*.test.cjs` | Bộ kiểm thử tự động Node.js (`node:test` + `happy-dom`) | Verification (`Wave 2` / `Verifier`) |

## 3. Hợp đồng Bất biến (Không Được Phá Vỡ)
- **Zero-KB CTV Isolation:** Tuyệt đối KHÔNG `import` tĩnh `VisualEditor.js`, `src/views/ve/*` hay `LoyaltyAdminPanel.js` từ bất kỳ module CTV nào (`prompt4.js`, `pilot5.js`, `DesignStudio.js`, `BenchmarkHub.js`...).
- **Zero-CDN & Zero-Emoji:** 0 ký tự Emoji Unicode trong mọi tệp HTML/JS/CSS public; 0 Google Fonts CDN ngoài (chỉ dùng `assets/vendor/fonts/*` tự host).
- **Bảo vệ Bảng giá Sheet 1:** Không bao giờ sửa chữ hay ẩn (`vis: 'hidden'`) các phần tử trong `[data-tt-sheet-locked]` hoặc `.tt-price-cell`; cấm ghi vào `FORBIDDEN_PRICE_SHEET_ID` (`BÁO GIÁ TOÀN QUỐC`).
- **Tương thích Test Cũ:** Giữ nguyên `DEFAULT_COMPANY_DIRECTORY` (20 nhân sự), `VISUAL_ZONES.length === 7`, `BLOCK_TEMPLATES.length === 7`, proxy `<input type="date" class="sr-only">` và `data-combo-add-service="1"`.

## 4. Hợp đồng Lõi Wave 0 (`v6.8.0` — Đóng băng 1:1 cho 5 nhánh Wave 1)
- **`functions/_lib/edgeAuth.js`:** `REVOKED_ACCESS_CODES` (`['MAIHAIDANG']`), `DEFAULT_QUICK_ACCESS_CODE` (`'TIMES160120'`), `DEFAULT_PUBLIC_SIGNUP_CODE` (`'TIMES160120'`), `FORBIDDEN_PRICE_SHEET_ID`, `isForbiddenTargetSheetId(sheetId)`, `matchShortAccessCode(inputCode, config, nowMs)`, `deriveStaffCodeFromEmail(email)`, `normalizeStaffCodeInput(raw)`, `isValidStaffCodeFormat(raw)`, `sanitizeSpreadsheetCell(raw, opts)`, `maskPhoneForSheet(phone)`.
- **`src/FirestoreCatalog.js`:** `_patchDoc(docPath, obj, idToken, { merge, updateMask })` (Zero-Wipe), `PORTAL_STAFF_GROUPS_V68`, `getPortalStaffDirectoryV68(rawList, opts)`, `sortStaffPortal7(list)`, `DEFAULT_LOYALTY_CONFIG`, `computeRoomNights(checkIn, checkOut, roomsCount)`, `resolveCtvTier(tierPoints, config)`, `saveHotelMediaOrder`, `patchHotelMediaEntry` (Edge-first `/api/hotel-media`), `registerCtvAccountEdge`, `updateCtvAccount` (Edge-first + merge fallback), `getCtvBrandingProfile` / `saveCtvBrandingProfile`, `fetchLoyaltyHeaderSummary`, `fetchLoyaltyCtvDetail`, `fetchLoyaltyAdminOverview`, `reconcileAndCreditOrderEdge`, `reverseOrderLoyaltyEdge`, `saveLoyaltyConfigEdge`, `approveSalesRewardEdge`, `markNotificationsReadEdge`, `provisionRoleplayCtvAdminEdge`, `exportCtvDirectoryEdge`, bảo toàn `mediaRev` trong `fetchPublicContent` & `fetchMedia`.
- **`src/RequestClient.js`:** `new RequestClient(cfg, readGuest, transport, { sdkLoader, appName, ephemeralSession, roleplay })` dùng `getApps`/`initializeApp`/`getAuth`/`setPersistence` (`browserSessionPersistence` fallback `inMemoryPersistence`, cấm `initializeAuth`), khi `roleplay === true` ép `credentials: 'omit'` và bỏ qua `refreshEdgeSession()`.
- **`src/utils/HotelPhotoStandards.js`:** `resolveOrderedHotelPhotos` khóa 4 mức ưu tiên (`mediaDoc.orderedUrls` theo `mediaRev` mới nhất → `hm.orderedUrls` → `mediaDoc.pinnedOrder` → base).
- **`src/utils/FontRegistry.js`:** `VN_FONT_CATALOG` (10 họ), `LEGACY_FONT_ALIASES`, `resolveFontFamilyStack(token)`, `collectDesignFontTokens(design)`, `ensureFontsLoaded(tokens, doc)`.
- **`src/utils/DateRangePicker.js`:** `diffCalendarNights(fromIso, toIso)`, `formatCompactRangeLabel(fromIso, toIso)`, `mountDateRangePicker(hostEl, opts)`.
- **`src/utils/CurrencyMarkupInput.js`:** `formatVndDot(amount)`, `parseVndInput(raw, opts)`, `MARKUP_PRESETS_ROOM`, `MARKUP_PRESETS_TICKET`, `mountCurrencyMarkupInput(hostEl, opts)`.
- **`src/utils/TicketCatalogNormalizer.js`:** `stripDateTokensBeforePriceParse(raw)`, `isDateMasqueradingAsPrice(n)`, `canonicalParkGroupKey(ticket)`, `pickTicketCardFromPrice(ticket)`, `normalizeTicketsCatalogV68(rawTickets)`, `countTicketsByDestination(tickets)`.
- **Hợp đồng Cross-Wave (`CustomEvent` & Lazy Imports):**
  - `CustomEvent('times-loyalty-updated')`: `{ summary, recentNotifications, unreadCount, source }`
  - `CustomEvent('times-open-roleplay-ctvadmin')`: `{ customToken, rpNonce, staffCode }`
  - `CustomEvent('times-request-draft')`: giữ trường cũ + `{ roomsCount, nightsCount, quotedRoomNights, orderIntent }`
  - `src/views/QuotePdfBuilder.js`: `openPdfBrandPreviewModal(...)`, `exportGenericServiceQuotePdf(...)`, `exportStayQuotePdf` & `exportComboQuotePdf` nhận `{ branding: { mode: 'times'|'custom', brandName, logoDataUrl, contactFooter } }` (trong `BenchmarkHub.js` chỉ gọi qua `await import('./QuotePdfBuilder.js')`).
  - `src/views/DesignStudio.js`: chỉ gọi `await import('./LoyaltyAdminPanel.js')` và giữ `ctx.firestore.updateCtvAccount(...)`.

- **Hợp đồng Lõi Wave 0 (`v6.8.1` — Đóng băng 1:1 cho 6 nhánh Wave 1 & Đợt 2 `v6.8.2`):**
  - `functions/_lib/edgeAuth.js`: `buildSessionCookieHeader(token, { clear, remember })` (bỏ `Max-Age` khi `remember === false`), bổ sung `OPS_ROLE_KEYS` và quyền `ops_access`/`ops_orders`/`ops_suppliers`/`ops_email_send`/`ops_finance`/`ops_commissions`/`ops_golive` vào `ADMIN_PERMISSION_KEYS`.
  - `src/RequestClient.js`: `loginShortCodeEdge({ code, turnstileToken, remember })` truyền `remember` xuống `/api/ctv-login` và áp dụng đúng persistence.
  - `functions/_lib/opsSchema.js`: `OPS_CONSTANTS`, `OPS_COLLECTIONS` (17 collections gồm 12 nghiệp vụ + 3 hạ tầng), `OPS_ORDER_TYPES`/`OPS_ORDER_PREFIXES`, `computeOrderNetAndProfit`, `splitRoomNightsByMonth`, `buildBookingEmailPayload`, `extractSupplierCodeSuggestion`, `encodeOrderIndexEntry`/`decodeOrderIndexEntry`, `computeUncReminders`, `enforceMandatoryCc`.
  - `functions/_lib/opsFirestore.js`: `runFirestoreTransaction`, `resolveOpsActor`, `loadOpsSystemConfig`, `nextOpsCounterInTx`, `syncOrderAndIndexInTx` (tọa độ bất biến `indexMonthShard`/`indexActiveBucket`), `enforcePilotFirewall`, `enforceOrderNotLocked`, `appendOpsAuditInTx`.
  - `functions/_lib/loyaltyCore.js`: `buildCanonicalLoyaltyKey`, `creditCtvLoyaltyBatchForSingleCtvInTx`, `reverseCtvLoyaltyInTx`, `adjustCtvLoyaltyDeltaInTx`.
  - `src/utils/OpsClient.js`: `OPS_UI_CONTRACT_VER = '1.0'`, `OpsClient` (CHỈ lazy-import bên trong `src/views/ops/*`, 0 KB trên CTV).
  - `_work/RC6/SOURCE-PRIVATE/firebase/firestore.rules` & `firestore.indexes.json`: khóa cứng `allow read, write: if false;` cho toàn bộ bảng `ops_*` + khóa `linkedOpsOrderCode`/`opsSyncAt` trên `portal_orders`.
- **Hợp đồng Lõi Wave 0 Đợt 2 (`v6.8.2` — Đóng băng 1:1 cho 5 nhánh Wave 1):**
  - `functions/_lib/opsFinanceSchema.js`: `VOUCHER_TYPES`, `ACCOUNTING_IMPACTS`, `REVERSAL_MODES`, `UNRESOLVED_LOYALTY_STATES`, `computeThreeFinancialMetrics` (3 chỉ số tách bạch), `computeCommissionForOrder`, `aggregateHotelRoomNightsByMonth`, `evaluateGoLive7Gates`, `sanitizeExcelCellValue`.
  - `src/utils/OpsXlsxBuilder.js`: `buildOpsWorkbookXlsx`, `filterColumnsByRole`, `sanitizeXlsxFormulaString`, `triggerXlsxDownload` (Lazy-only ZIP `STORE` + `inlineStr` + OWASP + XML control-char strip, 0 CDN).
  - `src/utils/OpsClient.js`: mở rộng đầy đủ API Đợt 2 (`/api/ops-vouchers`, `/api/ops-reconcile`, `/api/ops-invoices`, `/api/ops-commissions`, `/api/ops-reports`, Go-Live 7 cổng).
- **Hợp đồng `v6.8.3`:**
  - `functions/_lib/edgeAuth.js`: `deriveStaffCodeFromEmail` (8 ký tự đầu trước `@`), `deriveLegacyStaffCode7FromEmail` (mã phụ 7 ký tự), `resolveStaffCodeAssignments` (chống tự gán khi trùng mã, chỉ cấp khi email đã xác minh).
  - `functions/api/ctv-otp.js`: `REVOKED_STAFF_CODES` (`DDOMICE` + `DDOMICEH`), `DEFAULT_ACTIVE_STAFF_CODES` (8 ký tự) + `LEGACY_STAFF_CODE_ALIASES` (7 ký tự), `lookupStaffCodeEdge` trả `400 STAFF_CODE_CONFLICT` khi trùng mã.
  - `index.html`, `catalog.html`, `assets/pilot5.js`: tinh gọn OTP đăng ký CTV (Phương án A — bỏ chọn Email/Zalo & nút Gửi mã riêng, bấm Đăng ký tự gửi mã 6 số tới email và chỉ hiện ô nhập mã).
  - `index.html`, `assets/prompt4.css`, `assets/prompt4.js`: tách nhóm Mobile ngang cấp `#tt-drawer-ops-group` (`Tạo đơn nhanh` → `Khu làm việc`, giữ nguyên Desktop); sửa khung Thông báo Mobile (`.tt-hdr-noti-pop` cố định full-width lề 12px + `positionMobileNotiPop()`).
  - `src/ComboEngine.js`, `src/views/ComboQuoteView.js`, `src/views/QuotePdfBuilder.js`: dùng chung `formatComboGroupPriceLine` (ghi số lượng `(N)` khi `>= 2`, chỉ tách trẻ em theo tuổi khi nhiều mức giá, đồng bộ Web/Copy/PDF).

## 5. Lệnh Kiểm thử & Phát hành Chuẩn
- **Tải & kiểm định 32 font WOFF2:** `node scripts/fetch_vn_fonts_vendor.mjs`
- **ESLint:** `node _work\tools\node_modules\eslint\bin\eslint.js --config eslint.config.mjs src assets/prompt4.js assets/pwa.js assets/pilot5.js assets/company-footer.js`
- **Chạy toàn bộ test:** `node --test tests/*.test.cjs`
- **Phát hành (chỉ Coordinator chạy ở Pha 7):** Đồng bộ 6 tệp version → test 0 fail → `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1 -Message "..."`
