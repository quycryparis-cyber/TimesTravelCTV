const APP_ROOT=new URL('../',import.meta.url);
const APP_VERSION='6.8.11';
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
/* ===== Forced Version Sync (uncloseable 1-button minimal popup for installed PWA & web) ===== */
let forceUpdateShown=false;
async function performHardUpdate(targetVersion){
  try{
    if('serviceWorker' in navigator){
      const regs=await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r=>r.unregister().catch(()=>{})));
    }
  }catch(_){}
  try{
    if('caches' in window){
      const keys=await caches.keys();
      await Promise.all(keys.map(k=>caches.delete(k).catch(()=>{})));
    }
  }catch(_){}
  try{
    const nextUrl=new URL(location.href);
    nextUrl.searchParams.set('v','v'+(targetVersion||'4.0'));
    nextUrl.searchParams.set('_u',String(Date.now()));
    location.replace(nextUrl.href);
  }catch(_){
    location.reload();
  }
}
function showForceUpdateModal(targetVersion){
  if(forceUpdateShown||!document.body)return;
  forceUpdateShown=true;
  const overlay=element('div',null,'tt-force-update-overlay');
  overlay.id='tt-force-update-overlay';
  overlay.setAttribute('role','alertdialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','tt-force-update-title');
  const box=element('div',null,'tt-force-update-box');
  const title=element('h2','Đã có phiên bản mới','tt-force-update-title');
  title.id='tt-force-update-title';
  const btn=element('button','Cập nhật ngay','tt-force-update-btn');
  btn.type='button';
  btn.addEventListener('click',()=>{
    btn.disabled=true;
    btn.textContent='Đang cập nhật…';
    performHardUpdate(targetVersion);
  });
  box.append(title,btn);
  overlay.append(box);
  document.body.append(overlay);
  document.body.style.overflow='hidden';
  // Block Escape / dismissal so update is strictly mandatory
  window.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();}
  },true);
}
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
  if(!document.body||document.getElementById('tt-app-version-badge'))return;
  const badge=element('div','v'+APP_VERSION,'tt-app-version-badge');
  badge.id='tt-app-version-badge';
  badge.setAttribute('data-app-version',APP_VERSION);
  badge.setAttribute('aria-label','Phiên bản hệ thống v'+APP_VERSION);
  document.body.append(badge);
}
const onReady=()=>{renderVersionBadge();wireInstallUi();showBanner();checkAppVersion();};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',onReady,{once:true});
else onReady();
window.addEventListener('pageshow',()=>{checkAppVersion();});
window.addEventListener('online',()=>{checkAppVersion();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkAppVersion();});
setInterval(()=>{if(document.visibilityState==='visible')checkAppVersion();},180000);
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
