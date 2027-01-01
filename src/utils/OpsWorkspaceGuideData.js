/**
 * Times Travel CTV — Du lieu Huong dan Khu lam viec (22 muc, 7 vai tro)
 * Bam sat tai lieu Huong dan Khu lam viec ngay 01/01/2027 (Mrs. Linh).
 * - Thuan JavaScript ESM, 0 phu thuoc ngoai, 0 CDN, 0 Emoji Unicode.
 * - Chi dung ngon ngu nghiep vu tieng Viet de hieu cho nhan vien.
 */

export const GUIDE_ROLE_KEYS = Object.freeze([
  'sales',
  'operator',
  'manager',
  'founder',
  'accountant_general',
  'accountant_tax',
  'accountant_payment'
]);

export const GUIDE_ROLE_LABELS = Object.freeze({
  sales: 'Sales',
  operator: 'OP / Điều hành',
  manager: 'Quản lý',
  founder: 'Founder',
  accountant_general: 'Kế toán Tổng hợp',
  accountant_tax: 'Kế toán Thuế',
  accountant_payment: 'Kế toán Thanh toán'
});

function isCheckboxRbac(rbacSource) {
  return String(rbacSource || '').trim().toLowerCase().includes('checkbox');
}

function isAdosSales(actor) {
  return String(actor?.email || '').trim().toLowerCase() === 'ados@timestravel.vn';
}

/**
 * Xac dinh vai tro chi tiet (7 vai tro) de ca nhan hoa noi dung huong dan.
 * @param {object} actor
 * @returns {'accountant_tax'|'accountant_payment'|'accountant_general'|'sales'|'operator'|'manager'|'founder'}
 */
export function resolveDetailedGuideRoleKey(actor = {}) {
  if (!actor || typeof actor !== 'object') return 'founder';

  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant' || persona === 'accountant_general') return 'accountant_general';
  if (persona === 'sales') return 'sales';
  if (persona === 'operator' || persona === 'op' || persona === 'ops_operator' || persona === 'dieu_hanh') return 'operator';
  if (persona === 'manager' || persona === 'ops_manager' || persona === 'agm') return 'manager';
  if (persona === 'founder' || persona === 'super_admin') return 'founder';

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const staffId = String(actor.staffId || actor.staffCode || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  // Founder / Super Admin / IT viewer fallback
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
  ) {
    return 'founder';
  }

  // Checkbox RBAC (76 cot): chi phan nhom theo co quyen that
  if (isCheckboxRbac(actor.rbacSource)) {
    const isGen = Boolean(
      actor.canCreateReceiptVoucher === true
      || actor.canCreatePaymentVoucher === true
      || actor.canCollectReconcile === true
      || actor.canManageSupplierFundDeposit === true
    );
    if (isGen) return 'accountant_general';
    if (actor.canManageVatInvoice === true && actor.canCreateEditOrder !== true) return 'accountant_tax';
    if (actor.canManagePaymentUnc === true && !isAdosSales(actor)) return 'accountant_payment';
  }

  // 1) Ke toan Thue
  if (
    actor.isTaxAccountant === true
    || sub === 'accountant_tax'
    || role === 'accountant_tax'
    || role === 'tax_accountant'
    || staffId === 'NV006'
  ) {
    return 'accountant_tax';
  }

  // 2) Ke toan Thanh toan
  if (
    !isAdosSales(actor)
    && (
      actor.isPaymentAccountant === true
      || actor.canManagePaymentUnc === true
      || sub === 'accountant_payment'
      || role === 'accountant_payment'
      || role === 'ops_payment_only'
      || role === 'payment_accountant'
      || perms.ops_payment_only === true
      || perms.col_BL === true
      || perms.payment_only === true
      || staffId === 'NV007'
    )
  ) {
    return 'accountant_payment';
  }

  // 3) Ke toan Tong hop
  if (
    !isAdosSales(actor)
    && (
      actor.isGeneralAccountant === true
      || actor.isStrictAccountant === true
      || actor.isAccountant === true
      || sub === 'accountant_general'
      || role === 'accountant'
      || role === 'ops_accountant'
      || role === 'accountant_general'
      || perms.ops_finance === true
      || staffId === 'NV005'
    )
  ) {
    return 'accountant_general';
  }

  // 6) Quan ly (uu tien truoc sales/operator de giu dung quyen giam sat)
  const isManagerRole = (
    actor.isManager === true
    || role === 'manager'
    || role === 'ops_manager'
    || role === 'agm'
    || role === 'team_lead'
    || role === 'branch_manager'
    || role === 'director'
  );
  if (isManagerRole) return 'manager';

  // 5) OP / Dieu hanh
  if (
    actor.isOperator === true
    || role === 'operator'
    || role === 'ops_operator'
    || role === 'dieu_hanh'
    || role === 'op'
  ) {
    return 'operator';
  }

  // 4) Sales
  if (actor.isSales === true || role === 'sales' || isAdosSales(actor)) {
    return 'sales';
  }

  // 7) Founder / admin_it / it fallback
  return 'founder';
}

export const KLV_GUIDE_ITEMS_22 = Object.freeze({
  '01': Object.freeze({
    num: '01',
    title: 'Hướng dẫn tổng quan – khi vào Khu làm việc',
    purpose: 'Biết vào đâu và dùng chức năng nào trong một ca làm việc hằng ngày.',
    controls: Object.freeze([
      'Dashboard: xem công việc hôm nay, đơn đang theo dõi và kết quả theo đúng phạm vi quyền.',
      'Nhà cung cấp: tìm khách sạn, kiểm mẫu giá, email đặt phòng và quỹ/voucher theo quyền.',
      'Về Cổng CTV: tra giá, lập báo giá cho khách; không tạo booking ở bước tra giá.',
      'Đơn hàng: tìm theo mã đơn, CODE, tên khách hoặc CTV; mở chi tiết, kiểm trạng thái, sửa hoặc gửi email.',
      'Tạo nhanh: nhập một booking hoặc dịch vụ đơn giản; nút + Tạo đơn trong Đơn hàng dùng khi có nhiều hạng, nhiều dịch vụ.',
      'Yêu cầu CTV: kiểm các yêu cầu mới, phản hồi, chốt và gắn đúng đơn.',
      'Chuông: mở trực tiếp công việc được giao; email và thông báo điện thoại là kênh bổ sung.',
      'Tài chính: theo dõi phải thu, phiếu xác minh, KPI và hoa hồng theo đúng quyền được cấp.'
    ]),
    actions: Object.freeze([
      'Vào menu Quản lý để mở Kết nối Gmail & Hướng dẫn, bật thông báo điện thoại hoặc xem hồ sơ khách hàng/nhân sự theo vai.',
      'Dùng nút ? hoặc Hướng dẫn tại từng màn để xem giải thích đúng màn hình đang mở.',
      'Thứ tự làm một booking: tra giá -> khách chốt -> tìm mã hiện có hoặc tạo đơn -> gửi NCC -> cập nhật CODE -> gửi khách -> theo dõi thu tiền.'
    ]),
    notes: Object.freeze([
      'Một booking dùng một mã nội bộ; mỗi dịch vụ trong đơn có một CODE riêng do NCC xác nhận.',
      'Từ 01/01/2027 thao tác trực tiếp trên Web, không tạo trùng trên Tourkit.',
      'Chỉ dùng chức năng theo quyền được cấp; nếu không thấy nút, liên hệ quản lý hoặc đầu mối văn phòng.'
    ])
  }),
  '02': Object.freeze({
    num: '02',
    title: 'Dashboard – giải thích từng ô',
    purpose: 'Biết việc nào cần xử lý hôm nay và hiểu đúng từng số liệu trên bảng điều khiển.',
    controls: Object.freeze([
      'Ngày đặt dùng để theo dõi đơn phát sinh và KPI; Ngày khởi hành dùng để xem dịch vụ theo thời điểm sử dụng.',
      'Kỳ thống kê: Tháng này, Tháng trước, Năm nay, Chọn kỳ; chỉ so sánh đúng cùng kỳ trong phạm vi được cấp.',
      'Tổng phải thu: toàn bộ tiền khách cần thanh toán trên các đơn còn hiệu lực trong phạm vi.',
      'Đã thu: phần tiền đã được đối soát hoặc có phiếu thu xác minh.',
      'Còn phải thu: tiền khách còn nợ; bấm vào để xem danh sách cần thu, kiểm mã, số tiền và hạn trước khi nhắc khách.',
      'Lợi nhuận dự kiến: đơn có giá NET hợp lệ, không hủy, tính theo kỳ đặt. Lợi nhuận thực tế: phần đủ điều kiện ghi nhận theo quy tắc đã chốt.',
      'Chờ NET nghĩa là chưa có giá vốn NCC, không phải lãi bằng giá bán.',
      'Lịch dịch vụ: Tháng trước / Hôm nay / Tháng sau; chạm ngày để xem đơn sử dụng dịch vụ ngày đó, kiểm CI/CO, khách và CODE.'
    ]),
    actions: Object.freeze([
      'Mở Yêu cầu CTV và ưu tiên mục Yêu cầu CTV quá hạn; nếu không thuộc mình phụ trách thì báo quản lý.',
      'Mở Đơn thiếu NET để bổ sung giá NCC cho đơn thuộc phạm vi.',
      'Bấm Làm mới để tải lại số liệu của kỳ và kiểm thời điểm cập nhật.',
      'Bấm Hướng dẫn để đọc hướng dẫn riêng theo màn hình và vai trò đang dùng.'
    ]),
    notes: Object.freeze([
      'Phiếu thu chờ đối soát chỉ để kiểm tra chứng từ liên quan đúng đơn và chuyển Kế toán, không thay cho thực thu.',
      'Xu hướng và danh sách khách hàng chỉ hiển thị theo phạm vi quyền được cấp.',
      'Ưu tiên rà soát các đơn sắp đến ngày sử dụng nhưng chưa có xác nhận CODE từ NCC.'
    ])
  }),
  '03': Object.freeze({
    num: '03',
    title: 'Kết nối Gmail công ty',
    purpose: 'Gửi email từ Web bằng đúng hộp thư công ty của chính mình.',
    controls: Object.freeze([
      'Đường vào: Quản lý -> Kết nối Gmail & Hướng dẫn.',
      'Nút Kết nối Gmail công ty ngay (1 chạm): chọn đúng địa chỉ @timestravel.vn của mình rồi bấm Cho phép (Allow).',
      'Khi hộp thư đã kết nối, địa chỉ người gửi hiện màu xanh đúng tài khoản của bạn.',
      'Nếu cửa sổ đăng nhập bị chặn, bấm Mở trang đăng nhập Google trong tab mới để thực hiện lại.'
    ]),
    actions: Object.freeze([
      'Chọn đúng tài khoản Gmail công ty của bản thân, không dùng hộp thư đồng nghiệp.',
      'Trước khi gửi thư, kiểm tra kỹ ô To (người nhận chính), ô CC (bản sao), chữ ký và tệp đính kèm.',
      'Nếu gặp lỗi gửi thư, kiểm tra mục Đã gửi trong Gmail và lịch sử đơn trước khi thử gửi lại.'
    ]),
    notes: Object.freeze([
      'Nếu lỗi kết nối hoặc thiếu quyền hộp thư, báo đầu mối văn phòng; không bỏ qua cảnh báo đỏ.',
      'Không tự nhập lại hoặc gửi lặp khi chưa kiểm tra thư Đã gửi.'
    ])
  }),
  '04': Object.freeze({
    num: '04',
    title: 'Chuông và thông báo điện thoại',
    purpose: 'Không bỏ lỡ yêu cầu CTV, phản hồi NCC và xác nhận thu tiền.',
    controls: Object.freeze([
      'Chuông góc trên: mở danh sách thông báo và chọn đúng yêu cầu hoặc đơn để xử lý.',
      'CTV yêu cầu đơn, chốt đơn hoặc phản hồi sẽ phát sinh email, chuông và thông báo đẩy cho người phụ trách theo quy tắc.',
      'Khi NCC trả lời Gmail, mở đọc thư gốc và cập nhật CODE trên Web.',
      'Tiền chỉ được báo đã nhận sau khi đã xác minh đối soát.'
    ]),
    actions: Object.freeze([
      'Vào Quản lý -> Thông báo điện thoại -> Bật thông báo điện thoại -> Cho phép -> Gửi thử thông báo lên máy này.',
      'Trên iPhone (iOS từ 16.4): mở Safari -> Chia sẻ -> Thêm vào màn hình chính -> mở ứng dụng từ màn hình chính.',
      'Trên Android: mở Chrome hoặc Edge -> Cài đặt ứng dụng / Thêm vào màn hình chính -> mở ứng dụng vừa cài.'
    ]),
    notes: Object.freeze([
      'Không bật thông báo qua trình duyệt nhúng bên trong Zalo hoặc Messenger.',
      'Kiểm tra quyền thông báo của máy, chế độ tiết kiệm pin và đảm bảo đăng nhập đúng tài khoản.',
      'Không thấy chuông không đồng nghĩa không có yêu cầu; luôn kiểm thêm mục Yêu cầu CTV và Gmail.'
    ])
  }),
  '05': Object.freeze({
    num: '05',
    title: 'Cổng CTV – tra giá, báo giá & mã báo giá',
    purpose: 'Tra đúng giá bán, cộng lợi nhuận hợp lý và chuyển báo giá thành đơn khi khách chốt.',
    controls: Object.freeze([
      'Khách sạn / Danh mục KS / Quỹ phòng: tìm đúng cơ sở, khu vực, kiểm giá, ưu đãi, tồn quỹ và thời hạn.',
      'Tra kỳ nghỉ: chọn ngày ở, hạng phòng, số phòng, số người lớn và tuổi trẻ em để tính phụ thu.',
      'Cộng lãi: thêm đúng mức lợi nhuận theo báo giá và xem tổng tiền sau cộng.',
      'Tạo báo giá / Sao chép hoặc gửi link: kiểm nội dung và giá trước khi gửi khách.',
      'Báo giá đã lưu: mở lại đúng mã để kiểm lịch sử và cập nhật khi cần.'
    ]),
    actions: Object.freeze([
      'Khi khách chốt báo giá, nhập Mã đơn/Mã báo giá vào Tạo nhanh hoặc Tạo đơn chi tiết rồi bấm Tìm mã.',
      'Kiểm tra kỹ toàn bộ dữ liệu đã nạp trước khi lưu đơn.',
      'Nếu phát hiện nguồn giá sai, báo Phòng Sản phẩm kèm tên khách sạn, ngày ở, hạng phòng và ảnh chụp.'
    ]),
    notes: Object.freeze([
      'Tuyệt đối không gửi giá NET hoặc thông tin nội bộ ra ngoài khi báo giá.',
      'Mã báo giá không phải mã đơn nội bộ hay CODE NCC và không có tác dụng tự giữ phòng.'
    ])
  }),
  '06': Object.freeze({
    num: '06',
    title: 'Yêu cầu CTV – từng tab, cột và thao tác',
    purpose: 'Theo dõi yêu cầu từ CTV từ lúc tiếp nhận đến khi hoàn tất và gắn đúng đơn.',
    controls: Object.freeze([
      'Tab Cần xử lý: yêu cầu chưa hoàn tất; Đang xử lý: đang làm; Đã xong: đã kết thúc; Tất cả: tra lịch sử theo quyền.',
      'Con số trên tab là số lượng yêu cầu khớp bộ lọc hiện tại.',
      'Ô Tìm mã, CTV, khách sạn và Bộ lọc: dùng để lọc nhanh trong phạm vi được cấp.',
      'Các cột chính: Yêu cầu (mã hồ sơ), Nội dung, CTV gửi lúc, Phụ trách, Trạng thái và Thao tác.',
      'Sửa kịch bản: chỉ chỉnh mẫu phản hồi nếu được phép; không đổi mẫu của người khác hay sửa nội dung đã gửi.',
      'Nút Quay lại đưa bạn trở về danh sách đơn.'
    ]),
    actions: Object.freeze([
      'Mở yêu cầu -> kiểm tra phòng trống và giá -> phản hồi đúng CTV.',
      'Khi khách chốt, tạo hoặc gắn đúng đơn đã có; với trạng thái Chờ gắn đơn, tìm mã đơn đúng để liên kết.',
      'Nếu màn hình hiện chưa có yêu cầu khớp lọc, kiểm lại tab đang mở, từ khóa và kỳ thời gian.'
    ]),
    notes: Object.freeze([
      'Không tạo đơn trùng khi yêu cầu đã có mã đơn liên kết.',
      'Không tiết lộ giá NET hoặc thông tin của CTV khác ra ngoài.'
    ])
  }),
  '07': Object.freeze({
    num: '07',
    title: 'Tạo nhanh – giải thích tất cả nhóm ô',
    purpose: 'Nhập nhanh booking đơn giản, kiểm giá chính xác và lưu đúng một mã đơn.',
    controls: Object.freeze([
      'Ngày đặt được tự động khóa, không chỉnh sửa. Chọn đúng loại Booking / Dịch vụ lẻ / Tour để sinh đúng mã.',
      'Mã đơn/Mã báo giá -> Tìm mã: nạp hồ sơ có sẵn. Ô Đã có mã, điền sau chỉ dùng khi thực sự cần bổ sung mã sau.',
      'Khách hàng: chọn Loại khách (Khách lẻ, CTV/Đại lý), tìm hồ sơ có sẵn, điền Tên khách (*), Điện thoại và Nguồn khách (*) theo thực tế; dùng + Tạo khách mới nếu chưa có.',
      'Người lớn / Trẻ em / Em bé: chỉnh bằng nút -/+ hoặc nhập số; khi hiện ô tuổi trẻ em cần khai đúng tuổi tại kỳ nghỉ.',
      'Khách sạn / Dịch vụ: chọn đúng Loại dịch vụ, Nhà cung cấp, CODE (chưa có để chờ), ngày Nhận phòng -> Trả phòng, Hạng phòng, Số phòng x Số đêm, Loại giường, Giường phụ.',
      'Giá bán/đêm là giá khách trả; NET/đêm là giá vốn NCC theo quyền; thiếu NET để Chờ NET, không nhập số 0 giả.',
      'Nút + Hạng phòng thêm hạng khác cùng dịch vụ; + Phụ thu thêm phụ thu có căn cứ; + Thêm dịch vụ thêm NCC/dịch vụ khác cùng booking; menu ... để sửa/xóa dòng theo quyền.',
      'Email NCC: chọn Gấp khi cần ưu tiên; kiểm To và CC; tách rõ Ghi chú cho nhà cung cấp và Ghi chú nội bộ.'
    ]),
    actions: Object.freeze([
      'Đối chiếu Tổng dịch vụ + Phụ thu +/- Giảm giá/điều chỉnh = Tổng phải thu theo giá lưu.',
      'Bấm Tạo QR sau khi kiểm đúng số còn phải thu và nội dung chuyển khoản.',
      'Chọn Hủy để thoát phần nhập chưa lưu; Lưu đơn để ghi đơn một lần; Tạo đơn & xem email để lưu và mở bước kiểm tra email trước khi gửi.'
    ]),
    notes: Object.freeze([
      'Sau khi lưu, luôn dùng đúng mã đơn mới vừa sinh; không bấm lưu lần hai gây trùng đơn.',
      'Chưa đủ giá hoặc Chờ NET nghĩa là số liệu lãi và phải chi chưa hoàn tất.',
      'Không cộng phụ thu hai lần; không xóa dịch vụ đã thực hiện nếu chưa xử lý với NCC và Kế toán.'
    ])
  }),
  '08': Object.freeze({
    num: '08',
    title: 'Tạo đơn chi tiết – thêm nhiều dịch vụ',
    purpose: 'Nhập booking có nhiều phòng, nhiều dịch vụ hoặc nhiều khoản điều chỉnh trong một mã đơn duy nhất.',
    controls: Object.freeze([
      'Đường vào: Đơn hàng -> + Tạo đơn.',
      'Các ô loại đơn, mã báo giá, khách hàng, nguồn khách và số khách tương tự màn Tạo nhanh; Ngày đặt tự động.',
      'Tên đơn hàng: giữ tên gợi ý hoặc tự nhập ngắn gọn để dễ nhận biết.',
      'Dịch vụ trong đơn: chọn NCC, hạng phòng, ngày sử dụng, số phòng, số đêm, loại giường, giá bán, NET và phụ thu; mỗi dịch vụ giữ CODE riêng.',
      'Khi chọn Voucher/quỹ hoặc Tour/Vé vui chơi, kiểm kỹ loại sản phẩm, số lượng, nhóm Việt Nam/Quốc tế và Chi tiết giỏ hàng nếu có.',
      'Nút + Thêm dịch vụ: bổ sung xe đưa đón, vé, tour hoặc khách sạn khác trong cùng booking.'
    ]),
    actions: Object.freeze([
      'Kiểm từng dòng dịch vụ, phụ thu, giảm giá và Tổng phải thu trước khi lưu.',
      'Bấm Lưu đơn một lần rồi tìm lại mã đơn trong danh sách Đơn hàng để xác nhận.',
      'Bấm Hủy nếu muốn thoát phần nhập chưa lưu.'
    ]),
    notes: Object.freeze([
      'Không tách thành nhiều mã đơn cho cùng một booking; nếu khách yêu cầu bổ sung vào đơn cũ, mở chi tiết đơn đó để sửa.',
      'Không dùng lẫn CODE giữa các dịch vụ trong cùng đơn.'
    ])
  }),
  '09': Object.freeze({
    num: '09',
    title: 'Khách hàng – CRM',
    purpose: 'Tìm kiếm, tạo mới và cập nhật đúng hồ sơ khách hàng hoặc CTV.',
    controls: Object.freeze([
      'Ô tìm kiếm: nhập tên hoặc số điện thoại để phát hiện hồ sơ đã tồn tại.',
      'Nút + Tạo khách mới: tạo hồ sơ chi tiết khi chưa có trong hệ thống.',
      'Loại khách: phân biệt rõ Khách lẻ và CTV/Đại lý.',
      'Nguồn khách (bắt buộc): chọn đúng Công ty / Cá nhân / Online / TikTok / Fanpage / Zalo OA theo thực tế.',
      'Ngày sinh: ghi nhận khi có để phục vụ quyền lợi theo quy định; không tự điền ngày giả.',
      'Bộ lọc theo loại, nguồn, trạng thái kích hoạt và lựa chọn hiển thị 10/50 dòng theo quyền.'
    ]),
    actions: Object.freeze([
      'Luôn tìm trước theo tên/SĐT để tránh tạo trùng hồ sơ.',
      'Mở hồ sơ khách để xem lịch sử đơn, khoản còn thu, kết quả và điểm trong phạm vi được phép.',
      'Cập nhật thông tin chính xác khi khách thay đổi số điện thoại hoặc phân loại.'
    ]),
    notes: Object.freeze([
      'Kiểm tra trùng số điện thoại và mã hồ sơ trước khi lưu mới.',
      'Không dùng tài khoản khác để xem khách hàng không thuộc phạm vi quyền của mình.'
    ])
  }),
  '10': Object.freeze({
    num: '10',
    title: 'Danh sách đơn hàng – từng tab và bộ lọc',
    purpose: 'Tìm nhanh đúng đơn hàng, lọc theo điều kiện nghiệp vụ và xuất dữ liệu đúng phạm vi quyền.',
    controls: Object.freeze([
      'Các tab loại: Tất cả / Booking / Dịch vụ lẻ / Tour; tab Yêu cầu CTV mở danh sách yêu cầu; Chờ gắn đơn lọc các yêu cầu chưa liên kết mã đơn.',
      'Con số hiển thị phản ánh kết quả theo bộ lọc hiện tại, không phải tổng doanh số.',
      'Tháng tạo đơn (GMT+7), ô tìm mã đơn/CODE/tên khách/CTV, Nguồn khách và Hiển thị 10/50/100 dòng hoặc Toàn bộ.',
      'Bộ lọc chi tiết: Ngày đặt / Ngày check-in / Ngày check-out, Trạng thái đơn, VAT, Thu khách và Hình thức thu.',
      'Các lọc Nhân viên phụ trách, Chi NCC, Nguồn tiền, Duyệt hoa hồng và Chi nhánh chỉ hiển thị trong phạm vi quyền.',
      'Nút Áp dụng, Xóa lọc, Tải lại danh sách đơn, Xuất dữ liệu và + Tạo đơn.'
    ]),
    actions: Object.freeze([
      'Bấm vào mã đơn để mở chi tiết; kiểm CODE theo từng dịch vụ, ngày đặt/CI/CO, NCC, khách, trạng thái và số phải thu/đã thu/còn thu.',
      'Dùng menu ... trên từng dòng để mở nhanh thao tác theo quyền như gửi CODE khách, phản hồi NCC hoặc bình luận.',
      'Khi không tìm thấy đơn, bấm Xóa lọc rồi kiểm lại tháng tạo đơn và từ khóa.'
    ]),
    notes: Object.freeze([
      'Khi xuất dữ liệu, kiểm kỹ loại xuất, kỳ và phạm vi quyền để không xuất nhầm thông tin.',
      'Đơn đã hủy không được đưa vào yêu cầu xuất hóa đơn VAT mới.'
    ])
  }),
  '11': Object.freeze({
    num: '11',
    title: 'Chi tiết đơn – sửa, hủy, bình luận, khóa/mở',
    purpose: 'Xem đầy đủ, chỉnh sửa, trao đổi nội bộ và xử lý hủy đúng hồ sơ đơn đã lưu.',
    controls: Object.freeze([
      'Mã đơn là định danh duy nhất; đối chiếu thông tin khách, dịch vụ, ngày ở, giá và CODE với xác nhận gốc.',
      'Nút Chỉnh sửa: cập nhật đúng dòng dịch vụ, kiểm lại số tiền và điều kiện rồi bấm Lưu thay đổi.',
      'Mục Bình luận: trao đổi nội bộ theo từng đơn và lưu lịch sử.',
      'Ghi chú nội bộ chỉ hiển thị trong công ty, không gửi cho khách hay NCC.',
      'Trạng thái Khóa/Mở và Duyệt hoa hồng hiển thị theo quyền người dùng.'
    ]),
    actions: Object.freeze([
      'Chỉ bấm Lưu thay đổi khi thực sự có chỉnh sửa dữ liệu.',
      'Khi hủy hoặc hủy một phần: chọn đúng phạm vi dịch vụ, ghi rõ lý do và xác minh với NCC/khách.',
      'Sau khi sửa đơn, kiểm lại giá bán, giá NET, CODE và lịch sử cập nhật.'
    ]),
    notes: Object.freeze([
      'Hủy đơn không xóa lịch sử và không đồng nghĩa đã hoàn tiền cho khách.',
      'Không tự hoàn tiền hoặc gỡ khóa đơn khi không có quyền được cấp.'
    ])
  }),
  '12': Object.freeze({
    num: '12',
    title: 'Email nhà cung cấp – gửi và lấy CODE',
    purpose: 'Gửi yêu cầu đặt dịch vụ đến đúng đầu mối NCC và cập nhật CODE từ thư xác nhận.',
    controls: Object.freeze([
      'Gửi email NCC: chọn đúng dịch vụ cần gửi.',
      'To: email đặt phòng chính thức của khách sạn; CC: đầu mối nhận bản sao (chọn cả khi đúng 3 CC đã cấu hình); ô Gấp chỉ tick khi thực sự cần.',
      'Kiểm tên khách, CI/CO, hạng phòng, số lượng phòng/khách, yêu cầu đặc biệt, nội dung Chỉnh sửa và tệp đính kèm trước khi xem trước.',
      'Phản hồi NCC: chọn Còn phòng / Hết phòng / Có thay đổi hoặc nội dung tự do theo đúng tình huống.'
    ]),
    actions: Object.freeze([
      'Rà lại người nhận, mã đơn và nội dung lần cuối trước khi bấm Gửi.',
      'Nếu gặp lỗi khi gửi, kiểm tra mục Đã gửi trong Gmail và lịch sử đơn trước khi gửi lại.',
      'Khi NCC phản hồi, mở đúng chuỗi thư để đọc xác nhận và kiểm CODE gợi ý theo từng dịch vụ; sửa lại nếu gợi ý đọc sai hoặc giữ Chờ CODE nếu chưa xác nhận.'
    ]),
    notes: Object.freeze([
      'Luôn Reply All trên đúng chuỗi thư cũ; không tạo chuỗi giả nếu chưa có thư gốc.',
      'Không lấy mã báo giá, mã booking nội bộ hay mã voucher thay cho CODE xác nhận của NCC.',
      'Sửa kịch bản mẫu chỉ dành cho người được cấp quyền.'
    ])
  }),
  '13': Object.freeze({
    num: '13',
    title: 'Gửi email khách/CTV – gửi CODE và thanh toán',
    purpose: 'Gửi khách hàng hoặc CTV thông tin xác nhận đặt dịch vụ chính xác, có thể kèm yêu cầu thanh toán.',
    controls: Object.freeze([
      'Chọn đúng chế độ: Gửi CODE hoặc Gửi CODE + thanh toán; nếu đang Chờ CODE phải ghi rõ trạng thái chờ.',
      'Kiểm tên khách đại diện, khách sạn/địa chỉ/liên hệ, CI/CO, số phòng/khách, hạng phòng, gói dịch vụ và CODE.',
      'Chỉnh sửa nội dung theo thực tế; với yêu cầu đặc biệt ghi: Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.',
      'Kiểm To/CC, chữ ký cá nhân, tệp đính kèm và phần thanh toán (số còn thu, tài khoản, nội dung CK, QR nếu có).'
    ]),
    actions: Object.freeze([
      'Nếu dùng nút Sao chép ảnh / Tải PNG, kiểm lại đúng bản đã chỉnh trước khi gửi Zalo.',
      'Gửi email một lần và kiểm lại trong lịch sử đã gửi.'
    ]),
    notes: Object.freeze([
      'Tuyệt đối không đưa giá NET, hoa hồng, ghi chú nội bộ hoặc số điện thoại khách không cần thiết vào email.',
      'Chưa có xác nhận NCC thì không ghi thành CODE thật; không gửi mã QR chưa tạo thành công.'
    ])
  }),
  '14': Object.freeze({
    num: '14',
    title: 'Tạo QR, nhận tiền và phiếu thu',
    purpose: 'Tạo mã QR đúng số tiền cần thu và phân biệt rõ tiền chờ xác minh với tiền đã thực thu.',
    controls: Object.freeze([
      'Tạo QR: mặc định lấy số tiền còn phải thu của đơn; luôn kiểm tài khoản nhận, mã tham chiếu và số tiền.',
      'Khi khách đặt cọc một phần: sửa số tiền rồi bấm Xác nhận số mới; không gửi lại ảnh QR cũ nếu đã đổi số.',
      'Sao chép QR gửi đúng ảnh cho khách; Sao chép nội dung chuyển khoản gửi đúng nội dung, số tài khoản và mã đơn.',
      'Phiếu thu chờ: chứng từ/UNC hoặc giao dịch chưa xác minh, chưa phân bổ — không phải tiền đã thực thu.',
      'Phiếu thu: khoản tiền đã được xác minh đối soát và gắn đúng đơn.'
    ]),
    actions: Object.freeze([
      'Đối chiếu Số đã thu và Còn phải thu trên đơn sau khi phiếu thu được xác nhận.',
      'Nếu số tiền lệch hoặc khách chuyển dư/thiếu, báo Kế toán kiểm tra bút toán và chứng từ.'
    ]),
    notes: Object.freeze([
      'Một đơn có thể thu nhiều lần nhưng không được cộng trùng.',
      'Điểm QR chỉ được thưởng khi có chứng từ giao dịch quét QR đủ điều kiện ngân hàng (tối đa một điểm QR/đơn gốc); chuyển khoản thường không tự cộng điểm.',
      'Chỉ tạo QR cho đơn thực sự cần thanh toán và luôn kiểm kỹ thông tin trước khi gửi.'
    ])
  }),
  '15': Object.freeze({
    num: '15',
    title: 'VAT – yêu cầu và xử lý hóa đơn',
    purpose: 'Phối hợp đúng quy trình yêu cầu, tiếp nhận và phát hành hóa đơn VAT theo từng đơn hợp lệ.',
    controls: Object.freeze([
      'Mục VAT / Yêu cầu VAT tại đúng đơn: chọn Cá nhân hoặc Doanh nghiệp; điền tên đơn vị, MST, địa chỉ, email nhận, số tiền và nội dung hóa đơn.',
      'Đối chiếu CODE dịch vụ, ngày check-out và trạng thái đơn còn hiệu lực.',
      'Các trạng thái theo dõi thực tế: Chờ tiếp nhận / Thiếu hoặc sai / Đã xuất.'
    ]),
    actions: Object.freeze([
      'Kiểm kỹ thông tin người chuyển khoản công ty có cần VAT hay không trước khi gửi yêu cầu.',
      'Khi hồ sơ bị trả lại ở trạng thái Thiếu hoặc sai, bổ sung đúng vào yêu cầu cũ thay vì lập trùng.'
    ]),
    notes: Object.freeze([
      'Đơn đã hủy không lập yêu cầu xuất hóa đơn VAT mới.',
      'Mọi thao tác phát hành, điều chỉnh hạn nội bộ hoặc khóa hóa đơn chỉ thuộc quyền Kế toán Thuế.'
    ])
  }),
  '16': Object.freeze({
    num: '16',
    title: 'Nhà cung cấp – từng tab, ô và chức năng',
    purpose: 'Tra cứu đúng nhà cung cấp, bảng giá, email đặt phòng, chỉ tiêu đêm và quỹ/voucher.',
    controls: Object.freeze([
      'Thẻ số liệu: Tổng cơ sở, Đã có mã, Thiếu email đặt phòng riêng.',
      'Tìm kiếm nhà cung cấp, Bộ lọc theo nhóm được cấp và Hiển thị 10/50/Tất cả.',
      'Danh mục NCC: Mã NCC, tên cơ sở, khu vực, loại dịch vụ, tình trạng bảng giá (Có bảng giá / Giá đã hết hạn / Chưa xác định nguồn giá).',
      'Email nhận booking + CC và trạng thái tin cậy (Đã xác minh / Cần rà email / Chốt theo Sales / Chưa có email).',
      'Commit / Top ACC và Theo dõi số đêm: chỉ tiêu và sản lượng theo đúng cơ sở, kỳ.',
      'Quỹ & Voucher: kiểm tồn quỹ, thời hạn, hạng phòng, ngày khả dụng và điều kiện áp dụng.',
      'Cấn trừ NCC: theo dõi khoản đã được Kế toán xác nhận; Chưa làm giá: NCC cần báo Phòng Sản phẩm bổ sung.'
    ]),
    actions: Object.freeze([
      'Bấm vào tên NCC để xem hồ sơ chi tiết theo quyền.',
      'Luôn đối chiếu tình trạng bảng giá trước khi báo giá cho khách.',
      'Khi NCC thông báo đổi email chính thức, gửi chứng cứ để đầu mối được cấp quyền cập nhật.'
    ]),
    notes: Object.freeze([
      'Không nhầm sản lượng đã ghi nhận với quỹ còn bán; Top Account không mặc định có chỉ tiêu cam kết.',
      'Không hứa còn phòng chỉ vì thấy có quota; không lấy CC ngẫu nhiên làm email To.',
      'Các nút + Tạo NCC, Không cần bảng giá, Đồng bộ & kiểm tra và menu ... chỉ dành cho quyền quản trị/Sản phẩm được cấp.'
    ])
  }),
  '17': Object.freeze({
    num: '17',
    title: 'Tài chính – Tổng quan và từng phân hệ theo quyền',
    purpose: 'Nắm đúng ý nghĩa từng chỉ số tài chính và làm việc đúng phân hệ thuộc quyền mình.',
    controls: Object.freeze([
      'Việc cần xử lý / Mở danh sách: chỉ xử lý mục thuộc quyền mình.',
      'Chọn tháng, phạm vi được cấp và bấm Làm mới để tải lại số liệu; bấm chỉ tiêu hoặc Chi tiết để mở danh sách gốc.',
      'Tổng thu/phải thu là giá trị khách cần trả; Thực thu là tiền đã đối soát; Còn phải thu là phần chưa nhận.',
      'Tổng chi dự kiến, Thực chi, Còn phải chi, Chi phí vận hành và Báo cáo/Lãi lỗ toàn công ty chỉ hiển thị cho vai trò được cấp quyền.',
      'Các khu chức năng chính: Đối soát (phiếu thu chờ, phiếu thu, phiếu chi, VAT), Công nợ, Thanh toán/Đề nghị chi, Phân loại chi/Phân bổ chi phí, Lương & hoa hồng và Báo cáo.'
    ]),
    actions: Object.freeze([
      'Kiểm đúng nguồn số (dự kiến, thực tế hay dòng tiền) trước khi báo cáo hoặc trao đổi.',
      'Mở đúng phân hệ theo nhiệm vụ được phân công.'
    ]),
    notes: Object.freeze([
      'Số dự kiến, số thực tế và dòng tiền là ba khái niệm khác nhau, không dùng thay thế nhau.',
      'Quỹ dự phòng, Quỹ NCC, Công nợ Giám đốc và Phân bổ chi phí chỉ dành cho cấp quản lý hoặc Kế toán có quyền.'
    ])
  }),
  '18': Object.freeze({
    num: '18',
    title: 'Công nợ – Phải thu khách',
    purpose: 'Theo dõi chính xác khoản tiền khách còn nợ và nhắc thanh toán đúng hạn.',
    controls: Object.freeze([
      'Đường vào: Tài chính -> Công nợ -> Phải thu khách (theo quyền).',
      'Còn phải thu: tổng nợ khách thuộc phạm vi; Đã quá hạn: phần đã vượt hạn xác nhận.',
      'Ô tìm mã đơn/NCC/khách và Bộ lọc trạng thái/kỳ theo quyền.',
      'Danh sách khoản cần xử lý gồm mã đơn, tên khách, số tiền, hạn thu, trạng thái và nút xem chi tiết.'
    ]),
    actions: Object.freeze([
      'Kiểm lại phiếu thu đã xác minh trước khi gửi nhắc nợ cho khách.',
      'Gửi QR hoặc yêu cầu thanh toán đúng số tiền còn nợ; báo Kế toán nếu thiếu mã hoặc phát sinh tiền dư.',
      'Sau khi Kế toán đối soát xong, mở lại kiểm số Còn phải thu.'
    ]),
    notes: Object.freeze([
      'Phân biệt rõ Đã quá hạn với Sắp đến hạn; không tự đổi hạn thanh toán để làm mất cảnh báo.',
      'Phải trả NCC và Công nợ Giám đốc chỉ dành cho người có quyền xử lý.'
    ])
  }),
  '19': Object.freeze({
    num: '19',
    title: 'Đề nghị chi – theo phân quyền',
    purpose: 'Lập và theo dõi đề nghị chi đúng nghiệp vụ, không trùng lặp và tuân thủ quy trình duyệt.',
    controls: Object.freeze([
      'Chi đơn hàng: chọn đúng mã đơn, nhà cung cấp, số tiền, nội dung và chứng từ.',
      'Chi nội bộ: chọn khoản chi thực tế và văn phòng; không nhập vào đơn khách.',
      'Mục Đề nghị của tôi và nút xem chi tiết để theo dõi tiến độ từng lệnh chi.'
    ]),
    actions: Object.freeze([
      'Tìm lại các đề nghị đã tạo trước khi lập đề nghị mới để tránh trùng.',
      'Bấm Gửi duyệt: trạng thái đi qua Chờ duyệt -> người có quyền duyệt hoặc trả lại -> Chờ chuyển -> xác nhận sao kê.'
    ]),
    notes: Object.freeze([
      'Đã gửi UNC không đồng nghĩa đã chi thành công trên sao kê.',
      'Cấn trừ/hoàn tiền phải khớp đúng mã và chứng từ; chỉ Kế toán có quyền mới xử lý.',
      'Phân loại chi và lịch phân bổ nhiều kỳ là nghiệp vụ Kế toán.'
    ])
  }),
  '20': Object.freeze({
    num: '20',
    title: 'KPI | Lương & Bảo hiểm | Hoa hồng',
    purpose: 'Hiểu tách biệt ba nội dung: tiến độ KPI, lương & bảo hiểm và hoa hồng.',
    controls: Object.freeze([
      'Tab KPI: chọn tháng và văn phòng theo quyền; đối chiếu Chỉ tiêu KPI, LN dự kiến, LN thực tế, Hoàn thành và Còn thiếu.',
      'Tab Lương & Bảo hiểm: chọn kỳ lương; xem ngày công, thu nhập/khấu trừ, khoản bảo hiểm và trạng thái theo quyền.',
      'Tab Hoa hồng: phân biệt kỳ phát sinh, kỳ thanh toán, đủ điều kiện, chờ duyệt, đã chốt và đã chi.'
    ]),
    actions: Object.freeze([
      'Ở KPI, ưu tiên xử lý các đơn Chờ NET hoặc Chờ thu để kịp ghi nhận.',
      'Ở Lương & Bảo hiểm, báo Kế toán đúng kỳ nếu thấy thiếu ngày công hoặc lệch số.',
      'Ở Hoa hồng, kiểm lại đơn, thu tiền, NET và quy chế trước khi đề nghị kiểm tra.'
    ]),
    notes: Object.freeze([
      'Không đồng nhất khoản bảo hiểm với phân bổ chi phí; tab Phân bổ chi phí nằm ở Phân loại chi, không ở Lương.',
      'Nhân sự chưa chốt công thức hiển thị "Chờ công thức", không tự gán 0đ.',
      'Thưởng điểm QR Tingee tách riêng thành 1 dòng (100 điểm = 100.000đ), không áp khấu trừ giữ lại 5% cuối năm.'
    ])
  }),
  '21': Object.freeze({
    num: '21',
    title: 'Mã giới thiệu Sales & tài khoản CTV',
    purpose: 'Gắn đúng CTV vào Sales phụ trách và giải thích chính xác các quyền lợi CTV đã mở.',
    controls: Object.freeze([
      'Mã giới thiệu: mã cá nhân do công ty cấp; chỉ sử dụng đúng mã của mình.',
      'Sao chép/gửi link Cổng CTV kèm mã giới thiệu để CTV tự đăng ký và xác minh OTP Zalo.',
      'Trạng thái duyệt/gắn Sales và các mục Điểm & Hạng, Voucher, Sản phẩm yêu thích theo đúng cấu hình đã bật.'
    ]),
    actions: Object.freeze([
      'Hướng dẫn CTV tự nhập mã giới thiệu khi đăng ký tài khoản.',
      'Khi thấy thiếu hoặc gắn sai mã, báo quản lý để đối chiếu và xử lý.'
    ]),
    notes: Object.freeze([
      'Không tự ý ghép CTV vào tài khoản khác và không dùng mã dự kiến của đồng nghiệp.',
      'Không dùng mã giới thiệu thay thế cho mã đơn hoặc CODE NCC.',
      'Không tự cộng điểm hay gán voucher cho CTV ngoài quy định đã bật.'
    ])
  }),
  '22': Object.freeze({
    num: '22',
    title: 'Khi gặp lỗi, mất kết nối hoặc thiếu chức năng',
    purpose: 'Giữ an toàn dữ liệu đang nhập và báo lỗi đủ thông tin để xử lý nhanh, không phát sinh đơn trùng.',
    controls: Object.freeze([
      'Kiểm tra đường dẫn https://ctv.timestravel.vn/KLV, tài khoản đang đăng nhập, vai trò và nhãn phiên bản ở góc dưới.',
      'Nếu đang nhập dở chưa lưu, giữ nguyên màn hình và không tải lại trang vội.',
      'Nếu lỗi lúc lưu đơn, tìm lại mã trong Danh sách đơn trước khi bấm lưu lại; nếu lỗi gửi email, kiểm mục Đã gửi trước.'
    ]),
    actions: Object.freeze([
      'Chụp ảnh màn hình và ghi rõ: mã đơn (nếu có), thiết bị, màn hình, nút vừa bấm, thời điểm, kết quả thực tế và mong muốn.',
      'Gửi đúng đầu mối: lỗi giá/phụ thu báo Phòng Sản phẩm; thu/chi/VAT báo Kế toán; lỗi thao tác báo đầu mối văn phòng.'
    ]),
    notes: Object.freeze([
      'Không gửi dữ liệu cá nhân thật của khách hàng vào nhóm chat chung.'
    ])
  })
});

export const KLV_GUIDE_COVERAGE_MATRIX = Object.freeze([
  Object.freeze({ num: '01', title: 'Hướng dẫn tổng quan – khi vào Khu làm việc', route: 'dashboard', existingTrigger: 'Menu Quản lý -> Hướng dẫn Khu làm việc (open-ops-role-guide) & collapsible Mục 01 trên Dashboard', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '02', title: 'Dashboard nhân viên – giải thích từng ô', route: 'dashboard', existingTrigger: 'Nút Hướng dẫn trên Dashboard (open-role-guide) & menu open-ops-role-guide', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '03', title: 'Kết nối Gmail công ty', route: 'gmail-connect', existingTrigger: 'Trang Kết nối Gmail & Hướng dẫn + menu open-ops-role-guide', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '04', title: 'Chuông và thông báo điện thoại', route: 'dashboard', existingTrigger: 'Ghi chú cài App trong menu Quản lý (chưa có nút ? riêng)', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '05', title: 'Cổng CTV – tra giá, báo giá & mã báo giá', route: 'portal', existingTrigger: 'Ngoài Khu làm việc (chưa có nút ? riêng)', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '06', title: 'Yêu cầu CTV – từng tab, cột và thao tác', route: 'orders?subTab=ctv_requests', existingTrigger: 'Nút ? voucher (data-ctv-voucher-help-btn) + đủ Mục 06 qua menu open-ops-role-guide', status: 'PARTIAL_Q_VOUCHER_ONLY' }),
  Object.freeze({ num: '07', title: 'Tạo nhanh – giải thích tất cả nhóm ô', route: 'quick-order', existingTrigger: 'Nút ? bên phải dòng * Thông tin bắt buộc & menu Hướng dẫn', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '08', title: 'Tạo đơn chi tiết – thêm nhiều dịch vụ', route: 'create-order', existingTrigger: 'Nút ? bên phải dòng * Thông tin bắt buộc & menu Hướng dẫn', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '09', title: 'Khách hàng – CRM', route: 'customers', existingTrigger: 'Xem qua menu Hướng dẫn Khu làm việc', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '10', title: 'Danh sách đơn hàng – từng tab và bộ lọc', route: 'orders', existingTrigger: 'Nút ? bên trái nút Làm mới trên thanh tiêu đề & menu Hướng dẫn', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '11', title: 'Chi tiết đơn – sửa, hủy, bình luận, khóa/mở', route: 'order-detail', existingTrigger: 'Nút ? ưu đãi CTV (data-ops-offer-help-btn) + đủ Mục 11 qua menu open-ops-role-guide', status: 'PARTIAL_Q_VOUCHER_ONLY' }),
  Object.freeze({ num: '12', title: 'Email nhà cung cấp – gửi và lấy CODE', route: 'email-preview', existingTrigger: 'Chưa có nút ? riêng; xem qua menu open-ops-role-guide', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '13', title: 'Gửi email khách/CTV – gửi CODE và thanh toán', route: 'email-preview (customer)', existingTrigger: 'Chưa có nút ? riêng; xem qua menu open-ops-role-guide', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '14', title: 'Tạo QR, nhận tiền và phiếu thu', route: 'finance?subTab=reconcile', existingTrigger: 'Nút Hướng dẫn trên Đối soát (toggle-reconcile-2027-guide) & menu open-ops-role-guide', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '15', title: 'VAT – yêu cầu và xử lý hóa đơn', route: 'invoices', existingTrigger: 'Chưa có nút ? riêng; xem qua menu open-ops-role-guide', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '16', title: 'Nhà cung cấp – từng tab, ô và chức năng', route: 'suppliers', existingTrigger: 'Nút ? bên cạnh + Tạo NCC trên thanh tiêu đề & menu Hướng dẫn', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '17', title: 'Tài chính – Tổng quan và từng phân hệ theo quyền', route: 'finance', existingTrigger: 'Nút ? bên cạnh Việc cần xử lý & nút Hướng dẫn trên Đối soát', status: 'HAS_GUIDE_BTN' }),
  Object.freeze({ num: '18', title: 'Công nợ – Phải thu khách', route: 'finance?section=debt', existingTrigger: 'Chưa có nút ? riêng; xem qua menu open-ops-role-guide', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '19', title: 'Đề nghị chi – khi được cấp quyền', route: 'finance?section=payment', existingTrigger: 'Chưa có nút ? riêng; xem qua menu open-ops-role-guide', status: 'NO_Q_BTN_YET' }),
  Object.freeze({ num: '20', title: 'KPI | Lương & Bảo hiểm | Hoa hồng – ba hướng dẫn riêng', route: 'finance?subTab=commissions', existingTrigger: 'Nút ? Desktop & Mobile (toggle-comm-help / toggle-comm-help-mobile) tách 3 tab', status: 'HAS_Q_BTN_TABBED' }),
  Object.freeze({ num: '21', title: 'Mã giới thiệu Sales & tài khoản CTV', route: 'loyalty', existingTrigger: 'Nút ? ưu đãi CTV (data-ops-offer-help-btn) + đủ Mục 21 qua menu open-ops-role-guide', status: 'PARTIAL_Q_VOUCHER_ONLY' }),
  Object.freeze({ num: '22', title: 'Khi gặp lỗi, mất kết nối hoặc thiếu chức năng', route: 'dashboard', existingTrigger: 'Menu open-ops-role-guide & mục mở rộng collapsible Mục 22', status: 'HAS_GUIDE_BTN' })
]);

function buildRolePermissionOverlay(roleKey) {
  const overlays = {
    sales: {
      commonNotes: [
        'Phạm vi Sales: chỉ xem đơn, khách hàng và số liệu cá nhân được giao; không xem dữ liệu hoặc hoa hồng của nhân viên khác.',
        'Sales không tự xác nhận thực thu, không phát hành/khóa VAT, không tự gỡ khóa đơn và không tự sửa chỉ tiêu hoặc tỷ lệ hoa hồng.'
      ],
      byItem: {
        '02': {
          purpose: 'Biết việc nào của cá nhân cần xử lý hôm nay và hiểu đúng chỉ số KPI cá nhân.',
          notes: [
            'Chỉ xem số liệu và đơn của mình hoặc được giao; không xem tài chính toàn công ty hay dữ liệu khách của nhân viên khác.',
            'Phiếu thu chờ đối soát chỉ để kiểm chứng từ liên quan đơn mình rồi chuyển Kế toán; không xác nhận thực thu.',
            'KPI & Hoa hồng cá nhân chỉ xem theo quy chế đã chốt; không tự sửa chỉ tiêu hay công thức.'
          ]
        },
        '11': {
          notes: [
            'Sales không tự gỡ khóa đơn và không tự duyệt hoa hồng.',
            'Hủy đơn không đồng nghĩa đã hoàn tiền; luôn phối hợp NCC và Kế toán.'
          ]
        },
        '14': {
          notes: [
            'Sales chỉ tạo QR và gửi thông tin chuyển khoản đúng số còn thu; không tự xác nhận tiền đã về hoặc tự gạch nợ.',
            'Điểm QR chỉ cộng khi giao dịch quét QR đủ điều kiện ngân hàng (tối đa 1 điểm QR/đơn gốc).'
          ]
        },
        '15': {
          purpose: 'Gửi yêu cầu để Kế toán Thuế phát hành hóa đơn VAT đúng đơn còn hiệu lực.',
          notes: [
            'Sales chỉ gửi yêu cầu và theo dõi trạng thái; Sales không phát hành hay khóa hóa đơn VAT.',
            'Đơn đã hủy không đưa vào yêu cầu xuất VAT mới; khi thiếu/sai cần bổ sung đúng hồ sơ cũ.'
          ]
        },
        '16': {
          notes: [
            'Sales chỉ tra cứu NCC, kiểm tình trạng bảng giá, email đặt phòng và tồn quỹ/voucher theo quyền.',
            'Sales không tự sửa danh mục NCC hoặc thay email đặt phòng chính thức; khi NCC đổi email cần gửi chứng cứ cho đầu mối được cấp quyền.'
          ]
        },
        '17': {
          purpose: 'Biết cách xem phần phải thu cá nhân và kết quả KPI/hoa hồng của mình trong Tài chính.',
          notes: [
            'Sales chỉ theo dõi phải thu, phiếu xác minh liên quan đơn mình và KPI/hoa hồng cá nhân.',
            'Không thực hiện duyệt chi, đối soát sao kê, hạch toán phân bổ chi phí hay xem lãi lỗ toàn công ty.'
          ]
        },
        '18': {
          notes: [
            'Sales chỉ theo dõi công nợ phải thu của khách thuộc phạm vi mình phụ trách và gửi nhắc đúng hạn.',
            'Không xử lý công nợ phải trả NCC hoặc Công nợ Giám đốc.'
          ]
        },
        '19': {
          notes: [
            'Nếu được cấp quyền gửi đề nghị chi, chỉ theo dõi Đề nghị của tôi; Sales không tự duyệt hoặc chuyển khoản.',
            'Cấn trừ, hoàn tiền và phân loại chi thuộc nghiệp vụ Kế toán.'
          ]
        },
        '20': {
          notes: [
            'Chỉ xem tiến độ KPI, thông tin lương và hoa hồng cá nhân; không xem số hoa hồng của nhân viên khác.',
            'Không tự sửa chỉ tiêu KPI, bảng lương hoặc tỷ lệ hoa hồng.'
          ]
        }
      }
    },
    operator: {
      commonNotes: [
        'Phạm vi OP / Điều hành: tập trung kiểm tra tình trạng phòng, gửi email NCC, cập nhật CODE, đối chiếu CI/CO/phụ thu và phối hợp Sales với Kế toán.',
        'OP không duyệt chi, không phát hành/khóa hóa đơn VAT, không chốt kỳ hoa hồng và không sửa công thức KPI.'
      ],
      byItem: {
        '02': {
          purpose: 'Theo dõi lịch dịch vụ sắp khởi hành, đơn chờ xác nhận NCC và việc phối hợp hằng ngày.',
          notes: [
            'Ưu tiên mở Lịch dịch vụ kiểm các đơn sắp CI/CO nhưng chưa có CODE xác nhận từ NCC.',
            'Đơn thiếu NET hoặc sai phụ thu cần phối hợp Sản phẩm/Kế toán; OP không tự xác nhận thực thu hay sửa công thức KPI.',
            'OP không duyệt chi, không phát hành/khóa hóa đơn VAT và không chốt kỳ hoa hồng.'
          ]
        },
        '11': {
          notes: [
            'Kiểm kỹ CI/CO, loại phòng, số lượng khách, phụ thu và CODE đối chiếu với thư xác nhận NCC.',
            'Khi thay đổi hoặc hủy dịch vụ phải ghi rõ lý do và thông báo Sales/Kế toán; OP không tự hoàn tiền hay gỡ khóa đơn.'
          ]
        },
        '12': {
          notes: [
            'Ưu tiên Reply All trên đúng chuỗi thư gốc của NCC để giữ lịch sử xác nhận.',
            'Chỉ cập nhật CODE thật sau khi đọc xác nhận gốc từ NCC; chưa xác nhận giữ Chờ CODE.'
          ]
        },
        '15': {
          notes: [
            'OP hỗ trợ kiểm đúng CODE, ngày CO và tình trạng hiệu lực dịch vụ để Sales/Kế toán Thuế đối chiếu; OP không phát hành hay khóa VAT.'
          ]
        },
        '16': {
          notes: [
            'Kiểm đúng email booking, CC, trạng thái xác minh và điều kiện quỹ/voucher trước khi gửi đặt phòng.',
            'Nếu NCC đổi email chính thức, chuyển chứng cứ cho đầu mối quản trị/Sản phẩm cập nhật.'
          ]
        },
        '17': {
          notes: [
            'OP chỉ tra cứu phần liên quan tình trạng dịch vụ và chứng từ đơn được phân công; không duyệt chi, không chốt kỳ hoa hồng hay khóa VAT.'
          ]
        },
        '19': {
          notes: [
            'Nếu lập đề nghị chi đơn hàng, kiểm đúng mã đơn, NCC và chứng từ xác nhận; OP không tự duyệt hay xác nhận đã chuyển khoản.'
          ]
        }
      }
    },
    manager: {
      commonNotes: [
        'Phạm vi Quản lý: theo dõi chi nhánh hoặc đội ngũ được phân công, phân công yêu cầu CTV quá hạn và rà đơn thiếu NET/công nợ quá hạn.',
        'Nếu tài khoản ở chế độ chỉ đọc ở KPI hoặc Hoa hồng, liên hệ Founder hoặc Kế toán Tổng hợp khi cần điều chỉnh.'
      ],
      byItem: {
        '02': {
          purpose: 'Nắm nhanh tình hình vận hành, đơn quá hạn, yêu cầu CTV chậm và công nợ trong chi nhánh/đội ngũ được giao.',
          notes: [
            'Ưu tiên xử lý Yêu cầu CTV quá hạn và phân công đúng Sales phụ trách.',
            'Rà soát đơn thiếu NET và các khoản phải thu quá hạn trong phạm vi chi nhánh được cấp.'
          ]
        },
        '06': {
          notes: [
            'Theo dõi các yêu cầu CTV quá hạn hoặc chưa gắn đơn để phân công lại kịp thời trong đội ngũ.'
          ]
        },
        '10': {
          notes: [
            'Dùng bộ lọc Nhân viên phụ trách, Chi nhánh và Trạng thái đơn để rà đơn thiếu NET, chưa có CODE hoặc chậm thu.'
          ]
        },
        '17': {
          notes: [
            'Theo dõi chỉ số tài chính và công nợ trong phạm vi chi nhánh/quyền quản lý được giao; các thao tác kế toán gốc do Kế toán thực hiện.'
          ]
        },
        '20': {
          notes: [
            'Xem tiến độ KPI đội ngũ trong chi nhánh được giao (chỉ đọc nếu không có quyền chỉnh sửa chỉ tiêu) và kiểm soát số cá nhân đúng phạm vi.'
          ]
        }
      }
    },
    founder: {
      commonNotes: [
        'Phạm vi Founder: toàn quyền giám sát tài chính toàn công ty, duyệt chi, điều chỉnh hoa hồng/chốt kỳ, thiết lập KPI/quy chế, quản trị nhân sự/phân quyền và Go-Live.'
      ],
      byItem: {
        '02': {
          purpose: 'Theo dõi toàn cảnh doanh thu, lợi nhuận dự kiến/thực tế theo chi nhánh, công nợ tồn đọng và tiến độ vận hành toàn công ty.',
          notes: [
            'Founder & Quản lý cấp cao: theo dõi toàn công ty, kiểm soát Lợi nhuận dự kiến/thực tế, xu hướng tháng và Lịch dịch vụ.',
            'Chuyển nhanh tới Yêu cầu CTV quá hạn, Đơn thiếu NET và Theo dõi số đêm Commit NCC khi cần đôn đốc.'
          ]
        },
        '17': {
          notes: [
            'Giám sát toàn bộ các phân hệ: Đối soát 4 nguồn tiền, Công nợ (kể cả Công nợ Giám đốc), Thanh toán/Đề nghị chi, Quỹ dự phòng, Lương & Hoa hồng và Báo cáo toàn công ty.'
          ]
        },
        '19': {
          notes: [
            'Kiểm soát các đề nghị chi lớn, phê duyệt ngoại lệ và đối chiếu với báo cáo dòng tiền trước khi chuyển khoản.'
          ]
        },
        '20': {
          notes: [
            'Founder quản lý thiết lập chỉ tiêu KPI, quy chế hoa hồng, thưởng Mentor – Mentee, giữ lại 5%, duyệt điều chỉnh và chốt kỳ.'
          ]
        }
      }
    },
    accountant_general: {
      commonNotes: [
        'Phạm vi Kế toán Tổng hợp: đối soát 4 nguồn tiền, quản lý phiếu thu chờ/phiếu thu/phiếu chi, duyệt cấn trừ NCC, kiểm tra & chốt kỳ hoa hồng và rà bảng lương & BH.'
      ],
      byItem: {
        '02': {
          purpose: 'Rà soát khối lượng đối chiếu tài chính, phiếu thu chờ, đơn thiếu NET và công việc cuối kỳ.',
          notes: [
            'Ưu tiên đối soát Phiếu thu chờ, giao dịch chưa phân bổ và rà soát đơn thiếu NET trước khi khóa kỳ.'
          ]
        },
        '14': {
          notes: [
            'Đối soát đúng 4 nguồn tiền (TK Công ty, TK PL, TK NTS, Nguồn khác) tách riêng Bù trừ Quỹ/Công nợ NCC.',
            'Chỉ xác nhận Phiếu thu khi sao kê/chứng từ đã khớp mã đơn; không tự tính VAT theo ngày tiền về.'
          ]
        },
        '16': {
          notes: [
            'Rà soát và phê duyệt các đề xuất Cấn trừ NCC do Kế toán Thanh toán gửi lên khi đủ chứng từ.'
          ]
        },
        '17': {
          notes: [
            'Chịu trách nhiệm chính tại khu Đối soát, Phân loại chi / Phân bổ chi phí, kiểm tra & chốt kỳ hoa hồng và chuẩn bị số liệu Báo cáo.'
          ]
        },
        '20': {
          notes: [
            'Kiểm tra bảng hoa hồng 1 dòng/nhân viên, xác nhận dữ liệu đủ điều kiện, bấm Kiểm tra & chốt kỳ; lưu ý tab Phân bổ chi phí nằm ở Phân loại chi, không ở Lương.'
          ]
        }
      }
    },
    accountant_tax: {
      commonNotes: [
        'Phạm vi Kế toán Thuế: chỉ xử lý nghiệp vụ hóa đơn VAT (tiếp nhận yêu cầu, điều chỉnh hạn nội bộ, xác nhận xuất HĐ đầu ra, HĐ đầu vào NCC và Báo cáo thuế 4 tab); không thực hiện chi tiền hay chốt hoa hồng.'
      ],
      byItem: {
        '02': {
          purpose: 'Theo dõi 4 chỉ số VAT (còn mở mọi kỳ, quá hạn, đến hạn hôm nay, Sales đã bổ sung), việc ưu tiên và đối chiếu đơn hàng.',
          notes: [
            'Kế toán Thuế mở Báo cáo thuế 4 tab (Tình trạng đơn, Tổng hợp, Đầu vào, Đầu ra) ngay trên Dashboard để chọn kỳ và xuất tệp.',
            'Tách biệt phạm vi: Kế toán Thuế không xử lý lệnh chi NCC và không tính/chốt hoa hồng.'
          ]
        },
        '10': {
          notes: [
            'Rà soát các đơn chưa yêu cầu VAT, lọc theo nguồn thu đã đối soát và xuất báo cáo Tình trạng đơn phục vụ đối chiếu thuế.'
          ]
        },
        '15': {
          purpose: 'Tiếp nhận yêu cầu VAT, điều chỉnh hạn nội bộ, xác nhận xuất hóa đơn đầu ra, quản lý HĐ đầu vào NCC và lập Báo cáo thuế 4 tab.',
          notes: [
            'Kiểm kỹ MST, tên đơn vị, email nhận, CODE, ngày CO và hiệu lực đơn trước khi xác nhận đã xuất VAT.',
            'Hồ sơ thiếu/sai phải trả về trạng thái Thiếu hoặc sai kèm lý do để Sales bổ sung, không xuất trùng.'
          ]
        }
      }
    },
    accountant_payment: {
      commonNotes: [
        'Phạm vi Kế toán Thanh toán: quản lý công nợ phải trả NCC, theo dõi hạn thanh toán, áp dụng nguyên tắc đủ thu mới chi / tạm ứng và đề xuất cấn trừ NCC gửi Kế toán Tổng hợp duyệt.'
      ],
      byItem: {
        '02': {
          purpose: 'Nắm nhanh các khoản phải trả NCC quá hạn, đến hạn hôm nay và sắp đến hạn trong 7 ngày.',
          notes: [
            'Ưu tiên kiểm điều kiện đủ thu mới chi (hoặc có tạm ứng / cấn trừ NCC đã duyệt) trước khi lập lệnh chuyển khoản.'
          ]
        },
        '10': {
          notes: [
            'Kiểm các cột Phải trả NCC, Đã chi, Còn phải trả và Hạn thanh toán để sắp xếp thứ tự thanh toán đúng hạn.'
          ]
        },
        '16': {
          notes: [
            'Theo dõi quỹ trả trước, voucher NCC còn hiệu lực và lập đề xuất Cấn trừ NCC gửi Kế toán Tổng hợp phê duyệt; không tự phê duyệt cấn trừ.'
          ]
        },
        '18': {
          notes: [
            'Quản lý chi tiết công nợ phải trả NCC và hạn thanh toán; đối chiếu kỹ chứng từ và khoản đã thu trước khi chi.'
          ]
        },
        '19': {
          purpose: 'Lập và thực hiện chi theo nguyên tắc đủ thu mới chi, kiểm tạm ứng và xác nhận chuyển khoản đúng chứng từ.',
          notes: [
            'Chỉ xác nhận đã chi khi có chứng từ/sao kê khớp lệnh chuyển; đề xuất cấn trừ NCC gửi Kế toán Tổng hợp duyệt trước.'
          ]
        }
      }
    }
  };

  return overlays[roleKey] || overlays.founder;
}

/**
 * Tra ve 3 huong dan TACH BIET HOAN TOAN cho Muc 20 (kpi | payroll | commission) ca nhan hoa theo 7 vai tro.
 * @param {'kpi'|'payroll'|'commission'|string} activeMainTab
 * @param {object} actor
 */
export function resolveCommissionTabGuide(activeMainTab, actor = {}) {
  const rawTab = String(activeMainTab || 'kpi').trim().toLowerCase();
  const tabKey = rawTab === 'payroll' || rawTab === 'payroll_insurance' || rawTab === 'luong'
    ? 'payroll'
    : (rawTab === 'commission' || rawTab === 'commissions' || rawTab === 'commission_payouts' || rawTab === 'hoa_hong'
      ? 'commission'
      : 'kpi');

  const roleKey = resolveDetailedGuideRoleKey(actor);
  const roleLabel = GUIDE_ROLE_LABELS[roleKey] || GUIDE_ROLE_LABELS.founder;

  if (tabKey === 'kpi') {
    const roleNoteMap = {
      founder: 'Founder: được xem toàn công ty, thiết lập chỉ tiêu KPI theo tháng/chi nhánh và rà đơn Chờ NET hoặc Chờ thu.',
      manager: 'Quản lý: theo dõi tiến độ KPI trong chi nhánh được giao (chỉ đọc nếu không có quyền chỉnh sửa chỉ tiêu).',
      sales: 'Sales: chỉ xem chỉ tiêu và tiến độ KPI cá nhân; không tự sửa chỉ tiêu hay công thức tính.',
      operator: 'OP / Điều hành: phối hợp kiểm tra đơn thiếu NET và xác nhận CODE để dữ liệu lợi nhuận kịp đủ điều kiện.',
      accountant_general: 'Kế toán Tổng hợp: đối chiếu nguồn thu xác minh và giá NET, cập nhật/kiểm tra chỉ tiêu theo quyền được cấp trước khi chốt kỳ.',
      accountant_tax: 'Kế toán Thuế: phân hệ KPI không thuộc phạm vi nghiệp vụ hóa đơn VAT.',
      accountant_payment: 'Kế toán Thanh toán: phân hệ KPI không thuộc phạm vi chi trả; chỉ xem khi có quyền được cấp.'
    };
    return {
      tabKey: 'kpi',
      itemNumber: '20',
      title: 'Hướng dẫn KPI (2027)',
      roleKey,
      roleLabel,
      intro: 'Theo dõi tiến độ chỉ tiêu lợi nhuận theo tháng và phạm vi văn phòng được cấp quyền.',
      bullets: [
        'Chọn đúng tháng và văn phòng trong phạm vi quyền. Chỉ tiêu KPI chưa được giao phải hiện rõ nhãn "Chưa giao KPI" (không tự điền số 0).',
        'LN dự kiến: tính các đơn có đủ giá NET, không hủy, theo ngày đặt. LN thực tế: phần đủ điều kiện đã thu xác minh và đủ NET theo quy tắc KPI — không lấy ngày check-out thay cho kỳ đặt.',
        'Hoàn thành = LN đủ điều kiện / chỉ tiêu KPI; Còn thiếu là phần cần bù thêm trong kỳ.',
        'Đơn đang ở trạng thái Chờ NET hoặc Chờ thu chưa được tính vào LN thực tế; cần bổ sung giá NCC hoặc hoàn tất đối soát thu tiền.',
        'Thưởng điểm QR Tingee (100 điểm = 100.000đ) hiển thị thành dòng riêng tại mục Hoa hồng, không cộng gộp vào chỉ tiêu LN KPI.',
        roleNoteMap[roleKey] || roleNoteMap.founder
      ],
      note: 'Bấm Chi tiết đúng nhân sự/kỳ (nếu được cấp quyền) để đối chiếu từng đơn cấu thành KPI.'
    };
  }

  if (tabKey === 'payroll') {
    const roleNoteMap = {
      founder: 'Founder: giám sát tổng hợp kỳ lương, ngày công, khoản bảo hiểm và phê duyệt cuối kỳ.',
      manager: 'Quản lý: theo dõi thông tin lương thuộc phạm vi được cấp; báo Kế toán khi phát hiện sai lệch ngày công.',
      sales: 'Sales: chỉ xem thông tin lương và bảo hiểm cá nhân; không xem của nhân viên khác và không tự thay bảng lương.',
      operator: 'OP / Điều hành: kiểm tra ngày công và thông tin lương cá nhân đúng kỳ; báo Kế toán nếu thiếu hoặc lệch.',
      accountant_general: 'Kế toán Tổng hợp: rà soát ngày công, thu nhập/khấu trừ và khoản bảo hiểm đúng kỳ trước khi chốt bảng lương.',
      accountant_tax: 'Kế toán Thuế: tách biệt công việc hóa đơn VAT; chỉ xem thông tin cá nhân nếu được cấp.',
      accountant_payment: 'Kế toán Thanh toán: chỉ thực hiện chi lương theo bảng lương đã duyệt và có chứng từ.'
    };
    return {
      tabKey: 'payroll',
      itemNumber: '20',
      title: 'Hướng dẫn Lương & Bảo hiểm',
      roleKey,
      roleLabel,
      intro: 'Theo dõi kỳ lương, ngày công, thu nhập/khấu trừ và các khoản bảo hiểm theo đúng quyền.',
      bullets: [
        'Chọn đúng kỳ lương cần xem; kiểm thông tin cá nhân được cấp gồm ngày công, thu nhập, khấu trừ, khoản bảo hiểm và trạng thái chi trả nếu hiển thị.',
        'Không đồng nhất khoản bảo hiểm với phân bổ chi phí nhiều kỳ.',
        'Tab Phân bổ chi phí nằm ở Phân loại chi, không ở Lương.',
        'Nếu thiếu ngày công hoặc lệch số lương, báo đúng kỳ cho Kế toán để kiểm tra; không tự sửa bảng lương.',
        roleNoteMap[roleKey] || roleNoteMap.founder
      ],
      note: 'Mọi thắc mắc về chứng từ bảo hiểm hoặc kỳ tính công cần ghi rõ tháng lương và họ tên để Kế toán đối chiếu.'
    };
  }

  // tabKey === 'commission'
  const roleNoteMap = {
    founder: 'Founder: có quyền thiết lập quy chế hoa hồng, thưởng Mentor – Mentee, quy tắc giữ lại 5%, duyệt điều chỉnh và chốt kỳ.',
    manager: 'Quản lý: theo dõi phần hoa hồng thuộc phạm vi được giao; không tự sửa quy chế hoặc xem số hoa hồng riêng của đồng nghiệp ngoài quyền.',
    sales: 'Sales: chỉ xem hoa hồng cá nhân; không đọc số hoa hồng nhân viên khác và không tự sửa tỷ lệ hay quy chế.',
    operator: 'OP / Điều hành: chỉ xem phần thưởng/hoa hồng cá nhân nếu được áp dụng; không chốt kỳ hay sửa tỷ lệ.',
    accountant_general: 'Kế toán Tổng hợp: kiểm tra bảng 1 dòng/nhân viên, xác minh đủ thu/đủ NET và bấm Kiểm tra & chốt kỳ; không tự đổi quy chế của Founder.',
    accountant_tax: 'Kế toán Thuế: phân hệ Hoa hồng không thuộc phạm vi hóa đơn VAT.',
    accountant_payment: 'Kế toán Thanh toán: chỉ xem danh sách Chi hoa hồng đã duyệt theo mã PC để thực hiện chi trả; không sửa tỷ lệ hay duyệt hoa hồng.'
  };
  return {
    tabKey: 'commission',
    itemNumber: '20',
    title: 'Hướng dẫn Hoa hồng (2027)',
    roleKey,
    roleLabel,
    intro: 'Phân biệt rõ trạng thái từng kỳ hoa hồng, các dòng thưởng riêng và quyền xem theo vai trò.',
    bullets: [
      'Phân biệt rõ 6 trạng thái: kỳ phát sinh, kỳ thanh toán, số đủ điều kiện, chờ duyệt, đã chốt và đã chi — duyệt đơn không đồng nghĩa chốt hoa hồng hay đã chi.',
      'Nhân sự chưa chốt công thức hiển thị trạng thái "Chờ công thức" (tuyệt đối không tự gán 0đ).',
      'Thưởng hướng dẫn (Mentor – Mentee): tính khi Mentee đạt LN đủ điều kiện lớn hơn 6.000.000đ/tháng (Năm 1: 10%, Năm 2: 5%).',
      'Thưởng điểm QR Tingee: hiển thị thành 1 dòng riêng (100 điểm = 100.000đ), KHÔNG áp khấu trừ giữ lại 5% cuối năm.',
      'Dùng Xuất Excel và Bộ lọc đúng kỳ và phạm vi quyền; kiểm lại đơn, thu tiền và NET trước khi chốt.',
      roleNoteMap[roleKey] || roleNoteMap.founder
    ],
    note: 'Sales không đọc số hoa hồng nhân viên khác và không tự sửa tỷ lệ. Nút Thiết lập chỉ hiển thị cho người có quyền.'
  };
}

/**
 * Tra ve huong dan theo tung man hinh va ca nhan hoa theo 7 vai tro.
 * @param {string} route
 * @param {object} routeParams
 * @param {object} actor
 */
export function resolveScreenGuide(route, routeParams = {}, actor = {}) {
  const r = String(route || 'dashboard').trim().toLowerCase();
  const params = routeParams && typeof routeParams === 'object' ? routeParams : {};
  const roleKey = resolveDetailedGuideRoleKey(actor);
  const roleLabel = GUIDE_ROLE_LABELS[roleKey] || GUIDE_ROLE_LABELS.founder;
  const subTab = String(params.financeSubTab || params.subTab || params.tab || '').trim().toLowerCase();
  const section = String(params.section || params.zone || params.mode || '').trim().toLowerCase();
  const recipientHint = String(
    params.recipient || params.mode || params.type || params.audience || params.target || params.templateType || ''
  ).trim().toLowerCase();

  let itemNum = '01';
  let customTitle = '';
  let customCommissionGuide = null;
  let isFinanceReconcileScreen = false;

  if (r === 'dashboard') {
    itemNum = '02';
  } else if (r === 'gmail-connect') {
    itemNum = '03';
  } else if (r === 'quick-order') {
    itemNum = '07';
  } else if (r === 'create-order' || r === 'detailed-order') {
    itemNum = '08';
  } else if (r === 'customers') {
    itemNum = '09';
  } else if (r === 'orders') {
    const ordersTab = String(params.subTab || params.tab || params.view || '').trim().toLowerCase();
    itemNum = (ordersTab === 'ctv_requests' || ordersTab === 'ctv-requests' || ordersTab === 'ctv') ? '06' : '10';
  } else if (r === 'order-detail') {
    itemNum = '11';
  } else if (r === 'email-preview') {
    const isCustomer = (
      recipientHint.includes('customer')
      || recipientHint.includes('khach')
      || recipientHint.includes('ctv')
      || recipientHint.includes('guest')
      || recipientHint.includes('payment')
      || recipientHint.includes('thanh_toan')
    );
    itemNum = isCustomer ? '13' : '12';
  } else if (r === 'invoices' || r === 'vat') {
    itemNum = '15';
  } else if (r === 'suppliers') {
    itemNum = '16';
  } else if (r === 'reconcile') {
    itemNum = '14';
    customTitle = 'Tạo QR, nhận tiền, phiếu thu & Đối soát Tài chính';
  } else if (r === 'vouchers') {
    itemNum = (roleKey === 'accountant_payment' || section === 'payment' || subTab === 'pc') ? '19' : '14';
  } else if (r === 'debts' || r === 'director_debt') {
    itemNum = '18';
  } else if (r === 'reports' || r === 'reserve_funds') {
    itemNum = '17';
  } else if (r === 'kpi') {
    itemNum = '20';
    customCommissionGuide = resolveCommissionTabGuide('kpi', actor);
  } else if (r === 'payroll') {
    itemNum = '20';
    customCommissionGuide = resolveCommissionTabGuide('payroll', actor);
  } else if (r === 'commissions' || r === 'commission_payouts') {
    itemNum = '20';
    customCommissionGuide = resolveCommissionTabGuide('commission', actor);
  } else if (r === 'loyalty') {
    itemNum = '21';
  } else if (r === 'finance') {
    const isVatScreen = (
      subTab === 'invoices' || subTab === 'vat' || subTab === 'vat_invoices'
      || section === 'vat' || section === 'invoices' || section === 'vat_invoices'
    );
    const isReconcileScreen = !isVatScreen && (
      subTab === 'reconcile' || subTab === 'reconcile_2027' || subTab === 'thuchi'
      || section === 'reconcile' || section === 'reconcile_2027' || section === 'thuchi'
    );
    const isDebtScreen = (
      section === 'debt' || section === 'debts' || section === 'receivables'
      || section === 'congno' || section === 'director_debt' || section === 'customer_supplier_debt'
      || subTab === 'debt' || subTab === 'debts' || subTab === 'director_debt'
      || subTab === 'customer_supplier_debt' || subTab === 'congno'
    );
    const isPaymentScreen = (
      section === 'payment' || section === 'payout' || section === 'disbursement'
      || subTab === 'payment' || subTab === 'payout' || subTab === 'disbursement'
      || subTab === 'pending_transfer' || subTab === 'waiting_statement'
      || subTab === 'reconciled' || subTab === 'pending_approval'
    );
    const isPayrollScreen = (
      subTab === 'payroll' || subTab === 'payroll_multi_period' || section === 'payroll'
    );
    const isKpiScreen = (
      subTab === 'kpi' || section === 'kpi'
    );
    const isCommissionScreen = (
      subTab === 'commissions' || subTab === 'commission_payouts' || subTab === 'commission'
      || section === 'commissions' || section === 'commission'
    );
    const isPayrollCommZone = section === 'payroll_commissions';
    const isOverviewOrReportsOrClassify = (
      section === 'hub' || section === 'overview'
      || section === 'reports' || section === 'reserve_funds' || section === 'unified_summary' || section === 'report_2027_dp'
      || subTab === 'reports' || subTab === 'reserve_funds' || subTab === 'unified_summary' || subTab === 'report_2027_dp'
      || section === 'cashflow_classify' || section === 'classify' || section === 'cost_allocation'
      || subTab === 'cashflow_classify' || subTab === 'unclassified' || subTab === 'cost_allocation'
    );

    if (isOverviewOrReportsOrClassify) {
      itemNum = '17';
    } else if (isVatScreen) {
      itemNum = '15';
    } else if (isReconcileScreen) {
      itemNum = '14';
      isFinanceReconcileScreen = true;
      customTitle = 'Đối soát 4 nguồn tiền, phiếu thu & Tài chính';
    } else if (isDebtScreen) {
      itemNum = '18';
    } else if (isPaymentScreen) {
      itemNum = '19';
    } else if (isPayrollScreen) {
      itemNum = '20';
      customCommissionGuide = resolveCommissionTabGuide('payroll', actor);
    } else if (isKpiScreen) {
      itemNum = '20';
      customCommissionGuide = resolveCommissionTabGuide('kpi', actor);
    } else if (isCommissionScreen || isPayrollCommZone) {
      itemNum = '20';
      customCommissionGuide = resolveCommissionTabGuide(
        (subTab === 'commissions' || subTab === 'commission' || subTab === 'commission_payouts' || section === 'commissions' || section === 'commission')
          ? 'commission'
          : 'kpi',
        actor
      );
    } else if (subTab === 'vouchers' && (!section || section === 'vouchers')) {
      itemNum = (roleKey === 'accountant_payment') ? '19' : '14';
    } else {
      itemNum = '17';
    }
  } else if (r === 'staff') {
    itemNum = '01';
    customTitle = 'Nhân sự & phân quyền Khu làm việc';
  } else if (r === 'go-live') {
    itemNum = '01';
    customTitle = 'Cài đặt hệ thống & Go-Live';
  } else if (r === 'allotment-rooming') {
    itemNum = '16';
    customTitle = 'Quỹ phòng ôm & danh sách phòng (theo dõi NCC)';
  } else if (r === 'email-signature') {
    itemNum = '03';
    customTitle = 'Chữ ký email công ty';
  }

  const base = KLV_GUIDE_ITEMS_22[itemNum] || KLV_GUIDE_ITEMS_22['01'];
  const overlay = buildRolePermissionOverlay(roleKey);
  const itemOverlay = overlay.byItem[itemNum] || null;

  let purpose = itemOverlay?.purpose || base.purpose;
  let controls = [...base.controls];
  let actions = [...base.actions];
  let notes = [...base.notes];

  if (customCommissionGuide) {
    purpose = customCommissionGuide.intro;
    controls = customCommissionGuide.bullets.slice(0, 4);
    actions = customCommissionGuide.bullets.slice(4);
    notes = [customCommissionGuide.note];
  }

  if (isFinanceReconcileScreen) {
    controls.push('Tài chính -> Đối soát: theo dõi đồng bộ 4 nguồn tiền (TK Công ty, TK PL, TK NTS, Nguồn khác) tách riêng Bù trừ Quỹ/Công nợ NCC.');
    actions.push('Bấm nút Hướng dẫn ngay trên thanh Đối soát để xem hướng dẫn vùng dán sao kê A:J / A:U và lưu ý theo vai.');
  }

  if (itemOverlay?.notes) {
    notes = [...itemOverlay.notes];
  } else {
    notes = [...notes, ...overlay.commonNotes];
  }

  // Loc bo dong chua quyen quan tri/ke toan nhay cam doi voi Sales & OP
  if (roleKey === 'sales' || roleKey === 'operator') {
    controls = controls.filter((line) => !line.includes('Thiết lập chỉ người có quyền') && !line.includes('Công nợ Giám đốc'));
  }

  if (r === 'staff') {
    purpose = roleKey === 'founder'
      ? 'Quản lý danh sách nhân sự, vai trò và quyền truy cập từng phân hệ trong Khu làm việc.'
      : 'Xem thông tin phạm vi nhân sự được phép truy cập theo quyền.';
    notes = roleKey === 'founder'
      ? ['Kiểm kỹ phạm vi dữ liệu và quyền thao tác trước khi thay đổi vai trò của nhân viên.']
      : ['Không tự ý cấp quyền hoặc chỉnh sửa vai trò của tài khoản khác; liên hệ Founder khi cần cập nhật.'];
  } else if (r === 'go-live') {
    purpose = roleKey === 'founder'
      ? 'Thiết lập cấu hình vận hành và kiểm tra điều kiện sẵn sàng trước khi mở Live.'
      : 'Xem thông tin cấu hình hệ thống theo quyền được cấp; không tự thay đổi cấu hình Live.';
  } else if (r === 'email-signature') {
    purpose = 'Kiểm tra và chuẩn hóa chữ ký email công ty trước khi gửi thư cho NCC hoặc khách hàng.';
    notes = ['Đảm bảo đúng tên, chức danh, số điện thoại liên hệ và hộp thư @timestravel.vn của chính bạn.'];
  }

  const displayItemNumber = (isFinanceReconcileScreen || r === 'reconcile')
    ? '14 & 17'
    : base.num;

  return {
    itemNumber: displayItemNumber,
    title: customCommissionGuide ? customCommissionGuide.title : (customTitle || base.title),
    roleKey,
    roleLabel,
    purpose,
    controls,
    actions,
    notes,
    quickOverview: r === 'dashboard' ? KLV_GUIDE_ITEMS_22['01'] : null,
    troubleshooting: KLV_GUIDE_ITEMS_22['22']
  };
}

/**
 * Tra ve 2-3 gach dau dong ngan gon theo vai tro de chen trong khung Huong dan san co cua Doi soat.
 * @param {object} actor
 */
export function resolveReconcileGuideRoleNotes(actor = {}) {
  const roleKey = resolveDetailedGuideRoleKey(actor);
  const roleLabel = GUIDE_ROLE_LABELS[roleKey] || GUIDE_ROLE_LABELS.founder;

  const map = {
    founder: [
      'Theo dõi tổng hợp 4 nguồn tiền thực tách riêng Bù trừ Quỹ/Công nợ NCC và tiến độ chốt kỳ toàn công ty.',
      'Rà soát cảnh báo lệch mã, khoản chưa phân bổ và chỉ cho phép điều chỉnh sau khi đã đối chiếu chứng từ gốc.'
    ],
    manager: [
      'Rà soát các khoản thu còn chờ xác minh và đơn thiếu NET trong phạm vi chi nhánh được giao.',
      'Không tự lập hoặc sửa phiếu kế toán; chuyển chứng từ cho Kế toán Tổng hợp đối soát.'
    ],
    sales: [
      'Phiếu thu chờ chỉ là chứng từ/UNC chờ đối soát, chưa phải tiền đã thực thu; Sales không tự xác nhận thực thu.',
      'Khi khách chuyển khoản lệch hoặc thiếu mã đơn, gửi chứng từ cho Kế toán kiểm tra để gắn đúng đơn.'
    ],
    operator: [
      'Kiểm lại mã đơn, CODE và giá NET các dịch vụ khi Kế toán báo lệch trước khi đối soát.',
      'OP không xác nhận thực thu, không lập phiếu chi và không tự thay đổi bút toán.'
    ],
    accountant_general: [
      'Kiểm đúng 4 nguồn tiền (TK Công ty, TK PL, TK NTS, Nguồn khác) tách riêng Bù trừ Quỹ/Công nợ NCC.',
      'Chỉ ô vàng xác nhận L hoặc W mới lập Phiếu thu nguyên tử; hoàn tất soát mã trước khi khóa kỳ.'
    ],
    accountant_tax: [
      'Đối chiếu nguồn tiền đã xác minh để phục vụ xuất hóa đơn VAT đầu ra; không tự tính VAT theo ngày tiền về.',
      'Kế toán Thuế không thao tác lập phiếu chi hay phân bổ cấn trừ trên màn Đối soát.'
    ],
    accountant_payment: [
      'Kiểm tra trạng thái đã thu đủ của từng đơn trước khi thực hiện chi trả NCC theo nguyên tắc đủ thu mới chi.',
      'Các đề xuất cấn trừ NCC gửi Kế toán Tổng hợp duyệt trước khi ghi nhận giảm công nợ.'
    ]
  };

  return {
    roleKey,
    roleLabel,
    title: `Lưu ý theo vai (${roleLabel})`,
    notes: map[roleKey] || map.founder
  };
}
