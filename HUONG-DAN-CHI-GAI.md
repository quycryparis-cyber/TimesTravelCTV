# Hướng dẫn cho chị: cập nhật web TimesTravelCTV bằng agent

Web: https://quycryparis-cyber.github.io/TimesTravelCTV/
Repo: https://github.com/quycryparis-cyber/TimesTravelCTV

## A. Việc chủ repo (em) làm một lần

| # | Việc | Ở đâu |
|---|---|---|
| 1 | Chị tạo tài khoản GitHub (miễn phí) và gửi cho em **username** + **email** | https://github.com/signup |
| 2 | Em thêm chị làm **Collaborator, quyền Write** | Repo → Settings → Collaborators → Add people |
| 3 | Chị mở email GitHub và bấm **Accept invitation** | Email của chị |
| 4 | Đảm bảo repo **Public** và Pages = `main` / `(root)` | Settings → Pages |
| 5 | Không bật *branch protection* cho `main` (nếu bật sẽ chặn push force) | Settings → Branches |

## B. Việc chị làm trên máy mới

| # | Cần có | Link tải / cài | Ghi chú |
|---|---|---|---|
| 1 | Windows 10/11 có **winget** (App Installer) | https://apps.microsoft.com/detail/9nblggh4nns1 | Thường có sẵn; chỉ cần nếu máy báo thiếu `winget` |
| 2 | **GPT Codex** (agent của chị) | App ChatGPT/Codex: https://chatgpt.com/download · Codex CLI: https://chatgpt.com/codex/install.ps1 · Trang giới thiệu: https://developers.openai.com/codex | Đăng nhập tài khoản ChatGPT của chị. Cài tay, script không cài hộ |
| 3 | **Tài khoản GitHub** | https://github.com/signup | Miễn phí |
| 4 | **Git for Windows** | https://git-scm.com/download/win | `SetupMay.ps1` tự cài (`winget install Git.Git`) |
| 5 | **VS Code** (tuỳ chọn, để xem file) | https://code.visualstudio.com/download | `SetupMay.ps1` tự cài (`winget install Microsoft.VisualStudioCode`) |
| 6 | **Node.js LTS** (chạy test trước khi đưa lên, không bắt buộc) | https://nodejs.org/en/download | `SetupMay.ps1` tự cài (`winget install OpenJS.NodeJS.LTS`) |
| 7 | **Script cài đặt** | https://raw.githubusercontent.com/quycryparis-cyber/TimesTravelCTV/main/scripts/SetupMay.ps1 | Chạy trong Prompt 1 |
| 8 | **Đăng nhập GitHub** | https://github.com/login | Lần đầu cửa sổ trình duyệt tự mở khi push; đăng nhập tài khoản đã được thêm ở bước A2. Windows nhớ cho các lần sau |
| 9 | Chấp nhận lời mời Collaborator | https://github.com/quycryparis-cyber/TimesTravelCTV/invitations | Sau khi em gửi lời mời |
Quyền Windows: **không cần Admin** trong hầu hết trường hợp; nếu hiện hộp thoại UAC khi cài Git thì bấm **Yes**.

## C. Prompt 1 – Cài đặt máy (chỉ làm 1 lần)

Mở GPT Codex, dán nguyên văn (thay 2 chỗ trong ngoặc):

```text
Hãy cài đặt giúp tôi toàn bộ môi trường để cập nhật website TimesTravelCTV, làm từ A đến Z, tự chạy lệnh, chỉ hỏi tôi khi cần tôi đăng nhập hoặc bấm chấp nhận.

Thông tin của tôi: tên "[TÊN CỦA TÔI]", email GitHub "[EMAIL GITHUB CỦA TÔI]".

Các bước:
1. Tải file https://raw.githubusercontent.com/quycryparis-cyber/TimesTravelCTV/main/scripts/SetupMay.ps1 về thư mục tạm.
2. Chạy: powershell -NoProfile -ExecutionPolicy Bypass -File <đường-dẫn>\SetupMay.ps1 -GitName "[TÊN CỦA TÔI]" -GitEmail "[EMAIL GITHUB CỦA TÔI]"
   Script sẽ cài Git, VS Code, Node.js, cấu hình Git, tải repo về Documents\TimesTravelCTV và mở đăng nhập GitHub.
3. Khi cửa sổ trình duyệt GitHub hiện ra, nhắc tôi đăng nhập và bấm Authorize.
4. Nếu script báo thiếu công cụ do cần mở lại cửa sổ, hãy mở cửa sổ PowerShell mới và chạy lại.
5. Cuối cùng báo cho tôi bằng tiếng Việt: đã cài gì, thư mục làm việc ở đâu, và có quyền ghi lên GitHub chưa.
Không tự đổi quyền, không xoá file nào của tôi.
```

## D. Prompt 2 – Action UpdateWeb (dùng mỗi lần cập nhật)

Mở thư mục `Documents\TimesTravelCTV` trong GPT Codex (chọn thư mục này làm project), rồi dán:

```text
UpdateWeb

Bản cập nhật mới nằm ở: [ĐƯỜNG DẪN THƯ MỤC HOẶC FILE ZIP, ví dụ D:\Downloads\TimesTravelCTV-v0.4 — bỏ dòng này nếu tôi đã sửa trực tiếp trong thư mục TimesTravelCTV]
Phiên bản: [ví dụ v0.4]

Hãy thực hiện action UpdateWeb trong .agents/skills/UpdateWeb/SKILL.md: chép bản mới vào repo, chạy test, commit, push force lên nhánh main của GitHub, đợi web cập nhật và kiểm tra. Báo kết quả bằng tiếng Việt và cho tôi link web. Nếu gặp lỗi quyền hoặc đăng nhập, hãy nói rõ tôi cần làm gì, đừng tự lách.
```

Nếu agent chưa nhận ra skill, dán thêm: *"Hãy chạy `scripts\UpdateWeb.ps1` trong thư mục repo, với `-Source` là đường dẫn bản mới."*

### Cách không cần agent
Bấm đúp **UpdateWeb.cmd** trong thư mục `TimesTravelCTV` (đã sửa file trực tiếp trong thư mục đó). Hoặc mở PowerShell tại thư mục đó:

```powershell
.\UpdateWeb.cmd -Source "D:\Downloads\TimesTravelCTV-v0.4" -Message "Cap nhat v0.4"
```

Thêm `-DryRun` để chỉ xem trước, không đẩy lên.

## E. UpdateWeb làm gì (theo thứ tự)

1. Kiểm tra Git, tên/email, **quyền ghi** GitHub.
2. Chép bản mới (nếu có `-Source`), đổi `Index.html` → `index.html` (GitHub Pages phân biệt hoa/thường).
3. Chạy `node --test tests/test.cjs`; **test lỗi thì dừng, không đưa lên web**.
4. `git add -A` → `git commit`.
5. `git push --force origin main`. Nếu GitHub có commit mà máy chưa có, tự tạo nhánh sao lưu `backup-truoc-khi-cap-nhat-...` trước khi ghi đè.
6. Đợi tối đa 3 phút rồi so sánh nội dung web với file vừa đưa lên.

## F. Khi gặp sự cố

| Lỗi | Cách xử lý |
|---|---|
| `Khong co quyen ghi` / 403 | Chưa được thêm Collaborator, chưa bấm Accept, hoặc đăng nhập nhầm tài khoản. Xoá đăng nhập cũ: Control Panel → Credential Manager → Windows Credentials → xoá mục `git:https://github.com`, rồi chạy lại. |
| Web vẫn là bản cũ | Chờ 1–2 phút, nhấn Ctrl+F5. |
| Test không đạt | Gửi nội dung lỗi cho em. |
| Muốn quay lại bản cũ | Nhờ agent: "khôi phục nhánh main về nhánh backup-truoc-khi-cap-nhat-..." hoặc báo em. |

> Không bao giờ để mật khẩu, token hay khoá API trong thư mục repo: repo này công khai.

