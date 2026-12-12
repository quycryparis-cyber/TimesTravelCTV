# TimesTravelCTV v0.4 Pages | Cập nhật giao diện GitHub Pages

## Cài từ v0.3

1. Giải nén ZIP. Chép **nội dung bên trong** ZIP vào gốc repo `TimesTravelCTV`, đè đúng tệp **`index.html` viết thường**. Đưa theo **`catalog.html`**, **`assets/`** và **`.nojekyll`**. Không chép nguyên một thư mục ZIP hoặc `dist/` ở bên trong repo. Không cần đụng Code.js hay Apps Script v0.3.
2. Nếu **Settings → Pages** đặt `Deploy from a branch`, chọn nhánh đang dùng (`main` nếu chưa cấu hình khác), thư mục `/(root)`. Nếu dùng GitHub Actions, sửa cấu hình để action xuất đúng các tệp này ở gốc artifact Pages, không xuất bản thư mục lồng. Không tự đổi cấu hình đang phục vụ website khác.
3. Commit và push các tệp mới. Đợi run Pages thành công trong **Actions**, rồi mở https://quycryparis-cyber.github.io/TimesTravelCTV/?v=04-pages-77 . Dòng đầu phải ghi **v0.4 Pages**. Chỉ xóa cache nếu Actions đã thành công mà vẫn thấy giao diện cũ. Nếu mở `index.html` từ ổ đĩa để thử, hãy dùng một local HTTP server, không mở bằng `file://` vì JS được chia thành module.

## Mã có trong ZIP

- `index.html`, `catalog.html`: Trang tra theo kỳ ở, Voucher / Commit và danh mục/bảng giá.
- `assets/portal.js`, `assets/portal.css`: Giao diện v77 đã điều chỉnh để đúng đường dẫn con `/TimesTravelCTV/`.
- `assets/catalog-view.js`, `assets/catalog-page.js`: Kết xuất danh mục và bảng giá theo chương trình ở trình duyệt.
- `assets/price-image.js`, `assets/company-footer.js`: Lưu ảnh bảng giá và chân trang.
- `assets/demo-api.js`: Chỉ dữ liệu mẫu; không gọi Google Sheets, không có dữ liệu quỹ/giá thật, không chứa mã truy cập.

## Hai cách chạy khác nhau

- **GitHub Pages công khai:** Dùng ZIP này. Cho thử giao diện, tra giá mẫu, nút lưu ảnh và danh mục. Giá/thông tin trong bản mẫu không dùng để báo khách. Đã thử ở đường dẫn `/TimesTravelCTV/`: tra Prince mẫu 03–05/01/2027 ra từng đêm và tổng, mở bảng giá, xem Voucher / Commit, tải PNG trên máy tính. Chưa chạy nghiệm thu iPhone thật.
- **Giá và quỹ thật y như Cổng CTV:** Cổng đang chạy dùng máy chủ có đăng nhập + dữ liệu riêng. Dùng nguyên link Cổng trong banner, hoặc triển khai ZIP máy chủ v0.4 riêng đã gửi IT và nối quyền truy cập cùng dữ liệu trên máy chủ. GitHub Pages không chạy được Worker, D1 hoặc Google Apps Script. Không đưa ZIP máy chủ, file SQL, cấu hình quyền hay giá/quỹ nội bộ lên repo công khai.
