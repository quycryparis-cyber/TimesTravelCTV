'use strict';

/**
 * v6.11.4 (The 27 Batch 1 — w1-gas-sync: #3 T27-M03 & #4 T27-M04 GAS Layer):
 * 1) Unified VÉ SUNWORLD (5 parks) & VÉ VIN (4 parks) parser -> exact 9 parks (0 hard-coding of 9,
 *    0 VinWonders · LOẠI VÉ garbage, 0 combo-as-park split, auto-supports 10th park).
 * 2) Extracts applyPeriodRaw (Col B NGÀY ÁP DỤNG), validFrom, validTo, isExpiredSource, blackoutMonths
 *    BEFORE stripTicketDateTokens_, and reads Col I (Sun World) / Col I-J (Vin) GHI CHÚ verbatim.
 * 3) syncTicketsMirrorV2_ preserves Col 0 (LOẠI VÉ) & Col 1 (NGÀY ÁP DỤNG) on VÉ VIN & VÉ SUNWORLD,
 *    emitting exact 9 mirror docs matching 1-1 with flat index IDs, hydrating cleanly into TicketCatalogNormalizer.
 * 4) Landtour (#4): raises safeMultilineNote_ ceiling >= 4000 (preserving all 11 bullets of A69 Cu Lao Cham & long lines),
 *    separates A118 Rung Dua pickup surcharge from excludes -> notes (idempotent, 0 price change, shortDesc=''),
 *    and locks PENDING_UPDATE tours against stale image/docSource/docUrl fallback.
 * 5) Zero-Wipe Guards on pushLandtours & pushTickets + syncLandtoursFromSheet & syncTicketsFromSheet.
 * 6) purgeStaleTicketMirrors_ removes ONLY stale portal_public/ticket_* docs from previous index.
 * 7) 1-1 Parity between FirestoreSync.gs / SyncEngine.gs and MergedCode.gs including bumpPublicStampAndInvalidate.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

const ROOT = resolveRepo();
const GAS_DIR = resolveWork('RC6', 'SOURCE-PRIVATE', 'gas');

// Representative exact production layout from File Chuan 'VÉ SUNWORLD ' (gid=1577846474)
const REAL_SUNWORLD_ROWS = [
  ['TIMES TRAVEL - BẢNG GIÁ VÉ SUNWORLD 2026\n(Vé QR code qua cổng trực tiếp, xuất vé ngay và luôn - KHÔNG hoàn/huỷ/đổi trong mọi trường hợp)', '', '', '', '', '', '', '', ''],
  ['LOẠI VÉ', 'NGÀY ÁP DỤNG', 'GIÁ CÔNG BỐ', '', '', 'GIÁ ĐẠI LÝ', '', '', 'GHI CHÚ'],
  ['', '', 'NL', 'TE', 'NCT*', 'NL', 'TE', 'NCT*', ''],
  ['Vé Cáp Treo Sapa Sun World Fansipan Legend  |  (Update 05/01/2026)', '', '', '', '', '', '', '', ''],
  ['Cáp treo khứ hồi', '', '850.000', '550.000', '', '802.000', '526.000', '', ''],
  ['Mường Hoa 2 chiều', '', '200.000', '', '', '190.000', '', '', ''],
  ['Cáp + Buffet trưa', '', '1.100.000', '750.000', '', '1.030.000', '680.000', '', ''],
  ['LƯU Ý NHANH\n(+ xem chi tiết)', '• Dưới 1m miễn; 1m–1m39 giá TE; trên 1m40 giá NL.', '', '', '', '', '', '', ''],
  ['THÔNG TIN CHI TIẾT\n1. QUY ĐỊNH VỀ CHIỀU CAO\nDu khách cao dưới 1m00: miễn phí.\nDu khách cao từ 1m0 - 1m39: áp dụng giá trẻ em.\nDu khách cao trên 1m40: áp dụng giá người lớn.\n' + 'Ghi chú chi tiết vận hành khu du lịch Fansipan Legend. '.repeat(14), '', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['SunWorld Bà Nà Hill  |  Update 05/01/2026  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé Cáp Treo\nKhách ngoại tỉnh', '', '1.000.000', '800.000', '800.000', '950.000', '770.000', '770.000', ''],
  ['COMBO CÁP + BUFFET TRƯA\nKhách ngoại tỉnh', '', '1.300.000', '1.000.000', '1.150.000', '1.170.000', '920.000', '1.050.000', '- Vé cáp treo được sử dụng không giới hạn số lần trong vòng 3 ngày kể từ khi kích hoạt. Vé F&B được sử dụng 1 lần'],
  ['WOWPASS (GOLD)', '', '1.000.000', '', '', '920.000', '', '', '- Được sử dụng lối đi ưu tiên lên/xuống Cáp treo'],
  ['LƯU Ý NHANH\n(+ xem chi tiết)', '• Dưới 1m miễn vé vào cổng; TE 1m–1m40, NL trên 1m4.', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['Sunworld Phú Quốc  |  (Hòn Thơm)  |  Update 05/01/2026  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé Show Kiss of The Sea (gồm Cầu Hôn)', '', '1.000.000', '', '', '730.000', '', '', ''],
  ['Vé cáp treo Hòn Thơm khứ hồi', '', '850.000', '700.000', '', '785.000', '650.000', '', ''],
  ['Combo Cáp treo khứ hồi + Buffet', '', '1.150.000', '900.000', '', '990.000', '780.000', '', ''],
  ['LƯU Ý NHANH\n(+ xem chi tiết)', '• Một số gói Show gồm Cầu Hôn.', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  // Non-SunWorld show block on same sheet (must NOT leak into Phu Quoc notes or create 10th park)
  ['Vé show Ký ức Hội An  |  (Update 05/01/2026)  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Eco', '', '600.000', '300.000', '', '450.000', '270.000', '', ''],
  ['VIP', '', '1.200.000', '600.000', '', '1.050.000', '570.000', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['SunWorld HẠ LONG  |  (Update 06/01/2026)', '', '', '', '', '', '', '', ''],
  ['Cáp Nữ Hoàng', '01/01 - 31/12/2026', '380.000', '280.000', '', '362.000', '270.000', '', ''],
  ['Công Viên Rồng', '01/01 - 23/04/2026 & 03/09 - 31/12/2026', '150.000', '150.000', '', '145.000', '145.000', '', ''],
  ['Công Viên Rồng', '24/04 - 02/09/2026', '300.000', '200.000', '', '285.000', '195.000', '', 'HẾT HẠN'],
  ['Công Viên Nước', '01/04 - 23/04/2026 & 03/09 - 30/09/2026', '150.000', '', '', '145.000', '', '', 'HẾT HẠN · Giá chung'],
  ['LƯU Ý NHANH\n(+ xem chi tiết)', '• Xem kỳ áp dụng ở cột B; không bán vé hết hạn.', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['Sun World Bà Đen  |  Update 05/01/2026  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé Tuyến Cáp Đỉnh Vân Sơn', '01/01 - 31/12/2026', '450.000', '350.000', '', '435.000', '340.000', '', ''],
  ['Combo Đỉnh Vân Sơn + Buffet (300k)\nTrong tuần', '01/01 - 15/02/2026\n04/05 - 31/12/2026', '650.000', '450.000', '', '620.000', '435.000', '', ''],
  ['Combo Đỉnh Vân Sơn + Buffet (300k)', '16/2 - 03/05/2026', '700.000', '500.000', '', '665.000', '480.000', '', 'HẾT HẠN'],
  ['LƯU Ý NHANH\n(+ xem chi tiết)', '• Phân biệt đúng kỳ giá và ngày trong tuần/cuối tuần/lễ.', '', '', '', '', '', '', ''],
  ['SUN WORLD BA DEN MOUNTAIN\nLỊCH VẬN HÀNH CÁP TRONG THỜI GIAN BẢO TRÌ\n[Lịch bảo trì lịch sử 2023 – không phải giá vé]\nNgày: 4–8.12.2023\nTuyến cáp được bảo trì: CHÙA HANG', '', '', '', '', '', '', '', '']
];

// Representative exact production layout from File Chuan 'VÉ VIN ' (gid=590596868)
const REAL_VIN_ROWS = [
  ['BẢNG GIÁ VÉ VUI CHƠI VINWONDERS\n(Vé QR code qua cổng trực tiếp, xuất vé ngay và luôn - KHÔNG hoàn/huỷ/đổi trong mọi trường hợp)', '', '', '', '', '', '', '', ''],
  ['LOẠI VÉ', 'NGÀY ÁP DỤNG', 'GIÁ CÔNG BỐ', '', '', 'GIÁ ĐẠI LÝ', '', '', 'GHI CHÚ'],
  ['', '', '≥ 140cm', '100–<140cm', '≥ 60 tuổi', '≥ 140cm', '100–<140cm', '≥ 60 tuổi', ''],
  ['VinWonders Phú Quốc  |  Update 06/01/2026  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['VÉ TIÊU CHUẨN', '', '', '', '', '', '', '', ''],
  ['Vé vào cửa VinWonders Phú Quốc', '', '950.000', '710.000', '710.000', '894.000', '673.000', '673.000', ''],
  ['Vé vào cửa VinWonders Phú Quốc', '07/01 - 31/12/2026', '850.000', '650.000', '650.000', '802.000', '618.000', '618.000', ''],
  ['Combo VinWonders & Safari', '', '1.500.000', '1.100.000', '', '1.410.000', '1.042.000', '', 'Vé vào cửa 01 lần mỗi khu VinWonders, Safari trong 01 ngày cho cùng 01 khách'],
  ['COMBO VÉ + ẨM THỰC TICKET + F&B COMBO', '', '', '', '', '', '', '', ''],
  ['Vé vào cửa VinWonders + Buffet 350k\n(Nhà Hàng Gate Way)', '', '1.240.000', '840.000', '1.010.000', '1.170.000', '792.000', '959.000', ''],
  ['GÓI “COMBO FASTPASS”', '', '', '', '', '', '', '', ''],
  ['Combo Safari + Zoo Tram + Fastpass (qua cổng)', 'Từ nay đến hết 31/03/2026', '1.100.000', '900.000', '', '1.050.000', '870.000', '', 'Combo vé tiêu chuẩn vào cổng + Lượt ưu tiên qua cổng.\nThời gian áp dụng: Từ nay đến hết 31/03/2026\n\nĐã hết hạn theo nguồn; không bán khi chưa có giá mới.'],
  ['Combo VinWonders + Buggy + Fastpass qua cổng', 'now - 31/03/2026', '1.200.000', '960.000', '', '1.140.000', '920.000', '', ''],
  ['Combo VinWonders + Safari + Buggy + Zoo Tram + Fastpass (qua cổng)', 'Từ nay đến hết 31/03/2026', '2.000.000', '1.600.000', '', '1.880.000', '1.520.000', '', ''],
  ['GÓI COMBO “VENICE ALL-IN-ONE”', '', '', '', '', '', '', '', ''],
  ['Combo Venice + Bảo tàng gấu Teddy', 'Từ nay đến hết 31/03/2026', '300.000', '225.000', '300.000', '275.000', '211.000', '275.000', 'Dạo thuyền Venice, thưởng thức Tinh hoa Việt Nam.\nThời gian áp dụng: Từ nay đến hết 31/03/2026\n\nĐã hết hạn theo nguồn; không bán khi chưa có giá mới.'],
  ['Combo Venice + Show Tinh hoa Việt Nam', 'Từ nay đến hết 31/03/2026', '400.000', '300.000', '400.000', '360.000', '275.000', '360.000', ''],
  ['Combo Venice + Show Tinh hoa Việt Nam + Bảo tàng gấu Teddy', 'Từ nay đến hết 31/03/2026', '500.000', '380.000', '500.000', '455.000', '343.000', '455.000', ''],
  ['DỊCH VỤ MEET & GREET + TRÀ CHIỀU', '', '', '', '', '', '', '', ''],
  ['Gói Meet & Greet\nMeet & Greet Package (1 khách)', '', '300.000', '', '', '295.000', '', '', 'Chi tiết dịch vụ bao gồm:\n- Vé vào Vịnh tiên cá'],
  ['Tour "Nhốt người thả thú" với 05 điểm chạm độc đáo', '', '', '', '', '', '', '', ''],
  ['Gói tour\nTour Package', '', '350.000', '', '', '342.000', '', '', 'Chi tiết dịch vụ bao gồm:\n- Line ưu tiên xe bus Safari'],
  ['Gói sản phẩm trải nghiệm làng nghề truyền thống và cổ phục', '', '', '', '', '', '', '', ''],
  ['Làng Nghề Ký Ức Việt', '', '200.000', '', '', '190.000', '', '', 'Làng nghề ký ức Việt: 200,000 VND'],
  ['Grandworld  |  Phú Quốc 2025  |  Update 06/01/2026  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé vào cửa Bảo tàng gấu', '', '200.000', '150.000', '150.000', '190.000', '145.000', '145.000', ''],
  ['Vé Venice Water Taxi', '', '200.000', '150.000', '150.000', '190.000', '145.000', '145.000', 'Vé 01 lượt đi thuyền trên sông Venice Grand World trong 01 ngày'],
  ['SPECIAL TOUR', '', '', '', '', '', '', '', ''],
  ['Tour Daily GrandWorld Phú Quốc trọn vị', '', '300.000', '', '', '270.000', '', '', 'Vé vào cửa 1 lần Bảo tàng gấu + Show diễn Teddy Bear'],
  ['VinWonders Nha Trang  |  Update 18/06/2025  |  Giá có thể thay đổi  |  Check lại trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé vào cửa tiêu chuẩn + Cáp treo 2 chiều', '', '950.000', '710.000', '710.000', '913.000', '688.000', '688.000', ''],
  ['Vé vào cửa tiêu chuẩn + Cáp treo 2 chiều +\n Buggy (free bỏng ngô) (Đóng GĐ tháng 6-7-8)', '', '1.045.000', '817.000', '817.000', '1.002.000', '788.000', '788.000', 'Nguồn ghi đóng GĐ tháng 6-7-8; kiểm tra trước khi book.'],
  ['Giá vé cáp treo/vé tàu 2 chiều sang \nVinpearl Harbour 1 lần', '', '200.000', '', '', '180.000', '', '', ''],
  ['VinWonders Nam  |  Hoi An  |  (Update 06/01/2026)  |  Giá có thể thay đổi  |  Check lại giá trước khi book', '', '', '', '', '', '', '', ''],
  ['Vé vào cửa tiêu chuẩn', '', '650.000', '450.000', '450.000', '605.000', '425.000', '425.000', '- Các vé có Buffet trưa: phục vụ tại nhà hàng Deliland (hàng ngày)'],
  ['WONDERS NGON\nCombo vé + Buffet/ vé ẩm thực 300k', '', '840.000', '540.000', '650.000', '776.000', '506.000', '605.000', ''],
  ['SUNSET PREMIUM\nVào cửa sau 13h30 & Xe điện', '', '750.000', '', '', '695.000', '', '', '- 13:30 – 17:30 daily.']
];

const REAL_VIN_MERGES = [
  { r1: 2, c1: 3, nr: 1, nc: 3 }, // GIA CONG BO merged C2:E2
  { r1: 2, c1: 6, nr: 1, nc: 3 }, // GIA DAI LY merged F2:H2
  { r1: 12, c1: 9, nr: 3, nc: 1 }, // Fastpass Col I merged across 3 expired combos
  { r1: 16, c1: 9, nr: 3, nc: 1 }  // Venice All-in-one Col I merged across 3 expired combos
];

// Canonical 7 Landtours with exact A69 (11 bullets Cu Lao Cham, > 600 chars) & A118 (Rung Dua pickup surcharge in excludes)
const REAL_LANDTOUR_ROWS = [
  ['TIMES TRAVEL', '', '', ''],
  ['BẢNG GIÁ LANDTOUR ĐÀ NẴNG', '', '', ''],
  ['Hiệu lực: 20/09/2026 – 31/12/2026', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – BÀ NÀ HILLS', '', '', ''],
  ['Giờ khởi hành', '08h30 – 16h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', '', '1.320.000', '1.270.000'],
  ['Người lớn quốc tế', '', '1.370.000', '1.320.000'],
  ['Trẻ em Việt Nam', '1–1,4m', '1.110.000', '1.060.000'],
  ['Trẻ em quốc tế', '1–1,4m', '1.150.000', '1.100.000'],
  ['Em bé', 'Dưới 1m', 'Miễn phí', 'Miễn phí'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ba-na-hills.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe du lịch đưa đón khứ hồi Đà Nẵng – Bà Nà Hills\n• Vé cáp treo khứ hồi', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Phụ thu đón tiễn ngoài khu vực trung tâm: 100.000đ/lượt/tour.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '16h00 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '550.000', '500.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '275.000', '250.000'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL', '375.000', '350.000'],
  ['ẢNH LỊCH TRÌNH', '', '', ''], // Blank -> PENDING_UPDATE, MUST NOT inherit stale image/docSource!
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón và hướng dẫn viên Times Travel\n• Tham quan Ngũ Hành Sơn và phố cổ Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân, đồ uống ngoài chương trình', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em 1-4 tuổi: free', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI', '', '', ''],
  ['Giờ khởi hành', 'Đang xác nhận', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 1,4m', '1.080.000', '1.030.000'],
  ['Người lớn quốc tế', 'Trên 1,4m', '1.180.000', '1.130.000'],
  ['Trẻ em Việt Nam', '1–1,4m · 50% giá NL', '540.000', '515.000'],
  ['Trẻ em quốc tế', '1–1,4m · 50% giá NL', '640.000', '615.000'],
  ['Em bé', 'Dưới 1m', 'Miễn phí', 'Miễn phí'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-nui-than-tai.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón\n• Vé vào cổng\n• Ăn trưa', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Massage, tắm Tiên, Trà Đạo', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em dưới 1m: miễn phí.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – CÙ LAO CHÀM', '', '', ''],
  ['Giờ khởi hành', '08h00 – 15h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Đón tại Đà Nẵng · Người lớn Việt Nam', 'Trên 9 tuổi', '650.000', '600.000'],
  ['Đón tại Đà Nẵng · Người lớn quốc tế', 'Trên 9 tuổi', '750.000', '700.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '1–<4 tuổi · 50% giá NL', '325.000', '300.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '1–<4 tuổi · 50% giá NL', '425.000', '400.000'],
  ['Đón tại Đà Nẵng · Trẻ em Việt Nam', '4–9 tuổi · 80% giá NL', '520.000', '480.000'],
  ['Đón tại Đà Nẵng · Trẻ em quốc tế', '4–9 tuổi · 80% giá NL', '620.000', '580.000'],
  ['Đón tại cảng · Người lớn Việt Nam', 'Trên 9 tuổi', '590.000', '540.000'],
  ['Đón tại cảng · Người lớn quốc tế', 'Trên 9 tuổi', '690.000', '640.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '1–<4 tuổi · 50% giá NL', '295.000', '270.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '1–<4 tuổi · 50% giá NL', '395.000', '370.000'],
  ['Đón tại cảng · Trẻ em Việt Nam', '4–9 tuổi · 80% giá NL', '472.000', '432.000'],
  ['Đón tại cảng · Trẻ em quốc tế', '4–9 tuổi · 80% giá NL', '572.000', '532.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-cu-lao-cham.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  [
    [
      '• Xe ô tô đời mới, lái xe thân thiện, vui vẻ (ít nhất 05 năm kinh nghiệm); theo điểm đón',
      '• Cano cao tốc chất lượng cao',
      '• HDV chuyên nghiệp, vui vẻ, nhiệt huyết, tận tâm (ít nhất 03 năm kinh nghiệm đi tour)',
      '• Phí tham quan và lặn biển theo chương trình (lặn nông gồm mặt nạ, ống thở)',
      '• Tham quan và ăn trưa tại Bãi Ông',
      '• Ăn trưa hải sản 150.000đ/suất tại Bãi Ông (có thực đơn riêng cho khách ăn chay)',
      '• Ghế bố nghỉ ngơi, thư giãn tại Bãi Ông',
      '• Phí thủ tục hải quan xuất – nhập cảng',
      '• Nước suối 01 chai/khách/ngày',
      '• Bảo hiểm trọn tour 30.000.000đ/người',
      '• Thuế VAT — ' + 'Chi tiết lịch trình bảo toàn đầy đủ không bị cắt ở ngưỡng 500 ký tự. '.repeat(10)
    ].join('\n'),
    '', '', ''
  ],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân, đồ uống ngoài chương trình\n• Các chi phí phát sinh khác', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em dưới 1 tuổi: free\n\nPhụ thu đón tiễn ngoài Sơn Trà, Hải Châu, Thanh Khê, đầu Liên Chiểu: 100.000đ/lượt/tour.', '', '', ''],
  ['', '', '', ''],
  ['ĐÀ NẴNG – HUẾ', '', '', ''],
  ['Giờ khởi hành', '07h30 – 17h45', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '840.000', '790.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '940.000', '890.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '420.000', '395.000'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL', '520.000', '495.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-hue.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón\n• Vé tham quan\n• Ăn trưa', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• Chi phí cá nhân', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
  ['', '', '', ''],
  ['LINH ỨNG – NGŨ HÀNH SƠN – HỘI AN', '', '', ''],
  ['Giờ khởi hành', '13h30 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Trên 9 tuổi', '605.000', '555.000'],
  ['Người lớn quốc tế', 'Trên 9 tuổi', '705.000', '655.000'],
  ['Trẻ em Việt Nam', '5–9 tuổi · 50% giá NL', '302.500', '277.500'],
  ['Trẻ em quốc tế', '5–9 tuổi · 50% giá NL + phụ thu quốc tế', '402.500', '377.500'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe đưa đón tận nơi ở Đà Nẵng\n• Vé Ngũ Hành Sơn, Hội An', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  ['• VAT 10% (khi cần hóa đơn)', '', '', ''],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Trẻ em từ 1 – 4 tuổi miễn phí.', '', '', ''],
  ['', '', '', ''],
  ['NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN', '', '', ''],
  ['Giờ khởi hành', '13h30 – 21h00', 'Hiệu lực', '20/09–31/12/2026'],
  ['ĐỐI TƯỢNG / TÙY CHỌN', 'ĐIỀU KIỆN ÁP DỤNG', 'GIÁ KHÁCH LẺ (đ/khách)', 'GIÁ ĐẠI LÝ / CTV (đ/khách)'],
  ['Người lớn Việt Nam', 'Từ đủ 9 tuổi', '800.000', '750.000'],
  ['Người lớn quốc tế', 'Từ đủ 9 tuổi', '900.000', '850.000'],
  ['Em bé Việt Nam', '1–4 tuổi · Có ghế và nước trên xe', '150.000', '150.000'],
  ['Em bé quốc tế', '1–4 tuổi · Có ghế và nước trên xe', '250.000', '250.000'],
  ['Trẻ em Việt Nam', '5–dưới 9 tuổi · 50% giá NL', '400.000', '375.000'],
  ['Trẻ em quốc tế', '5–dưới 9 tuổi · 50% giá NL', '500.000', '475.000'],
  ['ẢNH LỊCH TRÌNH', 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-rung-dua-hoi-an.webp', '', ''],
  ['TOUR BAO GỒM', '', '', ''],
  ['• Xe du lịch đời mới, hệ thống máy lạnh, lái xe kinh nghiệm.\n• Hướng dẫn viên suốt tuyến.\n• Vé tham quan các điểm.', '', '', ''],
  ['KHÔNG BAO GỒM', '', '', ''],
  [
    '• Chi phí cá nhân.\n• Tiền tip cho lái xe và HDV.\n• Chi phí thang máy Ngũ Hành Sơn (nếu quý khách có nhu cầu sử dụng).\nPhụ thu đón tiễn ngoài Sơn Trà, Hải Châu, Thanh Khê, đầu Liên Chiểu: 100.000đ/lượt/tour.',
    '', '', ''
  ],
  ['GHI CHÚ & LƯU Ý', '', '', ''],
  ['• Cung cấp danh sách đoàn gồm đầy đủ thông tin cá nhân, điện thoại liên lạc.\n\n• Trẻ dưới 1 tuổi free', '', '', '']
];

function makeMockSheet(name, gid, grid, { hidden = false, merges = [] } = {}) {
  const maxC = Math.max(1, ...grid.map((r) => r.length));
  return {
    getName: () => name,
    getSheetId: () => gid,
    isSheetHidden: () => hidden,
    getLastRow: () => grid.length,
    getLastColumn: () => maxC,
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => String(row[c1 - 1 + i] ?? ''))
      )),
      getValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map((row) => (
        Array.from({ length: nc }, (_, i) => (row[c1 - 1 + i] !== undefined ? row[c1 - 1 + i] : ''))
      )),
      getRichTextValues: () => grid.slice(r1 - 1, r1 - 1 + nr).map(() => (
        Array.from({ length: nc }, () => ({ getLinkUrl: () => null, getRuns: () => [] }))
      )),
      getFormulas: () => grid.slice(r1 - 1, r1 - 1 + nr).map(() => Array.from({ length: nc }, () => '')),
      getMergedRanges: () => merges.map((m) => ({
        getRow: () => m.r1,
        getColumn: () => m.c1,
        getNumRows: () => m.nr,
        getNumColumns: () => m.nc
      }))
    })
  };
}

function buildSheetsV4GridPayload(sheetsSpec) {
  return {
    sheets: sheetsSpec.map(({ name, gid, grid, merges = [] }) => ({
      properties: {
        sheetId: gid,
        title: name,
        gridProperties: { rowCount: grid.length, columnCount: Math.max(9, ...grid.map((r) => r.length)) }
      },
      merges: merges.map((m) => ({
        startRowIndex: m.r1 - 1,
        endRowIndex: m.r1 - 1 + m.nr,
        startColumnIndex: m.c1 - 1,
        endColumnIndex: m.c1 - 1 + m.nc
      })),
      data: [{
        columnMetadata: Array.from({ length: 10 }, () => ({ pixelSize: 120 })),
        rowMetadata: grid.map(() => ({ hiddenByUser: false, hiddenByFilter: false })),
        rowData: grid.map((row) => ({
          values: row.map((v) => ({
            formattedValue: String(v ?? ''),
            effectiveFormat: { textFormat: { bold: false, fontSize: 10 } }
          }))
        }))
      }]
    }))
  };
}

function loadGasEnv({ useMerged = false, fsDocs = {}, sheetsV4Payload = null } = {}) {
  const secret = 'unit-test-secret-v6114-t27-gas-sync-32chars';
  const vaultKey = 'a'.repeat(64);
  const props = {
    CTV_MODE: 'PRODUCTION',
    CTV_BOOK: 'FILE_CHUAN_V6114',
    CTV_PRODUCTION_BOOK: 'FILE_CHUAN_V6114',
    CTV_ENABLE_PRODUCTION: 'YES',
    CTV_ALLOWLIST: 'ALL_CATALOG',
    CTV_APPROVE_ALL_PRODUCTION: 'YES',
    CTV_HASH_SECRET: secret,
    CTV_FS_PROJECT_ID: 'timestravelctv',
    CTV_FS_API_KEY: 'test-api-key',
    CTV_FS_EMAIL: 'sync@timestravel.vn',
    CTV_FS_PASSWORD: 'test-password',
    CTV_FS_VAULT_KEY: vaultKey,
    GAS_WEBHOOK_KEY: 'test-webhook-key'
  };
  const calls = { patches: [], deletes: [], edgeInvalidates: [], sheetsV4: [] };

  const makeResp = (code, bodyObj) => ({
    getResponseCode: () => code,
    getContentText: () => (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj))
  });

  const handleFetch = (url, opts = {}) => {
    const u = String(url || '');
    const method = String(opts.method || 'get').toLowerCase();
    if (u.includes('identitytoolkit.googleapis.com')) {
      return makeResp(200, { idToken: 'mock-id-token-v6114' });
    }
    if (u.includes('/api/catalog-edge')) {
      calls.edgeInvalidates.push({ url: u, payload: JSON.parse(opts.payload || '{}') });
      return makeResp(200, { ok: true });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      calls.sheetsV4.push(u);
      if (sheetsV4Payload) return makeResp(200, sheetsV4Payload);
      return makeResp(404, {});
    }
    if (u.includes('firestore.googleapis.com/v1/projects/')) {
      const m = /\/documents\/([^?]+)/.exec(u);
      const docPath = m ? decodeURIComponent(m[1]) : '';
      if (method === 'get') {
        if (Object.prototype.hasOwnProperty.call(fsDocs, docPath)) {
          return makeResp(200, fsDocs[docPath]);
        }
        return makeResp(404, {});
      }
      if (method === 'patch') {
        const body = JSON.parse(opts.payload || '{}');
        calls.patches.push({ docPath, body, url: u });
        fsDocs[docPath] = body;
        return makeResp(200, body);
      }
      if (method === 'delete') {
        calls.deletes.push(docPath);
        delete fsDocs[docPath];
        return makeResp(200, {});
      }
    }
    return makeResp(404, {});
  };

  const cacheStore = new Map();
  const ctx = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    UrlFetchApp: {
      fetch: handleFetch,
      fetchAll: (reqs) => reqs.map((r) => handleFetch(r.url, r))
    },
    ScriptApp: {
      getOAuthToken: () => 'mock-oauth-token'
    },
    Utilities: {
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()),
      computeHmacSha256Signature: (val, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(val), 'utf8').digest()),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
      formatDate: () => '2026-12-26',
      sleep: () => {}
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] || '',
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; },
        getProperties: () => ({ ...props })
      }),
      getDocumentProperties: () => ({ getProperty: () => '', setProperty: () => {}, deleteProperty: () => {}, getProperties: () => ({}) })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => { cacheStore.set(k, String(v)); },
        remove: (k) => { cacheStore.delete(k); }
      })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    CTV: {
      config: () => ({ mode: 'PRODUCTION', book: 'FILE_CHUAN_V6114', allCatalog: true, approveAllCopy: true, gids: new Set() }),
      eligible: () => true,
      catalogRecord: () => undefined,
      digest: (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'),
      hash: (v, d) => crypto.createHmac('sha256', secret).update(`${d}:${v}`, 'utf8').digest('hex'),
      key: (_cfg, suffix) => `CTV_TEST_V6114_${suffix}`,
      props: () => ({
        getProperty: (k) => props[k] || '',
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: (k) => { delete props[k]; },
        getProperties: () => ({ ...props })
      })
    }
  };
  vm.createContext(ctx);
  if (useMerged) {
    vm.runInContext(fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8'), ctx, { filename: 'MergedCode.gs' });
  } else {
    for (const f of ['TabRouter.gs', 'AutoCatalog.gs', 'Parser.gs', 'FirestoreSync.gs', 'GoogleNativeEngine.gs', 'SyncEngine.gs']) {
      vm.runInContext(fs.readFileSync(path.join(GAS_DIR, f), 'utf8'), ctx, { filename: f });
    }
  }
  vm.runInContext('this.CTVSync = CTVSync; this.CTVFirestore = CTVFirestore;', ctx);
  return { ctx, calls, fsDocs };
}

test('v6.11.4 [1/7] Ticket parser (VÉ SUNWORLD 5 parks + VÉ VIN 4 parks = 9 parks, 0 hard-coded 9, validity & blackout before strip, Col I/J notes)', () => {
  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const { ctx } = loadGasEnv({ useMerged });
    const swSheet = makeMockSheet('VÉ SUNWORLD ', 1577846474, REAL_SUNWORLD_ROWS);
    const vinSheet = makeMockSheet('VÉ VIN ', 590596868, REAL_VIN_ROWS, { merges: REAL_VIN_MERGES });
    const book = { getId: () => 'FILE_CHUAN_V6114', getSheets: () => [swSheet, vinSheet] };

    const items = ctx.CTVSync.parseTicketsFromSheet(book);
    assert.equal(items.length, 9, `${tag}: must emit strictly 9 parks (5 Sun World + 4 VinWonders), got ${items.map((x) => x.title).join(', ')}`);

    const swItems = items.filter((x) => x.id.startsWith('tk-sw-'));
    const vinItems = items.filter((x) => x.id.startsWith('tk-vin-'));
    assert.equal(swItems.length, 5, `${tag}: VÉ SUNWORLD must have 5 parks`);
    assert.equal(vinItems.length, 4, `${tag}: VÉ VIN must have 4 parks`);

    // Zero garbage titles like "VinWonders · LOẠI VÉ" or combo-as-park
    assert.equal(items.some((x) => /LOẠI VÉ|Combo Safari|Combo Venice|Fastpass|Giá có thể thay đổi/i.test(x.title)), false, `${tag}: must not emit header/combo garbage parks`);

    // Fansipan > 500-char detailed note must NOT be truncated at 500
    const fansipan = swItems.find((x) => /Fansipan/i.test(x.title));
    assert.ok(fansipan);
    assert.equal(fansipan.destination, 'Sa Pa');
    const longSwNote = fansipan.notes.find((n) => /Fansipan Legend/i.test(n));
    assert.ok(longSwNote && longSwNote.length > 600, `${tag}: Sun World note > 500 chars must not be truncated`);

    // Ba Na Hills NCT* mapped cleanly to Người lớn tuổi & Col I note attached
    const baNa = swItems.find((x) => /Bà Nà/i.test(x.title));
    assert.ok(baNa && baNa.destination === 'Đà Nẵng');
    assert.ok(baNa.prices.some((p) => /Người lớn tuổi/.test(p.label)), `${tag}: NCT* must map to Người lớn tuổi`);
    const baNaCombo = baNa.prices.find((p) => /BUFFET TRƯA/i.test(p.label));
    assert.match(baNaCombo.detailNote, /3 ngày kể từ khi kích hoạt/);

    // Sunworld Phu Quoc must NOT swallow Ky uc Hoi An Eco/VIP rows
    const swPq = swItems.find((x) => /Hòn Thơm|Phú Quốc/i.test(x.title));
    assert.ok(swPq && swPq.destination === 'Phú Quốc');
    assert.equal(swPq.prices.some((p) => /\bEco\b|\bVIP\b/i.test(p.label)), false);
    assert.equal(swPq.notes.some((n) => /\bEco\b.*600\.000/i.test(n)), false);

    // SunWorld Ha Long: multi-range 01/01-23/04/2026 & 03/09-31/12/2026 keeps validTo=2026-12-31, and HET HAN flagged
    const haLong = swItems.find((x) => /HẠ LONG/i.test(x.title));
    assert.ok(haLong && haLong.destination === 'Hạ Long');
    const dragonActive = haLong.prices.find((p) => /Công Viên Rồng/i.test(p.label) && !p.isExpiredSource);
    assert.ok(dragonActive);
    assert.equal(dragonActive.validFrom, '2026-01-01');
    assert.equal(dragonActive.validTo, '2026-12-31');
    const dragonExpired = haLong.prices.find((p) => /Công Viên Rồng/i.test(p.label) && p.isExpiredSource === true);
    assert.ok(dragonExpired);
    assert.equal(dragonExpired.validTo, '2026-09-02');

    // Sun World Ba Den: multiline period keeps validTo=2026-12-31; 16/2-03/05/2026 flagged expired; 2023 maintenance stays note
    const baDen = swItems.find((x) => /Bà Đen/i.test(x.title));
    assert.ok(baDen && baDen.destination === 'Tây Ninh');
    const bdActive = baDen.prices.find((p) => /Trong tuần/i.test(p.label));
    assert.equal(bdActive.validFrom, '2026-01-01');
    assert.equal(bdActive.validTo, '2026-12-31');
    const bdExpired = baDen.prices.find((p) => p.isExpiredSource === true);
    assert.ok(bdExpired && bdExpired.validTo === '2026-05-03');

    // VinWonders Phu Quoc: 6 expired rows (31/03/2026) parsed BEFORE stripTicketDateTokens_, plus active 07/01-31/12/2026
    const vinPq = vinItems.find((x) => /VinWonders Phú Quốc/i.test(x.title));
    assert.ok(vinPq && vinPq.destination === 'Phú Quốc');
    const activeVinRow = vinPq.prices.find((p) => p.validFrom === '2026-01-07' && p.validTo === '2026-12-31');
    assert.ok(activeVinRow, `${tag}: 07/01 - 31/12/2026 row must parse validFrom/validTo`);
    const expiredVinRows = vinPq.prices.filter((p) => p.validTo === '2026-03-31');
    assert.ok(expiredVinRows.length >= 12, `${tag}: 6 expired combos (adult+child) must carry validTo=2026-03-31`);
    assert.ok(expiredVinRows.every((p) => p.applyPeriodRaw && p.isExpiredSource === true), `${tag}: merged note must mark isExpiredSource=true`);
    const fastpassBuggy = vinPq.prices.find((p) => /Buggy \+ Fastpass/i.test(p.label));
    assert.equal(fastpassBuggy.applyPeriodRaw, 'now - 31/03/2026');
    assert.equal(fastpassBuggy.validTo, '2026-03-31');

    // Grand World Phu Quoc normalized cleanly
    const gwPq = vinItems.find((x) => /Grand World Phú Quốc/i.test(x.title));
    assert.ok(gwPq && gwPq.destination === 'Phú Quốc');

    // VinWonders Nha Trang: blackoutMonths [6, 7, 8] extracted BEFORE strip
    const vinNt = vinItems.find((x) => /Nha Trang/i.test(x.title));
    assert.ok(vinNt && vinNt.destination === 'Nha Trang');
    const ntBuggy = vinNt.prices.find((p) => /Buggy/i.test(p.label));
    assert.ok(ntBuggy);
    assert.deepEqual(Array.from(ntBuggy.blackoutMonths), [6, 7, 8]);
    assert.equal(ntBuggy.blackoutLabel, 'Đóng GĐ tháng 6-7-8');
    assert.match(ntBuggy.detailNote, /đóng GĐ tháng 6-7-8/i);

    // VinWonders Nam Hoi An
    const vinNha = vinItems.find((x) => /Nam Hoi An/i.test(x.title));
    assert.ok(vinNha && vinNha.destination === 'Hội An');

    // Prove NOT hard-coded to 9: adding a 10th park dynamically produces 10 parks!
    const extendedVin = [
      ...REAL_VIN_ROWS,
      ['VinWonders Vũ Yên  |  Update 10/01/2026', '', '', '', '', '', '', '', ''],
      ['Vé vào cửa tiêu chuẩn', '01/01 - 31/12/2026', '500.000', '350.000', '350.000', '460.000', '320.000', '320.000', '']
    ];
    const items10 = ctx.CTVSync.parseTicketsFromSheet({
      getId: () => 'FILE_CHUAN_V6114',
      getSheets: () => [swSheet, makeMockSheet('VÉ VIN ', 590596868, extendedVin, { merges: REAL_VIN_MERGES })]
    });
    assert.equal(items10.length, 10, `${tag}: adding a 10th park must dynamically yield 10 parks (not hard-coded 9)`);
  }
});

test('v6.11.4 [2/7] syncTicketsMirrorV2_: preserves Col 0 & Col B on VÉ VIN & VÉ SUNWORLD, emits 9 matching mirror docs, hydrates cleanly via TicketCatalogNormalizer', async () => {
  const { extractTicketPriceRowsFromMirror } = await import(repoFileUrl('src', 'utils', 'TicketCatalogNormalizer.js'));

  const v4Payload = buildSheetsV4GridPayload([
    { name: 'VÉ SUNWORLD ', gid: 1577846474, grid: REAL_SUNWORLD_ROWS },
    { name: 'VÉ VIN ', gid: 590596868, grid: REAL_VIN_ROWS, merges: REAL_VIN_MERGES }
  ]);

  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const { ctx } = loadGasEnv({ useMerged, sheetsV4Payload: v4Payload });
    const swSheet = makeMockSheet('VÉ SUNWORLD ', 1577846474, REAL_SUNWORLD_ROWS);
    const vinSheet = makeMockSheet('VÉ VIN ', 590596868, REAL_VIN_ROWS, { merges: REAL_VIN_MERGES });
    const book = { getId: () => 'FILE_CHUAN_V6114', getSheets: () => [swSheet, vinSheet] };

    const flatItems = ctx.CTVSync.parseTicketsFromSheet(book);
    const { docs, index } = ctx.CTVSync.syncTicketsMirrorV2_(book, flatItems);

    assert.equal(docs.length, 9, `${tag}: syncTicketsMirrorV2_ must emit exactly 9 mirror docs`);
    assert.equal(index.every((it) => Boolean(it.mirrorDocId && it.mirrorHash)), true, `${tag}: all 9 flat items must link 1-1 to their mirrorDocId`);

    // Verify VinWonders Phu Quoc mirror preserved Col 0 (LOẠI VÉ) & Col 1 (NGÀY ÁP DỤNG)
    const vinPqDoc = docs.find((d) => /VinWonders Phú Quốc/i.test(d.title));
    assert.ok(vinPqDoc, `${tag}: missing VinWonders Phu Quoc mirror doc`);
    const hydratedRows = extractTicketPriceRowsFromMirror(vinPqDoc.sheetMirror, index.find((x) => x.id === vinPqDoc.id));
    assert.ok(hydratedRows.length >= 15, `${tag}: hydrated mirror rows must preserve ticket labels & prices`);
    const hydratedExpired = hydratedRows.filter((r) => r.validTo === '2026-03-31');
    assert.ok(hydratedExpired.length >= 6, `${tag}: hydrated mirror must preserve Col B validTo=2026-03-31 so expired tickets never resurrect`);

    // Verify VinWonders Nha Trang mirror preserves blackoutMonths [6, 7, 8]
    const vinNtDoc = docs.find((d) => /Nha Trang/i.test(d.title));
    assert.ok(vinNtDoc);
    const ntHydrated = extractTicketPriceRowsFromMirror(vinNtDoc.sheetMirror, index.find((x) => x.id === vinNtDoc.id));
    const ntBuggy = ntHydrated.find((r) => /Buggy/i.test(r.label));
    assert.ok(ntBuggy && Array.isArray(ntBuggy.blackoutMonths) && ntBuggy.blackoutMonths.join(',') === '6,7,8');
  }
});

test('v6.11.4 [3/7] Landtour (#4 T27-M04): >=4000 ceiling (11 bullets A69 Cu Lao Cham), Rung Dua A118 pickup surcharge moved excludes -> notes, PENDING_UPDATE locks docSource/image', () => {
  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const prevFsLandtours = [
      {
        id: 'lt-edd626bd7a73',
        title: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
        scheduleImageUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp',
        coverUrl: 'https://ctv.timestravel.vn/assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp',
        docUrl: 'https://docs.google.com/document/d/WRONG_MASTER_DOC_ID_123456',
        docSource: { sourceType: 'GOOGLE_DOC', originDocId: 'WRONG_MASTER_DOC_ID_123456' }
      }
    ];
    const fsDocs = {
      'portal_public/landtours_index': {
        fields: { json: { stringValue: JSON.stringify(prevFsLandtours) } }
      }
    };
    const { ctx } = loadGasEnv({ useMerged, fsDocs });
    const ltSheet = makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, REAL_LANDTOUR_ROWS);
    const dbSheet = makeMockSheet('_LANDTOUR_TOUR_DB', 999001, [
      ['id', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'json'],
      ['lt-edd626bd7a73', '', '', '', '', '', '', '', '', '', JSON.stringify(prevFsLandtours[0])]
    ], { hidden: true });
    const book = {
      getId: () => 'FILE_CHUAN_V6114',
      getSheets: () => [ltSheet, dbSheet],
      getSheetByName: (n) => (n === '_LANDTOUR_TOUR_DB' ? dbSheet : null)
    };

    const items = ctx.CTVSync.parseLandtoursFromSheet(book);
    assert.equal(items.length, 7, `${tag}: must parse 7 canonical Landtours`);
    const byId = new Map(items.map((x) => [x.id, x]));

    // 1) Cu Lao Cham A69: all 11 bullets + > 600-char line preserved (NOT truncated at 500!)
    const clc = byId.get('lt-95c77a8b5d80');
    const clcLines = clc.includes.split('\n').filter(Boolean);
    assert.equal(clcLines.length, 11, `${tag}: Cu Lao Cham must preserve all 11 bullets`);
    assert.ok(clcLines[10].length > 600, `${tag}: long line > 500 chars must NOT be truncated (ceiling >= 4000)`);
    assert.equal(clc.shortDesc, '');

    // 2) Rung Dua A118: pickup surcharge moved from excludes -> notes (0 in excludes, 1 in notes, 0 price change)
    const rd = byId.get('lt-59259559f13a');
    assert.doesNotMatch(rd.excludes, /Phụ thu đón tiễn/i, `${tag}: Rung Dua excludes must NOT keep pickup surcharge`);
    assert.match(rd.excludes, /Chi phí thang máy Ngũ Hành Sơn/);
    assert.match(rd.notes, /Phụ thu đón tiễn ngoài Sơn Trà, Hải Châu, Thanh Khê, đầu Liên Chiểu: 100\.000đ\/lượt\/tour\./);
    assert.equal(rd.prices.length, 6);
    assert.equal(rd.prices[0].agencyPrice, 750000);
    assert.equal(rd.shortDesc, '');

    // 3) NHS-Hoi An 16h (blank ANH LICH TRINH -> PENDING_UPDATE): MUST NOT copy stale image/docUrl/docSource from DB or Firestore
    const nhs = byId.get('lt-edd626bd7a73');
    assert.equal(nhs.itineraryImageStatus, 'PENDING_UPDATE');
    assert.equal(nhs.scheduleImageUrl, '');
    assert.equal(nhs.coverUrl, '');
    assert.equal(nhs.thumbnail, '');
    assert.equal(nhs.docUrl, '');
    assert.equal(nhs.docSource, null);

    const syncRes = ctx.CTVSync.syncLandtoursFromSheet(book);
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.count, 7);
    const syncedArr = JSON.parse(fsDocs['portal_public/landtours_index'].fields.json.stringValue);
    const syncedNhs = syncedArr.find((x) => x.id === 'lt-edd626bd7a73');
    assert.equal(syncedNhs.scheduleImageUrl, '');
    assert.equal(syncedNhs.docUrl, '');
    assert.equal(syncedNhs.docSource, null);
  }
});

test('v6.11.4 [4/7] Zero-Wipe Guards on pushLandtours & pushTickets + syncLandtoursFromSheet & syncTicketsFromSheet', () => {
  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const { ctx, calls } = loadGasEnv({ useMerged });

    // 1) pushLandtours([]) -> blocked
    assert.equal(ctx.CTVFirestore.pushLandtours([]), false, `${tag}: pushLandtours([]) must be blocked`);
    assert.equal(ctx.CTVFirestore.lastError(), 'ZERO_WIPE_LANDTOURS_EMPTY');

    // 2) pushLandtours(6 canonical items) -> blocked
    const sixCanon = Array.from({ length: 6 }, (_, i) => ({
      id: 'lt-000' + i,
      canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
      sourceGid: '878309545'
    }));
    assert.equal(ctx.CTVFirestore.pushLandtours(sixCanon), false, `${tag}: pushLandtours(<7 canonical) must be blocked`);
    assert.match(ctx.CTVFirestore.lastError(), /ZERO_WIPE_LANDTOURS_CANONICAL_LT_7/);

    // 3) pushTickets([]) -> blocked
    assert.equal(ctx.CTVFirestore.pushTickets([]), false, `${tag}: pushTickets([]) must be blocked`);
    assert.equal(ctx.CTVFirestore.lastError(), 'ZERO_WIPE_TICKETS_EMPTY');

    // 4) pushTickets(3 parks) -> blocked
    const threeParks = Array.from({ length: 3 }, (_, i) => ({
      id: 'tk-sw-p' + i,
      sourceTab: 'VÉ SUNWORLD ',
      prices: Array.from({ length: 8 }, (__, j) => ({ label: 'L' + j, agencyPrice: 500000 }))
    }));
    assert.equal(ctx.CTVFirestore.pushTickets(threeParks), false, `${tag}: pushTickets(<5 parks) must be blocked`);
    assert.match(ctx.CTVFirestore.lastError(), /ZERO_WIPE_TICKETS_TOO_FEW_PARKS/);

    // 5) pushTickets(5 parks, only 10 total rows) -> blocked
    const thinParks = Array.from({ length: 5 }, (_, i) => ({
      id: 'tk-sw-t' + i,
      sourceTab: 'VÉ SUNWORLD ',
      prices: [{ label: 'A', agencyPrice: 500000 }, { label: 'B', agencyPrice: 400000 }]
    }));
    assert.equal(ctx.CTVFirestore.pushTickets(thinParks), false, `${tag}: pushTickets(<20 total rows) must be blocked`);
    assert.match(ctx.CTVFirestore.lastError(), /ZERO_WIPE_TICKETS_TOO_FEW_ROWS/);

    // 6) pushTickets(5 SunWorld parks, requireVin=true) -> blocked
    const swOnly = Array.from({ length: 5 }, (_, i) => ({
      id: 'tk-sw-s' + i,
      sourceTab: 'VÉ SUNWORLD ',
      prices: Array.from({ length: 5 }, (__, j) => ({ label: 'L' + j, agencyPrice: 500000 }))
    }));
    assert.equal(ctx.CTVFirestore.pushTickets(swOnly, { requireVin: true }), false, `${tag}: missing Vin must be blocked`);
    assert.equal(ctx.CTVFirestore.lastError(), 'ZERO_WIPE_TICKETS_MISSING_VIN');

    // Zero Firestore patches should have happened across all 6 blocked calls
    assert.equal(calls.patches.length, 0, `${tag}: blocked Zero-Wipe calls must perform 0 Firestore writes`);

    // 7) syncTicketsFromSheet when VÉ VIN tab exists but is corrupted/empty -> blocked, 0 writes, 0 deletes
    const swSheet = makeMockSheet('VÉ SUNWORLD ', 1577846474, REAL_SUNWORLD_ROWS);
    const brokenVinSheet = makeMockSheet('VÉ VIN ', 590596868, [['BẢNG GIÁ VÉ VUI CHƠI VINWONDERS'], ['LOẠI VÉ', 'NGÀY ÁP DỤNG']]);
    const resBlocked = ctx.CTVSync.syncTicketsFromSheet({ getId: () => 'FILE_CHUAN_V6114', getSheets: () => [swSheet, brokenVinSheet] });
    assert.equal(resBlocked.ok, false, `${tag}: syncTicketsFromSheet with empty VÉ VIN must be blocked`);
    assert.equal(resBlocked.blocked, 'ZERO_WIPE_TICKETS_MISSING_VIN');
    assert.equal(calls.patches.length, 0);
    assert.equal(calls.deletes.length, 0);
  }
});

test('v6.11.4 [5/7] purgeStaleTicketMirrors_ & full syncTicketsFromSheet delete ONLY obsolete ticket_* mirrors and bump public stamp', () => {
  const v4Payload = buildSheetsV4GridPayload([
    { name: 'VÉ SUNWORLD ', gid: 1577846474, grid: REAL_SUNWORLD_ROWS },
    { name: 'VÉ VIN ', gid: 590596868, grid: REAL_VIN_ROWS, merges: REAL_VIN_MERGES }
  ]);

  for (const useMerged of [false, true]) {
    const tag = useMerged ? 'MergedCode.gs' : 'SyncEngine.gs';
    const stalePrevIndex = [
      { id: 'tk-vin-3e951bcb0e', title: 'VinWonders · LOẠI VÉ', mirrorDocId: 'ticket_tk-vin-3e951bcb0e' },
      { id: 'tk-vin-00306c2565', title: 'VinWonders · Combo Safari', mirrorDocId: 'ticket_tk-vin-00306c2565' },
      { id: 'tk-vin-c064a95140', title: 'VinWonders · Combo Buggy', mirrorDocId: 'ticket_tk-vin-c064a95140' }
    ];
    const fsDocs = {
      'portal_public/tickets_index': { fields: { json: { stringValue: JSON.stringify(stalePrevIndex) } } },
      'portal_public/directory': { fields: { json: { stringValue: '{"staff":[]}' } } },
      'portal_public/landtours_index': { fields: { json: { stringValue: '[{"id":"lt-1"}]' } } }
    };
    const { ctx, calls } = loadGasEnv({ useMerged, fsDocs, sheetsV4Payload: v4Payload });
    const swSheet = makeMockSheet('VÉ SUNWORLD ', 1577846474, REAL_SUNWORLD_ROWS);
    const vinSheet = makeMockSheet('VÉ VIN ', 590596868, REAL_VIN_ROWS, { merges: REAL_VIN_MERGES });
    const book = { getId: () => 'FILE_CHUAN_V6114', getSheets: () => [swSheet, vinSheet] };

    const res = ctx.CTVSync.syncTicketsFromSheet(book);
    assert.equal(res.ok, true, `${tag}: full 9-park syncTicketsFromSheet must succeed`);
    assert.equal(res.fsOk, true);
    assert.equal(res.count, 9);
    assert.equal(res.mirrorCount, 9);
    assert.equal(res.purgedMirrors, 3, `${tag}: must purge exactly 3 stale garbage mirrors`);

    // Verify ONLY the 3 stale ticket_* mirror paths were deleted, never active mirrors or other public docs
    assert.deepEqual(
      calls.deletes.slice().sort(),
      [
        'portal_public/ticket_tk-vin-00306c2565',
        'portal_public/ticket_tk-vin-3e951bcb0e',
        'portal_public/ticket_tk-vin-c064a95140'
      ]
    );
    assert.ok(fsDocs['portal_public/directory'], `${tag}: unrelated public doc must remain untouched`);
    assert.ok(fsDocs['portal_public/landtours_index'], `${tag}: unrelated landtours doc must remain untouched`);

    // Verify bumpPublicStampAndInvalidate('tickets') patched portal_public/stamp & called catalog-edge invalidate
    const stampPatch = calls.patches.find((p) => p.docPath === 'portal_public/stamp');
    assert.ok(stampPatch, `${tag}: must patch portal_public/stamp`);
    assert.equal(stampPatch.body.fields.scope.stringValue, 'tickets');
    assert.ok(calls.edgeInvalidates.length >= 1, `${tag}: must call notifyEdgeInvalidate`);
  }
});

test('v6.11.4 [6/7] 1-1 Parity between standalone FirestoreSync.gs/SyncEngine.gs and MergedCode.gs', () => {
  const fsStandalone = fs.readFileSync(path.join(GAS_DIR, 'FirestoreSync.gs'), 'utf8');
  const mergedSrc = fs.readFileSync(path.join(GAS_DIR, 'MergedCode.gs'), 'utf8');

  // bumpPublicStampAndInvalidate must exist & be wired identically in both FirestoreSync.gs and MergedCode.gs
  for (const [label, src] of [['FirestoreSync.gs', fsStandalone], ['MergedCode.gs', mergedSrc]]) {
    assert.match(src, /function bumpPublicStampAndInvalidate\(scope\)/, `${label}: missing bumpPublicStampAndInvalidate`);
    assert.match(src, /bumpPublicStampAndInvalidate\('directory'\)/, `${label}: missing directory stamp bump`);
    assert.match(src, /bumpPublicStampAndInvalidate\('landtours'\)/, `${label}: missing landtours stamp bump`);
    assert.match(src, /bumpPublicStampAndInvalidate\('inventory'\)/, `${label}: missing inventory stamp bump`);
    assert.match(src, /bumpPublicStampAndInvalidate\('tickets'\)/, `${label}: missing tickets stamp bump`);
    assert.match(src, /ZERO_WIPE_LANDTOURS_EMPTY/, `${label}: missing landtour Zero-Wipe guard`);
    assert.match(src, /ZERO_WIPE_TICKETS_MISSING_VIN/, `${label}: missing ticket Zero-Wipe guard`);
  }

  // Deep output parity on identical 9-park ticket + 7-tour landtour inputs (clone out of VM realm)
  const stripTs = (arr) => JSON.parse(JSON.stringify(arr)).map(({ updatedAt: _u, ...rest }) => rest);
  const envA = loadGasEnv({ useMerged: false });
  const envB = loadGasEnv({ useMerged: true });
  const mkBook = () => ({
    getId: () => 'FILE_CHUAN_PARITY',
    getSheets: () => [
      makeMockSheet('VÉ SUNWORLD ', 1577846474, REAL_SUNWORLD_ROWS),
      makeMockSheet('VÉ VIN ', 590596868, REAL_VIN_ROWS, { merges: REAL_VIN_MERGES }),
      makeMockSheet('LANDTOUR ĐÀ NẴNG – CHUẨN MỚI', 878309545, REAL_LANDTOUR_ROWS)
    ],
    getSheetByName: () => null
  });

  assert.deepEqual(
    stripTs(envA.ctx.CTVSync.parseTicketsFromSheet(mkBook())),
    stripTs(envB.ctx.CTVSync.parseTicketsFromSheet(mkBook())),
    'parseTicketsFromSheet output must be 100% identical between SyncEngine.gs and MergedCode.gs'
  );
  assert.deepEqual(
    stripTs(envA.ctx.CTVSync.parseLandtoursFromSheet(mkBook())),
    stripTs(envB.ctx.CTVSync.parseLandtoursFromSheet(mkBook())),
    'parseLandtoursFromSheet output must be 100% identical between SyncEngine.gs and MergedCode.gs'
  );
});

test('v6.11.4 [7/7] Static hygiene: Zero Unicode Emoji in new test & GAS files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const testSrc = fs.readFileSync(path.join(ROOT, 'tests', 'v6114_t27_gas_sync.test.cjs'), 'utf8');
  assert.equal(emojiRx.test(testSrc), false, 'Forbidden Unicode Emoji in tests/v6114_t27_gas_sync.test.cjs');
  const fsSrc = fs.readFileSync(path.join(GAS_DIR, 'FirestoreSync.gs'), 'utf8');
  assert.equal(emojiRx.test(fsSrc), false, 'Forbidden Unicode Emoji in FirestoreSync.gs');
});
