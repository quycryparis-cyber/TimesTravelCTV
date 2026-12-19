# Hướng dẫn cho agent (GPT Codex, Antigravity, ...)

Kho mã **TimesTravelCTV** (thư mục chuẩn trên máy: `D:\làm web\TimesTravelCTV`).

## Cấu hình Triển khai Kép & Tên miền Chính thức (cho `SwarmPro` / `UpdateWeb`)

- **Tên miền sản xuất chính thức (`WEB_URL`):** **`https://ctv.timestravel.vn`**
- **Quy tắc truyền thông khách hàng (Bắt buộc):** Trong toàn bộ link chia sẻ sản phẩm, tin nhắn Zalo, payload hệ thống và Email gửi khách hàng, **CHỈ được dùng duy nhất `https://ctv.timestravel.vn`** — tuyệt đối KHÔNG ghi hay nhắc tên miền GitHub Pages cũ.
- **Nhắc xóa lịch sử trình duyệt (`legacy_domain_migrated: true`):** Trong Email thông báo hoàn thành gửi khách hàng, chèn đúng 1 dòng lưu ý ngay dưới link `https://ctv.timestravel.vn` nhắc anh/chị xóa đường link cũ khỏi lịch sử tìm kiếm / trình duyệt để không bị nhầm.
- **2 Remote Git triển khai bắt buộc đồng bộ (`commit + git push --force`):**
  1. `private-app` (`https://github.com/quycryparis-cyber/TimesTravelCTV-App.git`) → Cloudflare Pages `timestravelctv-app` phục vụ tên miền chính + Edge Functions **`https://ctv.timestravel.vn/`**.
  2. `origin` (`https://github.com/quycryparis-cyber/TimesTravelCTV.git`) → GitHub Pages phục vụ bản web tĩnh **`https://quycryparis-cyber.github.io/TimesTravelCTV/`**.
- **Điều kiện hoàn tất phát hành:**
  - `git status --porcelain` rỗng 100% và `HEAD === origin/main === private-app/main`.
  - Poll kiểm chứng `version.json` live khớp phiên bản mới trên **CẢ HAI địa chỉ** (`https://ctv.timestravel.vn/version.json` VÀ `https://quycryparis-cyber.github.io/TimesTravelCTV/version.json`), sau đó chạy hậu kiểm `/browser` ngắn trên `https://ctv.timestravel.vn/` (kiểm nhãn phiên bản góc dưới bên trái & `0` lỗi JS console) trước khi gửi Email Hoàn thành.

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
