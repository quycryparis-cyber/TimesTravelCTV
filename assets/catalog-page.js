import {demoRecords} from './demo-api.js?v=04-pages-77';
import {renderCatalogDirectory,renderCatalogRecord} from './catalog-view.js?v=04-pages-77';
const params=new URLSearchParams(location.search),records=demoRecords();
const gid=params.get('gid'), record=records.find(x=>String(x.gid)===gid);
const html=gid
 ?(record?renderCatalogRecord(record,record,params,'pages-demo'):'<!doctype html><html lang="vi"><head><meta charset="utf-8"></head><body><main><p>Không có bảng giá mẫu này.</p><a href="./catalog.html">← Danh mục khách sạn</a></main></body></html>')
 :renderCatalogDirectory(records,params);
const banner='<div style="padding:7px 12px;background:#fff0cb;color:#543808;text-align:center;font:600 13px system-ui">v0.4 Pages · Dữ liệu minh họa, không dùng để báo khách. <a href="https://times-quy-phong-demo.book-timestravel.chatgpt.site/">Mở Cổng CTV để xem giá thật</a></div>';
document.open();document.write(html.replace('<head>','<head><meta name="robots" content="noindex">').replace(/<body([^>]*)>/,'<body$1>'+banner));document.close();
if(location.hash){let id=location.hash.slice(1);document.getElementById(id)?.scrollIntoView();}
