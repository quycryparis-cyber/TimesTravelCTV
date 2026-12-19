---
name: UpdateWeb-ONHM
description: >-
  [ONHM: Orchestrator / Neon / Hydrogen · Medium] Action UpdateWeb - dua ban cap nhat moi cua web TimesTravelCTV len GitHub Pages:
  chep ban moi (neu co), chay test, commit, push force len main, doi web cap nhat va doi chieu.
  Dung khi nguoi dung noi "UpdateWeb", "UpdateWeb-ONHM", "cap nhat web", "dua ban moi len web", "push len GitHub".
---

# UpdateWeb (ONHM)

Mục tiêu: đưa bản cập nhật mới nhất lên https://quycryparis-cyber.github.io/TimesTravelCTV/ hoàn toàn tự động.
Repo: https://github.com/quycryparis-cyber/TimesTravelCTV (nhánh `main`, GitHub Pages phục vụ từ thư mục gốc).

## Quy trình

1. Xác định thư mục repo (nơi có `.git` và `scripts/UpdateWeb.ps1`). Mặc định: `Documents\TimesTravelCTV`.
2. Nếu người dùng có thư mục chứa bản mới (ví dụ `TimesTravelCTV-v0.4`, file zip đã giải nén...), lấy đường dẫn đó làm `-Source`.
   Nếu người dùng đưa file `.zip`, giải nén ra thư mục tạm trước (`Expand-Archive`). Nếu zip có một thư mục bọc ngoài, trỏ `-Source` vào thư mục bên trong.
   Nếu người dùng đã tự sửa file ngay trong thư mục repo thì không cần `-Source`.
3. Chạy (đặt `-Message` theo phiên bản người dùng nói, ví dụ "Cap nhat v0.4"; không nói thì bỏ qua):

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1 -Source "<thu-muc-ban-moi>" -Message "Cap nhat v0.4"
   ```

   Có thể chạy trước với `-DryRun` để xem sẽ commit những gì mà chưa đẩy lên.
4. Đọc kết quả và báo lại bằng tiếng Việt, ngắn gọn: đã commit gì, push thành công chưa, web đã đổi chưa, link web.

## Xử lý lỗi thường gặp

| Dấu hiệu | Cách xử lý |
|---|---|
| "Chua cai Git" / thiếu công cụ | Chạy `scripts\SetupMay.ps1 -GitName ... -GitEmail ...` (xem `HUONG-DAN-CHI-GAI.md`) |
| "Khong co quyen ghi" / 403 | Báo người dùng: tài khoản GitHub chưa được thêm Collaborator (quyền Write) hoặc chưa bấm chấp nhận lời mời / chưa đăng nhập. Không tự lách quyền. |
| "Test khong dat" | Đọc lỗi test, báo người dùng. Chỉ dùng `-SkipTests` khi người dùng đồng ý. |
| Web chưa đổi sau 3 phút | Bình thường đôi khi; chờ 1–2 phút, Ctrl+F5, kiểm tra lại. |
| Push bị chặn do branch protection | Báo chủ repo tắt bảo vệ nhánh `main` hoặc cho phép force push. |

## Lưu ý an toàn

- Script dùng `git push --force`. Nếu GitHub có commit mà máy này chưa có, script tự tạo nhánh sao lưu
  `backup-truoc-khi-cap-nhat-<ngay-gio>` trước khi ghi đè, để khôi phục được.
- Tuyệt đối không đưa mật khẩu, token, khóa API vào repo (repo công khai).
- Không chỉnh sửa nội dung file khi chưa được người dùng yêu cầu; UpdateWeb chỉ đóng gói và đưa lên.
