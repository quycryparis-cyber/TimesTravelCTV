---
name: DuyetThongMinh
description: >-
  Quy trình hỏi duyệt thông minh trước khi triển khai tính năng, thay đổi kiến trúc hoặc thao tác cần cấp quyền:
  hỏi bằng trắc nghiệm (ask_question) kèm lựa chọn khuyến nghị + cho phép bổ sung tự luận, đồng thời liệt kê bảng
  Checklist Quyền / Công cụ / Thao tác người dùng cần chuẩn bị trước. Dùng khi người dùng gọi "DuyetThongMinh",
  khi có quyết định thiết kế cần chốt, hoặc khi thiếu quyền truy cập / công cụ / thông số.
---

# DuyetThongMinh

Mục tiêu: giảm tối đa sự chờ đợi, không đoán mò khi có nhiều hướng kỹ thuật, và gom toàn bộ câu hỏi + quyền cần cấp thành một lượt duyệt cực gọn cho người dùng.

## Quy trình bắt buộc

1. **Khảo sát trước bằng công cụ chỉ-đọc (read-only):**
   - Đo số liệu thực tế (tốc độ, số dòng, mã lỗi 401/403/404, phiên bản đang chạy) trước khi hỏi người dùng. Không hỏi những thứ có thể tự đọc được trong workspace hoặc tài liệu đã gửi.
2. **Đặt câu hỏi dạng trắc nghiệm kèm tự luận (dùng tool `ask_question`):**
   - Tối đa 2–4 câu hỏi ngắn, đi thẳng vào điểm quyết định (tốc độ vs hạ tầng, phạm vi dữ liệu, giao diện/UX).
   - Mỗi câu có 2–3 lựa chọn rõ ràng; **luôn đặt lựa chọn tốt nhất lên đầu với tiền tố `(Recommended)`**.
   - UI `ask_question` tự hỗ trợ ô "Other" để người dùng nhập ý kiến tự luận hoặc kết hợp nhiều phương án.
3. **Liệt kê bảng Checklist Quyền / App / Thao tác cần người dùng làm trước:**
   Nếu cần cài công cụ, bật API, chia sẻ quyền Sheet/Firebase/GitHub, hoặc bấm triển khai thủ công, **luôn trình bày dạng bảng 3 cột rõ ràng**:

   | # | Việc cần làm | Mở ở đâu (link trực tiếp) | Mục đích |
   |---|---|---|---|
   | 1 | ... | https://... | ... |

4. **Ràng buộc an toàn:**
   - Không bao giờ tự lách kiểm tra quyền, không lấy cookie trình duyệt, không đưa mật khẩu/token/khóa bí mật lên repo công khai.
   - Chỉ bắt tay sửa code hoặc chạy lệnh ghi sau khi người dùng đã chốt phương án và hoàn tất các quyền cần thiết.
