---
name: PhanBienGemini-OCNH
description: >-
  [OCNH: Orchestrator / Carbon / Neon · High] Quy trình phản biện kiến trúc kỹ thuật 3 vòng giữa Antigravity (giữ mã nguồn & số liệu đo thật) và Gemini
  (chuyên gia phản biện độc lập qua copy-paste thủ công của người dùng): khảo sát toàn bộ hệ thống & xuất Hồ sơ
  Ngữ cảnh đầy đủ, soạn Prompt Vòng 1/2/3 yêu cầu Gemini trả lời chuyên sâu 2.000+ từ, đối chiếu số liệu thật
  giữa mỗi vòng để phản biện ngược và khóa phương án tối ưu khả thi nhất qua /plan + /DuyetThongMinh trước khi sửa code.
  Dùng khi người dùng gọi "PhanBienGemini", "PhanBienGemini-OCNH", "phản biện 3 vòng với Gemini", hoặc cần mổ xẻ bài toán kiến trúc hóc búa.
---

# PhanBienGemini (OCNH) — Phản biện Kiến trúc 3 Vòng Với Gemini

Mục tiêu: tránh vá lỗi chắp vá khi gặp bài toán kiến trúc phức tạp (đồng bộ đa nguồn, giới hạn hạ tầng 0đ, Google Apps Script/Drive/Firestore, tải tức thì On-Demand...). Kết hợp góc nhìn thực chứng từ mã nguồn/log live của Antigravity với góc nhìn phản biện độc lập từ Gemini qua **đúng 3 vòng đối đáp sâu**, rồi mới chốt 1 kế hoạch triển khai duy nhất với người dùng.

## Nguyên tắc bắt buộc
1. **KHÔNG sửa mã nguồn sản phẩm trong suốt 3 vòng phản biện** (chỉ đọc mã nguồn, đo số liệu thực tế và viết tài liệu ngữ cảnh/prompt).
2. **Mọi Prompt gửi Gemini ở Vòng 1, 2, 3 đều bắt buộc ghi rõ yêu cầu câu trả lời chuyên sâu tối thiểu 2.000+ từ bằng tiếng Việt**, có cấu trúc đánh số rõ ràng, có bảng ma trận đánh đổi (trade-offs), có tình huống hỏng (failure modes), **chủ động đặt 4–6 câu hỏi kỹ thuật phản biện sắc bén ngược lại cho Antigravity đo kiểm trên dữ liệu thật ở vòng kế tiếp**, và tuyệt đối không viết lý thuyết chung chung.
3. **Định dạng tối ưu cho quy trình copy-paste thủ công của người dùng:** Mỗi vòng luôn xuất 1 tệp artifact markdown sạch (`prompt_gemini_vong_1_*.md`, `prompt_gemini_vong_2_*.md`, `prompt_gemini_vong_3_*.md`) có hướng dẫn ngắn 1 dòng ở đầu và toàn bộ nội dung prompt đặt trong 1 khối duy nhất dễ sao chép 1 chạm; khi cần gửi ngữ cảnh lớn ở Vòng 1 thì xuất kèm tệp `ho_so_ngu_canh_*.md` để người dùng đính kèm thẳng sang Gemini.
4. **Trung thực tuyệt đối với dữ liệu thật:** không giấu lỗi cũ, không che giấu giới hạn kỹ thuật (quota Google Apps Script 6 phút/20 trigger/9KB property, Firestore Spark Plan miễn phí, GitHub Pages tĩnh, cold start Web App `/exec`, hành vi thực tế của iOS Safari/Zalo WebView).

## Quy trình 5 bước

### Bước 0 — Khảo sát Thực chứng & Lập Hồ sơ Ngữ cảnh (Technical Context Dossier)
- Đọc toàn bộ các thành phần liên quan (Apps Script `.gs`, frontend `.js`, Firestore live, lịch sử `git log` so sánh mốc chạy tốt với mốc phát sinh lỗi).
- Xuất file tài liệu ngữ cảnh đầy đủ `ho_so_ngu_canh_*.md` trong thư mục artifact để người dùng đính kèm/upload trực tiếp vào Gemini.

### Bước 1 — Vòng 1: Chẩn đoán Gốc & Phản biện Ý tưởng Ban đầu
- Xuất `prompt_gemini_vong_1_*.md` (bản copy-paste 1 chạm) gồm:
  - Vai trò chuyên gia phản biện kiến trúc độc lập (không nịnh, chỉ thẳng chỗ yếu).
  - Yêu cầu độ dài **2.000+ từ**.
  - Các câu hỏi trọng tâm: phân tích nguyên nhân hệ thống xuống cấp từ mốc ổn định, phản biện trực diện các ý tưởng đề xuất (ví dụ `OnDemandLoading`), thiết kế lại luồng dữ liệu/ảnh/quỹ phòng trên hạ tầng thực tế, và đề xuất 3–5 câu hỏi phản biện ngược cho Vòng 2.

### Bước 2 — Vòng 2: Đối chiếu Số liệu Thật & Phản biện Ngược (Stress-Test)
- Khi người dùng dán câu trả lời Vòng 1 của Gemini vào:
  - Antigravity kiểm chứng từng đề xuất của Gemini với code thật & giới hạn thực tế: **Đồng thuận** điểm xuất sắc, **Bác bỏ / Chỉnh sửa** điểm vi phạm ràng buộc (chi phí, quota, bảo mật, trải nghiệm di động) bằng bằng chứng cụ thể.
  - Soạn **Prompt Vòng 2 (2.000+ từ)** ép Gemini giải quyết các ca biên hóc búa (nhiều người bấm cùng lúc, cold start, đồng bộ 2 chiều, Drive thư mục lồng nhiều cấp, khôi phục khi lỗi mạng/quota).

### Bước 3 — Vòng 3: Khóa Thiết kế Cuối cùng & Ma trận Đánh đổi
- Khi người dùng dán câu trả lời Vòng 2 của Gemini vào:
  - Tổng hợp các điểm đã thống nhất và các điểm còn vênh.
  - Soạn **Prompt Vòng 3 (2.000+ từ)** để chốt 1 kiến trúc duy nhất đạt chuẩn: *đơn giản nhất có thể, ổn định 99%, chi phí 0đ (hoặc tối thiểu), không làm sập dữ liệu đang chạy khi chuyển đổi*, kèm thứ tự triển khai và tiêu chí nghiệm thu đo đếm được.

### Bước 4 — Chốt 1 Lần Cuối Với Người Dùng (`/plan` + `/DuyetThongMinh`)
- Sau phản hồi Vòng 3 của Gemini, tổng hợp thành bản **`implementation_plan` cuối cùng** (`RequestFeedback: true`) kèm bảng Checklist Quyền/Thao tác và câu hỏi chốt (`ask_question`) nếu còn điểm lựa chọn.
- **CHỈ bắt tay sửa code toàn diện sau khi người dùng duyệt**, và sau khi hoàn tất chạy đúng bước 5 của `DuyetThongMinh` (nâng đồng bộ PWA, chạy test 0 lỗi, `UpdateWeb.ps1`, đối chiếu live).
