import {
  getCompanyHotline,
  buildZaloGroupsCompactMarkup,
  buildZaloOaLinkMarkup
} from '../src/utils/CompanyContactsConfig.js';

export function renderCompanyFooter(directory = null) {
  const hotline = getCompanyHotline(directory);
  const zaloOaHtml = buildZaloOaLinkMarkup(directory, { className: 'tt-zalo-oa-btn tt-footer-zalo-oa' });
  const zaloGroupsHtml = buildZaloGroupsCompactMarkup(directory, { className: 'tt-zalo-groups-inline' });
  return `<footer class="company-footer">
<h2>Thông tin công ty</h2>
<p class="company-name">Times Travel - Du lịch nâng tầm trải nghiệm</p>
<address><p><strong>Văn Phòng Hà Nội:</strong> 415 Nguyễn Khang, Cầu Giấy, Hà Nội</p>
<p><strong>Văn Phòng Phú Thọ:</strong> LA18 Khu đô thị Thương Mại Việt Trì, Phường Việt Trì, Phú Thọ</p>
<p><strong>Văn Phòng Đà Nẵng:</strong> 485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng</p>
<p class="tt-footer-hotline-row"><strong>Hotline:</strong> <a class="tt-footer-hotline-link" href="${hotline.href}">${hotline.display}</a> ${zaloOaHtml}</p>
<p class="tt-footer-zalo-groups"><strong>Nhóm Zalo CTV:</strong> ${zaloGroupsHtml}</p>
<p><strong>Email:</strong> <a href="mailto:info@timestravel.vn">info@timestravel.vn</a></p></address>
</footer>`;
}

export const companyFooter = renderCompanyFooter();

export const companyFooterStyle = `.company-footer{display:block;max-width:100%;margin:2rem 0 0;padding:1.25rem 0 1.75rem;border-top:1px solid #d9dfdf;color:#42515a;text-align:left;font:400 .91rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
.company-footer h2{margin:0 0 .3rem;color:#26363d;font-size:1.05rem;font-weight:700}
.company-footer p{margin:0;color:inherit;font-size:inherit}
.company-footer .company-name{margin-bottom:.6rem;font-weight:600}
.company-footer address{display:grid;gap:.26rem;font-style:normal}.company-footer a{color:inherit;text-decoration:underline;text-underline-offset:.15em}
.company-footer .tt-footer-hotline-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
.company-footer .tt-zalo-oa-btn{display:inline-flex;align-items:center;justify-content:center;padding:2px 10px;min-height:26px;border-radius:999px;border:1px solid #0068ff;background:#eff6ff;color:#0052cc;font-size:.82rem;font-weight:700;text-decoration:none;white-space:nowrap}
.company-footer .tt-zalo-groups-inline{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 6px}
.company-footer .tt-zalo-sep{color:#94a3b8}
`;
