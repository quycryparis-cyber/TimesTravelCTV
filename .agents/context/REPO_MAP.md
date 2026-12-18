# REPO_MAP — Bản đồ Ngữ cảnh Kho mã nguồn `TimesTravelCTV` (v6.6.0 Wave 0)

## 1. Tổng quan Dự án
- **Tên dự án:** `TimesTravelCTV` (Cổng Bảng giá & Tác nghiệp CTV Times Travel)
- **Công nghệ chính:** Zero-build, Zero-CDN, Static Vanilla ES Modules PWA + Cloudflare Pages Functions (`functions/`) + Firestore REST + Google Sheets/Apps Script (`Code.js`).
- **Môi trường triển khai:** `https://ctv.timestravel.vn` & `https://quycryparis-cyber.github.io/TimesTravelCTV/` (GitHub Pages nhánh `main`).

## 2. Cấu trúc Thư mục & Vai trò Tệp chính
| Đường dẫn | Vai trò | Mức độ nhạy cảm |
|---|---|---|
| `index.html`, `catalog.html` | HTML entry points (viết thường `index.html`, query `?v=vX.Y`) | Shared / Shell (`W1-ShellModals`, `Wave 2`) |
| `assets/prompt4.js`, `assets/prompt4.css` | Điều phối trung tâm, RBAC nav, `#tt-ve-fab`, mở Admin Modals & VisualEditor lazy-load | Shell (`W1-ShellModals`) |
| `assets/pilot5.js` | Xác thực Firebase, Quản lý đơn hàng & `#p5-workspace` | Shell (`W1-ShellModals`) |
| `src/FirestoreCatalog.js` | Firestore REST client, RBAC 5 vai trò / 10 quyền, `portal_public/design` & `design_history` | **Shared Core (`Wave 0`)** |
| `src/utils/LayerOverrides.js` | Dual-Path 1-Click Layer Engine (Zero-FOUC CSS compiler + structural/action capture + 3-way rebase + quota guard) | **Shared Core (`Wave 0`)** |
| `src/utils/MediaZoneRuntime.js` | Runtime dựng 8 dạng thức Media/Video/Slider động Responsive & `dynamicZones` anchors cho CTV | **Shared Core (`Wave 0`)** |
| `src/utils/ZoneRenderer.js` | 7 `VISUAL_ZONES` + 7 `BLOCK_TEMPLATES` + XSS Sanitizer `sanitizeZoneHtml` | **Shared Core (`Wave 0`)** |
| `src/utils/ImageCompressor.js`, `src/utils/MediaUploader.js` | Nén WebP `<= 280 KB`, nhận diện byte GIF/Animated WebP bypass `<canvas>`, upload `/api/media-upload` | Independent (`W1-MediaEdge`) |
| `functions/api/media-upload.js`, `_headers` | Edge Dual-Driver Upload (`gdrive`/`r2`/`dual`) & CSP headers (`media-src`, `frame-src`) | Independent (`W1-MediaEdge`) |
| `src/views/BenchmarkHub.js` | Hiển thị toàn bộ các tab (`hotels`, `inventory`, `voucher`, `landtours`, `tickets`, `flights`) & chi tiết KS | Independent (`W1-HubHooks`) |
| `src/views/VisualEditor.js`, `assets/visual-editor.css`, `src/views/ve/*` | Visual Live Editor Pro (lazy-loaded: 0 KB trên máy CTV thường) | Independent (`W1-EditorUI`) |
| `src/views/DesignStudio.js` | Nội dung Quản trị vận hành (hiển thị trong Pop-up khung nổi `.tt-admin-floating-modal`, `singleTabMode`) | Shell (`W1-ShellModals`) |
| `version.json`, `sw.js`, `assets/pwa.js`, `src/utils/lazyVendor.js` | Đồng bộ phiên bản PWA & precache shell | Release (`Wave 2`) |
| `tests/*.test.cjs` | Bộ kiểm thử tự động Node.js (`node:test` + `happy-dom`, baseline `151/151` PASS) | Verification (`Wave 2` / `Verifier`) |

## 3. Hợp đồng Bất biến (Không Được Phá Vỡ)
- **Zero-KB CTV Isolation:** Tuyệt đối KHÔNG `import` tĩnh `VisualEditor.js` hoặc `src/views/ve/*` từ `assets/prompt4.js` hay bất kỳ module CTV nào (chỉ nạp qua `loadVisualEditor()` trong `src/utils/lazyVendor.js`).
- **Tương thích Test Cũ:** `VISUAL_ZONES.length === 7`, `BLOCK_TEMPLATES.length === 7` trong `ZoneRenderer.js`; giữ nguyên chữ ký 4 hàm pure export trong `VisualEditor.js` (`computeWcagContrast`, `createEditorHistory`, `buildPublishedDesignPayload`, `restoreFromHistorySnapshot`) và `#tt-ve-dock`.
- **Bảo vệ Bảng giá Sheet 1:** Không bao giờ sửa chữ hay ẩn (`vis: 'hidden'`) các phần tử trong `[data-tt-sheet-locked]` hoặc `.tt-price-cell`.
- **Chuẩn UI:** Không dùng ký tự Emoji trong HTML/JS/CSS public (chỉ dùng SVG icon hoặc ký hiệu văn bản thuần); không dùng CDN ngoài.

## 4. Hợp đồng Lõi Wave 0 (`v6.6.0`)
- **`src/FirestoreCatalog.js`:** `DEFAULT_COMPANY_DIRECTORY` (`485 Trần Hưng Đạo`), `sanitizeCompanyDirectory(dir)`, `QUOTE_STATUS` (7 bậc), `AUTH_APPROVAL_STATUS`, `DEFAULT_PUBLIC_SIGNUP_CODE` (`'TIMES160120'`), `isCtvAccountApproved(accountDoc, roleInfo)` (có Legacy Grace Rule), `canUnlockCtvVault(authState)`, `catalog.patchDesignSection(sectionKey, partialValue, idToken)`, `catalog.validateCtvInviteCode(rawCode, idToken)`.
- **`src/utils/HotelSearchPicker.js`:** `mountHotelSearchPicker(container, opts)`, `filterHotelsByQuery(hotels, query)`, `normalizeHotelSearchText(raw)`, `formatHotelOptionLabel(hotel)`.
- **`src/ComboEngine.js`:** `parseVndInteger(raw)`, `computeComboQuote(input)`, `toSanitizedClientQuotePayload(comboResult, meta)`, `renderComboClientText(sanitizedPayload)`, `createComboInputSignature(input)`, `splitPackageExactShares(totalAmount, count)`.
- **Sự kiện Auth `CustomEvent('times-firebase-user')`:** `detail` bắt buộc có `{ uid, email, isAdmin, isSuperAdmin, isStaff, staffRole, approvalStatus, ctvApproved, pendingVerify }` để `prompt4.js` kiểm qua `canUnlockCtvVault`.

## 5. Lệnh Kiểm thử & Phát hành Chuẩn
- **Chạy toàn bộ test:** `node --test tests/*.test.cjs`
- **Kiểm tra riêng 1 file test:** `node --test tests/v6_3_wave4_visual_editor_e2e.test.cjs`
- **Phát hành (chỉ Coordinator chạy ở Pha 7):** Đồng bộ 6 tệp version → test 0 fail → `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1 -Message "..."`
