---
name: DuyetThongMinh-ONHH
description: >-
  [ONHH: Orchestrator / Neon / Hydrogen · High] Quy trình hỏi duyệt thông minh trước khi triển khai tính năng, thay đổi kiến trúc hoặc thao tác cần cấp quyền:
  hỏi bằng trắc nghiệm (ask_question) kèm lựa chọn khuyến nghị + cho phép bổ sung tự luận, liệt kê bảng
  Checklist Quyền / Công cụ / Thao tác người dùng cần chuẩn bị trước, và sau khi hoàn tất triển khai tự động
  đồng bộ phiên bản Web App PWA (version.json, sw.js, pwa.js), chạy test, commit + push force qua UpdateWeb.ps1
  để Web App trên điện thoại luôn bật pop-up cập nhật đồng bộ theo Web. Dùng khi người dùng gọi "DuyetThongMinh",
  "DuyetThongMinh-ONHH", khi có quyết định thiết kế cần chốt, hoặc khi thiếu quyền truy cập / công cụ / thông số.
---

# DuyetThongMinh (ONHH)

Mục tiêu: giảm tối đa sự chờ đợi, không đoán mò khi có nhiều hướng kỹ thuật, gom toàn bộ câu hỏi + quyền cần cấp thành một lượt duyệt cực gọn cho người dùng, và **đảm bảo mọi bản cập nhật Web sau khi duyệt đều tự động đẩy lên GitHub Pages kèm đồng bộ Web App PWA (có pop-up bắt buộc cập nhật 1 nút)**.

## Quy trình bắt buộc

1. **Khảo sát trước bằng công cụ chỉ-đọc (read-only):**
   - Đo số liệu thực tế (tốc độ, số dòng, mã lỗi 401/403/404, phiên bản đang chạy trên `version.json`, dữ liệu Firestore/Sheet) trước khi hỏi người dùng. Không hỏi những thứ có thể tự đọc được trong workspace hoặc tài liệu đã gửi.
2. **Đặt câu hỏi dạng trắc nghiệm kèm tự luận (dùng tool `ask_question`):**
   - Tối đa 2–4 câu hỏi ngắn, đi thẳng vào điểm quyết định (phân chia đợt, tốc độ vs hạ tầng, phạm vi dữ liệu, giao diện/UX).
   - Mỗi câu có 2–3 lựa chọn rõ ràng; **luôn đặt lựa chọn tốt nhất lên đầu với tiền tố `(Recommended)`**.
   - UI `ask_question` tự hỗ trợ ô "Other" để người dùng nhập ý kiến tự luận hoặc kết hợp nhiều phương án.
   - Khi khối lượng lớn, chủ động đề xuất chia thành nhiều đợt độc lập; **mỗi đợt đều có câu hỏi chốt rõ ràng trước khi chạy**.
3. **Liệt kê bảng Checklist Quyền / App / Thao tác cần người dùng làm trước:**
   Nếu cần cài công cụ, bật API, chia sẻ quyền Sheet/Firebase/GitHub, hoặc bấm triển khai thủ công, **luôn trình bày dạng bảng 4 cột rõ ràng**:

   | # | Việc cần làm | Mở ở đâu (link trực tiếp) | Mục đích |
   |---|---|---|---|
   | 1 | ... | https://... | ... |

4. **Ràng buộc an toàn:**
   - Không bao giờ tự lách kiểm tra quyền, không lấy cookie trình duyệt, không đưa mật khẩu/token/khóa bí mật lên repo công khai.
   - Chỉ bắt tay sửa code hoặc chạy lệnh ghi sau khi người dùng đã chốt phương án và hoàn tất các quyền cần thiết.

5. **Tự động Đồng bộ Web & Web App PWA sau mỗi đợt hoàn tất (`Auto-Release & Forced PWA Sync`):**
   Mỗi khi hoàn tất triển khai mã nguồn Web đã được người dùng duyệt, **tự động thực hiện đủ 4 bước sau (không cần chờ người dùng nhắc `UpdateWeb`)**:
   1. **Nâng đồng bộ phiên bản Web App PWA ở đủ 5 tệp** (để phá cache trình duyệt và kích hoạt pop-up bắt buộc cập nhật trên điện thoại đã cài Web App):
      - `version.json` (`version`: `"X.Y.0"` + `releasedAt`)
      - `assets/pwa.js` (`APP_VERSION = 'X.Y.0'`)
      - `sw.js` (`CACHE_REV = CACHE_PREFIX + 'vX.Y-pro-1'` và thêm `'vX.Y'`, `'vX.Y-pro'`, `'vX.Y.0'` vào `VERSIONS`)
      - `index.html` và `catalog.html` (đổi query `?v=vX.Y` cho CSS/JS)
   2. **Chạy toàn bộ bộ kiểm thử tự động:** `node --test tests/*.test.cjs` — chỉ tiếp tục khi `0` lỗi (`fail 0`).
   3. **Tự động commit & push force lên nhánh `main` (GitHub Pages):**
      ```powershell
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1 -Message "Cap nhat vX.Y.0: <tom tat ngan gon>"
      ```
   4. **Đối chiếu trực tuyến Web & Web App PWA:**
      - Kiểm tra `https://quycryparis-cyber.github.io/TimesTravelCTV/version.json` trả đúng phiên bản `X.Y.0` mới nhất.
      - Xác nhận cơ chế pop-up bắt buộc cập nhật Web App (`assets/pwa.js` + `version.json` không bị cache, 1 nút duy nhất `"Cập nhật ngay"`, không thể đóng) hoạt động để mọi điện thoại cài Web App luôn nhận đủ bản cập nhật mới nhất theo Web.
