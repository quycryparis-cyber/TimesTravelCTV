const APP_ROOT=new URL('../',import.meta.url);
const APP_VERSION='6.11.98';
const dismissedKey='ctv-pwa-install-pill-dismissed-until';
const DISMISS_TTL_MS=14*24*3600*1000;
const ios=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
const android=/Android/i.test(navigator.userAgent);
let standalone=false;
try{standalone=Boolean(window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone===true);}catch{}
let dismissed=false, installed=standalone, deferredPrompt=null, banner=null, tip=null, install=null;
try{
  const until=Number(localStorage.getItem(dismissedKey)||0);
  dismissed=Number.isFinite(until)&&until>Date.now();
}catch{}

function element(name, text, className) {
  const el=document.createElement(name);
  if(text)el.textContent=text;
  if(className)el.className=className;
  return el;
}
async function triggerNativeInstall(){
  const eligible=deferredPrompt;
  if(!eligible)return false;
  deferredPrompt=null;
  try{
    await eligible.prompt();
    const res=await eligible.userChoice;
    if(res?.outcome==='accepted'){
      installed=true;
      banner?.remove();banner=null;
      syncInstallButtons();
      const dlg=document.getElementById('tt-install-guide');
      if(dlg?.open)dlg.close();
      return true;
    }
  }catch(_){}
  syncInstallButtons();
  return false;
}
function syncInstallButtons(){
  const nativeBtn=document.getElementById('tt-guide-native-install');
  if(nativeBtn)nativeBtn.hidden=!deferredPrompt||installed;
  const gateBtn=document.getElementById('gate-install-btn');
  if(gateBtn&&installed){
    const title=gateBtn.querySelector('strong');
    if(title)title.textContent='Đã cài App Times Travel trên thiết bị';
  }
}
function openInstallGuide(){
  const dlg=document.getElementById('tt-install-guide');
  if(!dlg)return;
  const linkEl=document.getElementById('tt-app-link-text');
  if(linkEl&&/^https?:/i.test(location.origin))linkEl.textContent=APP_ROOT.href;
  syncInstallButtons();
  if(!dlg.open)dlg.showModal();
}
function wireInstallUi(){
  const gateBtn=document.getElementById('gate-install-btn');
  const mastBtn=document.getElementById('mast-install-btn');
  const nativeBtn=document.getElementById('tt-guide-native-install');
  const copyBtn=document.getElementById('tt-copy-app-link');
  const copyStatus=document.getElementById('tt-copy-link-status');
  const handleInstallClick=async()=>{
    if(deferredPrompt){
      const ok=await triggerNativeInstall();
      if(ok)return;
    }
    openInstallGuide();
  };
  if(gateBtn)gateBtn.addEventListener('click',handleInstallClick);
  if(mastBtn)mastBtn.addEventListener('click',handleInstallClick);
  if(nativeBtn)nativeBtn.addEventListener('click',async()=>{
    nativeBtn.disabled=true;
    await triggerNativeInstall();
    nativeBtn.disabled=false;
  });
  if(copyBtn)copyBtn.addEventListener('click',async()=>{
    const url=document.getElementById('tt-app-link-text')?.textContent?.trim()||APP_ROOT.href;
    try{
      await navigator.clipboard.writeText(url);
      if(copyStatus)copyStatus.textContent='Đã sao chép link App! Mở Safari (iPhone) hoặc Chrome (Android) và dán để cài.';
    }catch(_){
      if(copyStatus)copyStatus.textContent='Hãy bôi đen link phía trên và sao chép: '+url;
    }
  });
  syncInstallButtons();
}
function showBanner() {
  if(dismissed||installed||(!ios&&!android&&!deferredPrompt)||!document.body)return;
  if(banner) {
    if(deferredPrompt&&install)install.textContent='Cài App';
    return;
  }
  banner=element('aside',null,'ctv-install-pill');
  banner.setAttribute('aria-label','Cài ứng dụng Times CTV');
  install=element('button','Cài App','ctv-install-pill-btn');
  install.type='button';
  const close=element('button','×','ctv-install-pill-close');
  close.type='button';
  close.setAttribute('aria-label','Ẩn gợi ý cài ứng dụng 14 ngày');
  banner.append(install,close);
  document.body.append(banner);
  close.addEventListener('click',()=>{
    dismissed=true;
    banner.remove();banner=null;
    try{localStorage.setItem(dismissedKey,String(Date.now()+DISMISS_TTL_MS));}catch{}
  });
  install.addEventListener('click',async ()=>{
    if(deferredPrompt){
      install.disabled=true;
      const ok=await triggerNativeInstall();
      if(ok||!banner)return;
      install.disabled=false;
    }
    openInstallGuide();
  });
}
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();
  deferredPrompt=event;
  syncInstallButtons();
  showBanner();
});
window.addEventListener('appinstalled',()=>{
  installed=true;deferredPrompt=null;
  banner?.remove();banner=null;
  syncInstallButtons();
});
/* ===== Forced Version Sync (v6.8.19: 2-button draft-preserving update modal + offline guard + minimized corner bar) ===== */
let forceUpdateShown=false;
let forceUpdateMinimized=false;
let activeForceUpdateVersion='';
let forceUpdateKeydownHandler=null;
let prevBodyOverflowBeforeUpdate='';
let pwaDraftBridgeCache=globalThis.__TT_PWA_DRAFT_BRIDGE__||null;

async function ensurePwaDraftBridge(){
  if(pwaDraftBridgeCache)return pwaDraftBridgeCache;
  if(globalThis.__TT_PWA_DRAFT_BRIDGE__){
    pwaDraftBridgeCache=globalThis.__TT_PWA_DRAFT_BRIDGE__;
    return pwaDraftBridgeCache;
  }
  try{
    const mod=await import('../src/utils/PwaDraftBridge.js');
    pwaDraftBridgeCache=mod?.default||mod||globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
  }catch(_){
    pwaDraftBridgeCache=globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
  }
  return pwaDraftBridgeCache;
}
ensurePwaDraftBridge().catch(()=>{});

function ensureForceUpdateStyles(){
  if(typeof document==='undefined'||!document.head)return;
  if(document.getElementById('tt-pwa-update-v6819-style'))return;
  const st=document.createElement('style');
  st.id='tt-pwa-update-v6819-style';
  st.textContent=[
    '.tt-force-update-box{width:min(420px,100%)!important;text-align:left!important;gap:.82rem!important;}',
    '.tt-force-update-title{text-align:left!important;}',
    '.tt-force-update-desc{margin:0;font:500 .88rem/1.45 "Be Vietnam Pro",system-ui,sans-serif;color:#334155;}',
    '.tt-force-update-warn{margin:0;padding:.72rem .85rem;border-radius:.65rem;background:#FEF3C7;border:1px solid #F59E0B;color:#78350F;font:500 .83rem/1.42 "Be Vietnam Pro",system-ui,sans-serif;}',
    '.tt-force-update-warn ul{margin:.35rem 0 0 1.1rem;padding:0;display:grid;gap:.25rem;}',
    '.tt-force-update-status{margin:0;padding:.65rem .8rem;border-radius:.6rem;background:#FEE2E2;border:1px solid #EF4444;color:#991B1B;font:600 .82rem/1.4 "Be Vietnam Pro",system-ui,sans-serif;}',
    '.tt-force-update-actions{display:grid;gap:.55rem;margin-top:.15rem;}',
    '.tt-force-update-stay-btn{border:1.5px solid #CBD5E1;border-radius:.65rem;padding:.72rem 1rem;background:#FFFFFF;color:#133C31;font:700 .9rem/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer;}',
    '.tt-force-update-stay-btn:hover{background:#F1F5F9;border-color:#94A3B8;}',
    '.tt-update-mini-bar{position:fixed;right:14px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:99998;display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;max-width:min(380px,calc(100vw - 24px));padding:.55rem .75rem;border-radius:.8rem;background:#133C31;color:#FFFFFF;box-shadow:0 12px 28px rgba(13,43,35,.36);border:1px solid rgba(255,255,255,.2);font:600 .82rem/1.35 "Be Vietnam Pro",system-ui,sans-serif;}',
    '.tt-update-mini-text{flex:1 1 140px;min-width:0;}',
    '.tt-update-mini-err{flex:1 0 100%;font-size:.76rem;color:#FDE68A;margin-top:.15rem;}',
    '.tt-update-mini-btn{border:0;border-radius:.5rem;padding:.42rem .78rem;background:#A65E42;color:#FFFFFF;font:700 .8rem/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer;white-space:nowrap;}',
    '.tt-update-mini-btn:disabled{opacity:.7;cursor:wait;}',
    '@media(max-width:720px){.tt-update-mini-bar{bottom:calc(70px + env(safe-area-inset-bottom,0px));right:10px;left:10px;max-width:none;}}'
  ].join('');
  document.head.appendChild(st);
}

function inspectDomUpdateFallback(){
  let storageWritable=true;
  try{
    const probe='__tt_pwa_probe_ui__';
    localStorage.setItem(probe,'1');
    localStorage.removeItem(probe);
  }catch(_){storageWritable=false;}
  const unrecoverableReasons=[];
  if(!storageWritable){
    unrecoverableReasons.push('Trình duyệt đang chặn lưu tạm (chế độ riêng tư hoặc hết bộ nhớ) — dữ liệu chưa lưu sẽ không khôi phục được sau khi tải lại.');
  }
  let hasFiles=false;
  try{
    const fileInputs=document.querySelectorAll('input[type="file"]');
    for(const inp of fileInputs){
      if(inp?.files&&inp.files.length>0){hasFiles=true;break;}
    }
  }catch(_){}
  if(hasFiles){
    unrecoverableReasons.push('Tệp chứng từ/ảnh đính kèm chưa tải lên không thể lưu tạm qua lần cập nhật — vui lòng lưu trước hoặc chọn lại sau khi cập nhật.');
  }
  return {
    hasUnsavedWork:hasFiles,
    dirtyProviders:hasFiles?['dom_files']:[],
    storageWritable,
    canRecoverSafely:storageWritable&&unrecoverableReasons.length===0,
    unrecoverableReasons
  };
}

function getCombinedUpdateInspection(bridge){
  const b=bridge||pwaDraftBridgeCache||globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
  const base=b&&typeof b.inspectUnsavedWorkBeforeUpdate==='function'
    ? b.inspectUnsavedWorkBeforeUpdate()
    : inspectDomUpdateFallback();
  const domFallback=inspectDomUpdateFallback();
  const reasons=[...(Array.isArray(base?.unrecoverableReasons)?base.unrecoverableReasons:[])];
  for(const r of domFallback.unrecoverableReasons){
    if(!reasons.includes(r))reasons.push(r);
  }
  const storageWritable=Boolean(base?.storageWritable!==false&&domFallback.storageWritable);
  return {
    hasUnsavedWork:Boolean(base?.hasUnsavedWork||domFallback.hasUnsavedWork),
    dirtyProviders:Array.isArray(base?.dirtyProviders)?base.dirtyProviders:[],
    storageWritable,
    canRecoverSafely:storageWritable&&reasons.length===0,
    unrecoverableReasons:reasons
  };
}

function mirrorUnderscoreKlvTargetIfPresent(bridge){
  try{
    const raw=sessionStorage.getItem('tt_klv_pending_target_v1');
    if(!raw)return;
    const parsed=JSON.parse(raw);
    if(!parsed||parsed.path!=='/KLV')return;
    const b=bridge||pwaDraftBridgeCache||globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
    const uid=b?.getActiveDraftScope?.()?.uid||'anon';
    if(b&&typeof b.saveKlvPendingTargetMirror==='function'){
      b.saveKlvPendingTargetMirror(parsed,{uid});
    }
  }catch(_){}
}

async function performHardUpdate(targetVersion,opts={}){
  const bridge=opts.bridge||await ensurePwaDraftBridge();
  const versionUrl=opts.versionUrl||new URL('version.json',APP_ROOT).href;
  let onlineCheck={ok:true,reason:'ONLINE'};
  if(bridge&&typeof bridge.verifyOnlineBeforeHardUpdate==='function'){
    onlineCheck=await bridge.verifyOnlineBeforeHardUpdate({
      versionUrl,
      fetcher:opts.fetcher||globalThis.fetch,
      navigatorObj:opts.navigatorObj||globalThis.navigator,
      timeoutMs:opts.timeoutMs||4000
    });
  }else if(globalThis.navigator&&globalThis.navigator.onLine===false){
    onlineCheck={ok:false,reason:'OFFLINE',message:'Thiết bị đang mất kết nối mạng. Hệ thống giữ nguyên màn hình và dữ liệu bạn đang nhập.'};
  }
  if(!onlineCheck.ok){
    return {
      ok:false,
      aborted:true,
      reason:onlineCheck.reason||'OFFLINE',
      message:onlineCheck.message||'Mất kết nối mạng trước khi tải lại. Hệ thống giữ nguyên màn hình và dữ liệu đang nhập.'
    };
  }

  let snapshotResult=null;
  try{
    mirrorUnderscoreKlvTargetIfPresent(bridge);
    if(bridge&&typeof bridge.capturePwaUpdateSnapshot==='function'){
      snapshotResult=bridge.capturePwaUpdateSnapshot({
        routeState:{
          pathname:String(location.pathname||'/'),
          search:String(location.search||''),
          hash:String(location.hash||'')
        }
      });
    }
  }catch(_){}

  const navObj=opts.navigatorObj||globalThis.navigator;
  try{
    if(navObj&&'serviceWorker' in navObj&&typeof navObj.serviceWorker?.getRegistrations==='function'){
      const regs=await navObj.serviceWorker.getRegistrations();
      await Promise.all(regs.map(async r=>{
        try{
          const activeSub=typeof r?.pushManager?.getSubscription==='function'
            ? await r.pushManager.getSubscription().catch(()=>null)
            : null;
          if(activeSub){
            // Preserve Web Push subscription on installed PWAs (Desktop/Android/iOS): update in-place instead of unregistering!
            if(typeof r.update==='function')await r.update().catch(()=>{});
            return;
          }
        }catch(_){}
        await r.unregister?.().catch(()=>{});
      }));
    }
  }catch(_){}
  const cachesObj=opts.cachesObj||(typeof caches!=='undefined'?caches:null);
  try{
    if(cachesObj&&typeof cachesObj.keys==='function'){
      const keys=await cachesObj.keys();
      await Promise.all(keys.map(k=>cachesObj.delete(k).catch(()=>{})));
    }
  }catch(_){}
  try{
    const currentHref=String(opts.currentHref||location.href);
    const nextUrl=new URL(currentHref);
    nextUrl.searchParams.set('v','v'+(targetVersion||APP_VERSION||'4.0'));
    nextUrl.searchParams.set('_u',String(Date.now()));
    if(typeof opts.navigate==='function'){
      opts.navigate(nextUrl.href);
    }else{
      location.replace(nextUrl.href);
    }
    return {ok:true,nextUrl:nextUrl.href,snapshot:snapshotResult};
  }catch(_){
    if(typeof opts.navigate==='function'){
      opts.navigate(String(opts.currentHref||location.href));
    }else{
      location.reload();
    }
    return {ok:true,nextUrl:String(opts.currentHref||location.href),snapshot:snapshotResult};
  }
}

function removeForceUpdateModalOnly(){
  const overlay=document.getElementById('tt-force-update-overlay');
  if(overlay)overlay.remove();
  if(forceUpdateKeydownHandler){
    window.removeEventListener('keydown',forceUpdateKeydownHandler,true);
    forceUpdateKeydownHandler=null;
  }
  if(document.body){
    document.body.style.overflow=prevBodyOverflowBeforeUpdate;
  }
}

function renderMinimizedUpdateBar(targetVersion,opts={}){
  if(!document.body)return null;
  ensureForceUpdateStyles();
  const prev=document.getElementById('tt-update-mini-bar');
  if(prev)prev.remove();
  forceUpdateMinimized=true;
  const bar=element('aside',null,'tt-update-mini-bar');
  bar.id='tt-update-mini-bar';
  bar.setAttribute('role','status');
  bar.setAttribute('aria-live','polite');
  bar.setAttribute('data-pwa-update-mini-bar','true');
  const txt=element('span','Đã có phiên bản mới'+(targetVersion?' (v'+targetVersion+')':'')+' · Lưu xong bấm cập nhật','tt-update-mini-text');
  const updateBtn=element('button','Cập nhật ngay','tt-update-mini-btn');
  updateBtn.type='button';
  updateBtn.setAttribute('data-pwa-mini-update','true');
  const errEl=element('div',null,'tt-update-mini-err');
  errEl.hidden=true;
  updateBtn.addEventListener('click',async()=>{
    const inspection=getCombinedUpdateInspection(opts.bridge);
    if(!inspection.canRecoverSafely&&!opts.skipPreWarningOnMini){
      bar.remove();
      forceUpdateMinimized=false;
      forceUpdateShown=false;
      showForceUpdateModal(targetVersion,opts);
      return;
    }
    updateBtn.disabled=true;
    updateBtn.textContent='Đang kiểm tra…';
    errEl.hidden=true;
    const res=await performHardUpdate(targetVersion,opts);
    if(res&&res.aborted){
      updateBtn.disabled=false;
      updateBtn.textContent='Cập nhật ngay';
      errEl.textContent=res.message||'Mất kết nối mạng. Dữ liệu đang nhập vẫn được giữ nguyên.';
      errEl.hidden=false;
    }
  });
  bar.append(txt,updateBtn,errEl);
  document.body.append(bar);
  return bar;
}

function minimizeForceUpdateModal(targetVersion,opts={}){
  removeForceUpdateModalOnly();
  return renderMinimizedUpdateBar(targetVersion||activeForceUpdateVersion,opts);
}

function showForceUpdateModal(targetVersion,opts={}){
  if((forceUpdateShown&&document.getElementById('tt-force-update-overlay'))||!document.body)return null;
  ensureForceUpdateStyles();
  const existingMini=document.getElementById('tt-update-mini-bar');
  if(existingMini)existingMini.remove();
  forceUpdateShown=true;
  forceUpdateMinimized=false;
  activeForceUpdateVersion=String(targetVersion||'').trim();

  const inspection=getCombinedUpdateInspection(opts.bridge);
  const overlay=element('div',null,'tt-force-update-overlay');
  overlay.id='tt-force-update-overlay';
  overlay.setAttribute('role','alertdialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','tt-force-update-title');
  overlay.setAttribute('data-has-unsaved-work',inspection.hasUnsavedWork?'1':'0');
  overlay.setAttribute('data-can-recover-safely',inspection.canRecoverSafely?'1':'0');

  const box=element('div',null,'tt-force-update-box');
  const title=element('h2','Đã có phiên bản mới'+(activeForceUpdateVersion?' (v'+activeForceUpdateVersion+')':''),'tt-force-update-title');
  title.id='tt-force-update-title';

  const descText=inspection.hasUnsavedWork
    ? (inspection.canRecoverSafely
      ? 'Bạn đang nhập dở dữ liệu. Hệ thống sẽ lưu tạm màn hình và bản nháp hiện tại (hiệu lực 30 phút) để tiếp tục ngay sau khi cập nhật.'
      : 'Bạn đang có dữ liệu chưa lưu. Hãy xem cảnh báo bên dưới trước khi tải lại hoặc chọn "Ở lại để lưu".')
    : 'Cập nhật ngay để dùng bản mới nhất và quay lại đúng màn hình hiện tại.';
  const desc=element('p',descText,'tt-force-update-desc');
  box.append(title,desc);

  if(!inspection.canRecoverSafely&&inspection.unrecoverableReasons.length>0){
    const warn=element('div',null,'tt-force-update-warn');
    warn.setAttribute('role','alert');
    warn.setAttribute('data-pwa-update-warning','true');
    const warnHead=element('strong','Lưu ý phần không thể lưu tạm trước khi tải lại:');
    const ul=element('ul');
    for(const reason of inspection.unrecoverableReasons){
      ul.append(element('li',reason));
    }
    warn.append(warnHead,ul);
    box.append(warn);
  }

  const statusBox=element('div',null,'tt-force-update-status');
  statusBox.setAttribute('role','alert');
  statusBox.setAttribute('data-pwa-update-status','true');
  statusBox.hidden=true;
  box.append(statusBox);

  const actions=element('div',null,'tt-force-update-actions');
  const primaryLabel=inspection.hasUnsavedWork
    ? (inspection.storageWritable?'Cập nhật ngay (giữ phần đang làm)':'Vẫn cập nhật ngay')
    : 'Cập nhật ngay';
  const btn=element('button',primaryLabel,'tt-force-update-btn');
  btn.type='button';
  btn.setAttribute('data-pwa-update-now','true');

  const stayBtn=element('button','Ở lại để lưu','tt-force-update-stay-btn');
  stayBtn.type='button';
  stayBtn.setAttribute('data-pwa-stay-btn','true');

  btn.addEventListener('click',async()=>{
    btn.disabled=true;
    stayBtn.disabled=true;
    btn.textContent='Đang kiểm tra kết nối & lưu tạm…';
    statusBox.hidden=true;
    const res=await performHardUpdate(activeForceUpdateVersion,opts);
    if(res&&res.aborted){
      btn.disabled=false;
      stayBtn.disabled=false;
      btn.textContent=primaryLabel;
      statusBox.textContent=res.message||'Mất kết nối mạng trước khi tải lại. Hệ thống giữ nguyên màn hình và dữ liệu đang nhập.';
      statusBox.hidden=false;
    }
  });

  stayBtn.addEventListener('click',()=>{
    minimizeForceUpdateModal(activeForceUpdateVersion,opts);
  });

  actions.append(btn,stayBtn);
  box.append(actions);
  overlay.append(box);
  document.body.append(overlay);
  prevBodyOverflowBeforeUpdate=document.body.style.overflow||'';
  document.body.style.overflow='hidden';

  if(forceUpdateKeydownHandler){
    window.removeEventListener('keydown',forceUpdateKeydownHandler,true);
  }
  forceUpdateKeydownHandler=ev=>{
    if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();}
  };
  window.addEventListener('keydown',forceUpdateKeydownHandler,true);
  return overlay;
}

if(typeof globalThis!=='undefined'){
  globalThis.__TT_PWA_UPDATE_API__={
    showForceUpdateModal,
    performHardUpdate,
    minimizeForceUpdateModal,
    resetForTest:()=>{
      removeForceUpdateModalOnly();
      const mini=document.getElementById('tt-update-mini-bar');
      if(mini)mini.remove();
      forceUpdateShown=false;
      forceUpdateMinimized=false;
      activeForceUpdateVersion='';
    },
    getState:()=>({forceUpdateShown,forceUpdateMinimized,activeForceUpdateVersion})
  };
}
export { performHardUpdate, showForceUpdateModal, minimizeForceUpdateModal, renderVersionBadge };
let versionCheckInFlight=false;
async function checkAppVersion(){
  if(versionCheckInFlight||forceUpdateShown||!/^https?:/i.test(location.protocol))return;
  versionCheckInFlight=true;
  try{
    const url=new URL('version.json',APP_ROOT);
    url.searchParams.set('t',String(Date.now()));
    const res=await fetch(url.href,{method:'GET',cache:'no-store',credentials:'omit'});
    if(res.ok){
      const data=await res.json();
      const remote=String(data?.version||'').trim();
      if(remote&&remote!==APP_VERSION){
        showForceUpdateModal(remote);
      }
    }
  }catch(_){}
  finally{versionCheckInFlight=false;}
}
function renderVersionBadge(){
  if(typeof document==='undefined')return;
  // v6.11.98 (Item #17): Remove floating bottom-left badge completely; render version inside Menu drawer slot only.
  const staleBadge=document.getElementById('tt-app-version-badge');
  if(staleBadge)staleBadge.remove();
  const label='Phiên bản v'+APP_VERSION;
  const slots=new Set();
  const drawerSlot=document.getElementById('tt-drawer-version');
  if(drawerSlot)slots.add(drawerSlot);
  if(typeof document.querySelectorAll==='function'){
    for(const node of document.querySelectorAll('[data-app-version-slot]')){
      if(node)slots.add(node);
    }
  }
  for(const slot of slots){
    slot.textContent=label;
    slot.setAttribute('data-app-version',APP_VERSION);
    slot.setAttribute('aria-label','Phiên bản hệ thống v'+APP_VERSION);
  }
}
const onReady=()=>{renderVersionBadge();wireInstallUi();showBanner();checkAppVersion();};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',onReady,{once:true});
else onReady();
window.addEventListener('pageshow',()=>{checkAppVersion();});
window.addEventListener('online',()=>{checkAppVersion();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkAppVersion();});
const versionCheckTimer=setInterval(()=>{if(typeof document!=='undefined'&&document.visibilityState==='visible')checkAppVersion();},180000);
if(versionCheckTimer&&typeof versionCheckTimer.unref==='function')versionCheckTimer.unref();
if('serviceWorker' in navigator&&window.isSecureContext){
  // v4.10: Never auto-reload mid-session on controllerchange when user switches apps/tabs;
  // version updates are handled strictly via the 1-button "Cập nhật ngay" modal from version.json!
  let lastSwCheck=Date.now();
  navigator.serviceWorker.register(new URL('sw.js',APP_ROOT),{scope:APP_ROOT.pathname}).then(reg=>{
    document.addEventListener('visibilitychange',()=>{
      if(document.visibilityState==='visible'&&Date.now()-lastSwCheck>300000){
        lastSwCheck=Date.now();
        reg.update().catch(()=>{});
      }
    });
  }).catch(()=>{
    // Browsing on old browsers or blocked PWA storage remains possible.
  });
}
