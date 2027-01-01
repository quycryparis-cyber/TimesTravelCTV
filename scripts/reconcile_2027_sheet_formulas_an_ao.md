# Hướng dẫn Mở rộng Cột `AN:AO` & Vá Công thức Sheet ĐỐI SOÁT 2027 (KT37.05)

> **Workbook thật:** `TIMES TRAVEL – ĐỐI SOÁT 2027` (`1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc`)  
> **Trạng thái hiện tại (đã kiểm trực tiếp qua `gsheets` ngày 01/01/2027):** Cả 4 tab sao kê (`TK công ty`, `TK PL`, `TK NTS`, `Nguồn khác`) đang có **39 cột (`A:AM`)**, chưa có cột `AN:AO`, chưa có Protected Range.  
> **Chế độ an toàn (`EXT2`):** Chưa tự sửa trực tiếp lên Sheet Live khi Founder chưa bật Protected Range `AN1:AO5000`. Mã nguồn Web (`v6.11.92`) và GAS (`v6.11.92`) đã đọc động linh hoạt **39 / 40 / 41 cột (`A:AM` / `A:AN` / `A:AO`)** kèm chốt an toàn `booking2026SheetWritebackLive`.

---

## 1. Mở rộng 4 tab nguồn từ `39` cột (`A:AM`) lên `41` cột (`A:AO`)

Áp dụng cho cả 4 tab:
- `TK công ty` (`gid=1503`)
- `TK PL` (`gid=1504`) — **Cấm ghi đè cột `U:W` (Ngân hàng đối tác / Tình trạng / Mã xác nhận)!**
- `TK NTS` (`gid=2026122301`)
- `Nguồn khác` (`gid=2026122302`)

| Cột | Tiêu đề hàng 1 | Kiểu ô | Ý nghĩa & Quy tắc |
| --- | --- | --- | --- |
| **`AN`** | `BOOKING 2026` | **Checkbox (`TRUE`/`FALSE`, mặc định `FALSE`)** | **CHỈ tick `TRUE` cho dòng THUẦN 100% Booking 2026.** Cấm tick cả dòng cho giao dịch hỗn hợp; cấm tick khi đã lập phiếu 2027 hoặc trùng `Quỹ dự phòng` (`AJ`). |
| **`AO`** | `TIỀN BOOKING 2026 (VND)` | **Số nguyên VND (`#,##0`, để trống nếu không có)** | **CHỈ điền cho dòng HỖN HỢP 2026 + 2027** (vd sao kê `10,000,000` gồm `6,000,000` đơn 2026 + `4,000,000` đơn 2027 -> `AN=FALSE`, `AO=6000000`, `L`/`W` ghi `TIMESBKxxxx: 4,000,000`). Phải nhỏ hơn tổng tiền sao kê. |

### Protected Range bắt buộc (`EXT2`)
Trên cả 4 tab sao kê, Founder (`founder@timestravel.vn`) tạo **Protected Range** cho **`AN1:AO5000`**:
- **Được phép sửa:**
  - `founder@timestravel.vn` (Owner)
  - `dieuhanh.timestravel@gmail.com` (Lan Anh — NV005 Kế toán tổng hợp)
  - `firebase-adminsdk-fbsvc@timestravelctv.iam.gserviceaccount.com` (Service Account Web Sync)
- **KHÔNG cấp quyền sửa** cho Phương Linh, Sales, CTV hoặc nhân sự khác.

---

## 2. Vá lỗi Regex có sẵn ở ô `AE2` trên `TK NTS` & `Nguồn khác`

Hiện tại ô **`AE2`** trên cả **`TK NTS`** và **`Nguồn khác`** đang bị lỗi cú pháp regex:
```text
SAI:  ([1-9][0-9](0, 2)(,[0-9]3)+)
ĐÚNG: ([1-9][0-9]{0,2}(,[0-9]{3})+)
```
**Công thức chuẩn dán đè vào `AE2` (kéo xuống hết dòng dữ liệu) trên `TK NTS` & `Nguồn khác`:**
```excel
=IF(L2="","",IFERROR(LET(lines,SPLIT(SUBSTITUTE(L2,CHAR(13),""),CHAR(10),FALSE,TRUE),valid,ARRAYFORMULA(REGEXMATCH(lines,"^\s*TIMES(BK|TD|DVL)[0-9]+\s*:\s*([1-9][0-9]*|[1-9][0-9]{0,2}(,[0-9]{3})+)\s*$")),IF(COUNTIF(valid,FALSE)>0,"Không phải phân bổ mã nội bộ",SUM(ARRAYFORMULA(VALUE(SUBSTITUTE(REGEXREPLACE(lines,"^[^:]*:\s*",""),",","")))))),"Không phải phân bổ mã nội bộ"))
```

---

## 3. Cập nhật công thức `AF2`, `AG2`, `AM2` nhận biết `AN:AO` (Booking 2026)

### 3A. `TK công ty`, `TK NTS`, `Nguồn khác` (Standard layout: `C=Ngày`, `E=Nợ`, `F=Có`, `J=Bút toán`, `L=Xác nhận`, `M=Gợi ý`, `N=Mục thu/chi`)

**`AF2` (dán và kéo xuống):**
```excel
=IF(AND(C2="",E2="",F2="",J2=""),"",IF(AND(AN2=TRUE,N(AO2)>0),"Lỗi: không tick AN cùng tiền AO",IF(AND(OR(AN2=TRUE,N(AO2)>0),OR(N2="Quỹ dự phòng",AJ2<>"")),"Lỗi: xung đột Booking 2026 & Quỹ DP",IF(AN2=TRUE,"Booking 2026 (ngoài sổ 2027)",IF(AND(C2<>"",OR(NOT(ISNUMBER(C2)),C2<36526,C2>73050)),IF(TRIM(TO_TEXT(J2))="","Sai định dạng ngày • Thiếu mã bút toán","Sai định dạng ngày"),IF(AND(N(E2)>0,N(F2)<=0),IF(TRIM(TO_TEXT(J2))="","Tiền chi • Thiếu mã bút toán",IF(AND(N(AO2)>0,N(AO2)>=N(E2)),"Lỗi: AO phải < tiền chi","Tiền chi • Sẵn sàng đối soát chi")),IF(OR(NOT(ISNUMBER(F2)),F2<=0),"Không có tiền vào hợp lệ",IF(TRIM(TO_TEXT(J2))="","Thiếu mã bút toán",IF(COUNTIF($J$2:$J$5000,J2)>1,"Trùng bút toán",IF(AND(N(AO2)>0,N(AO2)>=N(F2)),"Lỗi: AO phải < tiền thu",IF(L2="","Chưa có mã xác nhận",IF(NOT(ISNUMBER(AE2)),"Mã nội bộ hoặc số tiền sai định dạng: cần kiểm tra",IF(COUNTUNIQUE(ARRAYFORMULA(TRIM(REGEXREPLACE(SPLIT(SUBSTITUTE(L2,CHAR(13),""),CHAR(10),FALSE,TRUE),":.*$",""))))<>COUNTA(SPLIT(SUBSTITUTE(L2,CHAR(13),""),CHAR(10),FALSE,TRUE)),"Trùng mã trong ô",IF(AE2<>(F2-N(AO2)),"Lệch tiền phân bổ","Sẵn sàng (Pilot)")))))))))))))))
```

**`AG2` (MAP array — chỉ đặt duy nhất ở `AG2`):**
> Với `TK công ty` & `TK NTS`, thêm tham số `AN2:AN5000,AO2:AO5000` vào `MAP(...)`, kiểm tra:
> - `AND(b26Flag=TRUE, N(b26Amt)>0)` → `"Lỗi: không tick AN cùng tiền AO"`
> - `AND(OR(b26Flag=TRUE, N(b26Amt)>0), OR(cat="Quỹ dự phòng", fund<>""))` → `"Lỗi: xung đột Booking 2026 & Quỹ DP"`
> - `b26Flag=TRUE` → `"Booking 2026 (ngoài sổ 2027)"`
> - Ở nhánh tính chênh lệch `amt` so với tiền sao kê: thay `N(deb)+N(cre)` bằng `(N(deb)+N(cre)-N(b26Amt))` để giao dịch hỗn hợp (vd `10,000,000 = 6,000,000 AO + 4,000,000 TIMESBKxxxx`) trả về **`"Khớp số tiền (Pilot)"`** (0 tô đỏ sai)!
> - Với `Nguồn khác`, giữ nguyên nhánh **Ngoại lệ 21.5 (`Công nợ Giám đốc` + thu booking qua TK GĐ)** và thay `N(cre)` tương ứng bằng `(N(cre)-N(b26Amt))`!

**`AM2` (MAP array — chặn xung đột `Quỹ dự phòng` vs `Booking 2026`):**
Thêm `AN2:AN5000,AO2:AO5000` vào đầu/cuối `MAP(...)` và ngay sau dòng `IF(AND(cat<>"Quỹ dự phòng",code=""),"",` chèn:
```excel
IF(OR(b26Flag=TRUE,N(b26Amt)>0),"Lỗi: xung đột Booking 2026 & Quỹ DP",
```
*(Đóng thêm 1 ngoặc `)` ở cuối công thức `AM2`.)*

### 3B. `TK PL` (`D=Ngày`, `F=Bút toán`, `I=Nợ`, `J=Có`, `W=Xác nhận`, `X=Gợi ý`, `Y=Mục thu/chi`)

**`AF2` (dán và kéo xuống):**
```excel
=IF(AND(D2="",I2="",J2="",F2=""),"",IF(AND(AN2=TRUE,N(AO2)>0),"Lỗi: không tick AN cùng tiền AO",IF(AND(OR(AN2=TRUE,N(AO2)>0),OR(Y2="Quỹ dự phòng",AJ2<>"")),"Lỗi: xung đột Booking 2026 & Quỹ DP",IF(AN2=TRUE,"Booking 2026 (ngoài sổ 2027)",IF(AND(D2<>"",OR(NOT(ISNUMBER(D2)),D2<36526,D2>73050)),IF(TRIM(TO_TEXT(F2))="","Sai định dạng ngày • Thiếu mã bút toán","Sai định dạng ngày"),IF(AND(N(I2)>0,N(J2)<=0),IF(TRIM(TO_TEXT(F2))="","Tiền chi • Thiếu mã bút toán",IF(AND(N(AO2)>0,N(AO2)>=N(I2)),"Lỗi: AO phải < tiền chi","Tiền chi • Sẵn sàng đối soát chi")),IF(OR(NOT(ISNUMBER(J2)),J2<=0),"Không có tiền vào hợp lệ",IF(TRIM(TO_TEXT(F2))="","Thiếu mã bút toán",IF(COUNTIF($F$2:$F$5000,F2)>1,"Trùng bút toán",IF(AND(N(AO2)>0,N(AO2)>=N(J2)),"Lỗi: AO phải < tiền thu",IF(W2="","Chưa có mã xác nhận",IF(NOT(ISNUMBER(AE2)),"Mã nội bộ hoặc số tiền sai định dạng: cần kiểm tra",IF(COUNTUNIQUE(ARRAYFORMULA(TRIM(REGEXREPLACE(SPLIT(SUBSTITUTE(W2,CHAR(13),""),CHAR(10),FALSE,TRUE),":.*$",""))))<>COUNTA(SPLIT(SUBSTITUTE(W2,CHAR(13),""),CHAR(10),FALSE,TRUE)),"Trùng mã trong ô",IF(AE2<>(J2-N(AO2)),"Lệch tiền phân bổ","Sẵn sàng (Pilot)")))))))))))))))
```

Áp dụng cùng quy tắc `b26Flag` / `b26Amt` (`AN2:AN5000`, `AO2:AO5000`) cho `AG2` và `AM2` trên `TK PL` (dùng `I/J/F/W/Y`).

---

## 4. Cập nhật các tab dẫn xuất (`gid=1508`, `1505`, `1506`, `1507`) & Conditional Formats

### 4A. `PHIẾU THU CHỜ & PHIẾU THU` (`gid=1508`)
- Trong **`A2`**: thêm điều kiện `*('TK công ty'!AF2:AF5000<>"Booking 2026 (ngoài sổ 2027)")* (tương tự cho `TK PL`, `TK NTS`, `Nguồn khác`) để dòng thuần Booking 2026 **KHÔNG** bị hút vào bảng Phiếu thu chờ!
- Với **cột D (`Tiền vào`)** của dòng hỗn hợp: hiển thị `('TK công ty'!F2:F5000 - N('TK công ty'!AO2:AO5000))` (hoặc giữ nguyên sao kê ở cột D nhưng bắt buộc `L`/`W` ghi rõ `MA_DON: 4,000,000` và đổi fallback ở `J2` từ `INDEX(D:D,r)` sang phần tiền 2027 để **không bao giờ** gán nhầm full `10,000,000` cho đơn 2027!).

### 4B. `Cần check lại TK công ty` (`gid=1505`)
```excel
=IFERROR(FILTER(HSTACK(CHOOSECOLS('TK công ty'!A2:O5000,1,3,4,5,6,7,8,9,10,11,12,15),'TK công ty'!AF2:AF5000),ARRAYFORMULA(IFERROR(REGEXMATCH(LOWER('TK công ty'!K2:K5000),"cần check lại"),FALSE)+((LEN('TK công ty'!AF2:AF5000)>0)*('TK công ty'!AF2:AF5000<>"Sẵn sàng (Pilot)")*('TK công ty'!AF2:AF5000<>"Chưa có mã xác nhận")*('TK công ty'!AF2:AF5000<>"Booking 2026 (ngoài sổ 2027)")))>0),"")
```

### 4C. `Cần check lại TK Phương Linh` (`gid=1506`)
```excel
=IFERROR(FILTER(HSTACK('TK PL'!A2:X5000,'TK PL'!Z2:AB5000,'TK PL'!AF2:AF5000),ARRAYFORMULA(IFERROR(REGEXMATCH(LOWER('TK PL'!V2:V5000),"cần check lại"),FALSE)+((LEN('TK PL'!AF2:AF5000)>0)*('TK PL'!AF2:AF5000<>"Sẵn sàng (Pilot)")*('TK PL'!AF2:AF5000<>"Chưa có mã xác nhận")*('TK PL'!AF2:AF5000<>"Booking 2026 (ngoài sổ 2027)")))>0),"")
```

### 4D. `CHƯA XÁC NHẬN MÃ` (`gid=1507`) & Conditional Formats
- Loại trừ `'...'!AF2:AF5000="Booking 2026 (ngoài sổ 2027)"` khỏi công thức lọc của tab `CHƯA XÁC NHẬN MÃ` (`gid=1507`).
- Mở rộng toàn bộ 5 quy tắc Conditional Formatting trên 4 tab nguồn từ `A2:AM5000` -> **`A2:AO5000`** và thêm 1 quy tắc riêng cho Booking 2026 thuần:
  - Dải: `A2:AO5000`
  - Công thức: `=$AN2=TRUE`
  - Màu nền đề xuất: Xanh dương/xám nhạt **`#E8F0FE`** (phân biệt rõ với Xanh lá `#E6F4EA` đã lập phiếu 2027 và Đỏ `#FCE8E6` lỗi).
