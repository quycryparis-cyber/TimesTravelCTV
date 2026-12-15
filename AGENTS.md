# Hướng dẫn cho agent (GPT Codex, Antigravity, ...)

Repo web tĩnh TimesTravelCTV, phục vụ bằng GitHub Pages tại https://quycryparis-cyber.github.io/TimesTravelCTV/ (nhánh `main`, thư mục gốc).

## Action `UpdateWeb`

Khi người dùng nói "UpdateWeb", "cập nhật web", "đưa bản mới lên web", "push lên GitHub": làm theo `.agents/skills/UpdateWeb/SKILL.md`.
Tóm tắt: chạy

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1 -Source "<thư mục bản mới>" -Message "Cap nhat vX.Y"
```

(bỏ `-Source` nếu file đã được sửa trực tiếp trong repo; thêm `-DryRun` để xem trước). Script tự chép bản mới, chạy test, commit, push force lên `main`, đợi web cập nhật và đối chiếu. Báo kết quả bằng tiếng Việt.

## Action `DuyetThongMinh`

Khi cần chốt phương án kỹ thuật, bổ sung tính năng hoặc thiếu quyền/công cụ/tài khoản: làm theo `.agents/skills/DuyetThongMinh/SKILL.md` — khảo sát số liệu thật trước, hỏi bằng `ask_question` (trắc nghiệm có `(Recommended)` + tự luận), liệt kê bảng Checklist Quyền/Link cần người dùng duyệt trước khi chạy tiếp, và sau khi triển khai xong **tự động nâng đồng bộ phiên bản PWA (`version.json`, `sw.js`, `assets/pwa.js`, `?v=`), chạy test, commit & push force qua `scripts\UpdateWeb.ps1`, đối chiếu `version.json` live để Web App trên điện thoại luôn bật pop-up cập nhật đồng bộ theo Web**.

## Máy mới
Nếu thiếu Git/VS Code/Node.js: xem `HUONG-DAN-CHI-GAI.md` và chạy `scripts\SetupMay.ps1`.

## Quy tắc
- Không đưa mật khẩu, token, khóa API vào repo (repo công khai).
- Không tự lách lỗi quyền/đăng nhập GitHub; báo người dùng cần làm gì.
- `index.html` phải viết thường (GitHub Pages phân biệt hoa/thường).
