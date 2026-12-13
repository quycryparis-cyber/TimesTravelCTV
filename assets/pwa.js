const APP_ROOT=new URL('../',import.meta.url);
const dismissedKey='ctv-pwa-install-hint-hidden';
const ios=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
const android=/Android/i.test(navigator.userAgent);
let standalone=false;
try{standalone=Boolean(window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone===true);}catch{}
let dismissed=false, installed=standalone, deferredPrompt=null, banner=null, tip=null, install=null;
try{dismissed=localStorage.getItem(dismissedKey)==='yes';}catch{}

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
    if(deferredPrompt)install.textContent='Cài ứng dụng';
    return;
  }
  banner=element('aside',null,'ctv-install-card');
  banner.setAttribute('aria-label','Cài ứng dụng Times CTV');
  const heading=element('div',null,'ctv-install-heading');
  const copy=element('div');
  copy.append(element('strong','Cài Times CTV'),element('p','Mở nhanh từ màn hình chính.'));
  const actions=element('div',null,'ctv-install-actions');
  install=element('button',deferredPrompt?'Cài ứng dụng':'Cách cài','ctv-install-button');
  install.type='button';
  install.setAttribute('aria-controls','ctv-install-tip');
  install.setAttribute('aria-expanded','false');
  const close=element('button','Ẩn','ctv-install-dismiss');close.type='button';
  tip=element('p',null,'ctv-install-tip');
  tip.id='ctv-install-tip';tip.hidden=true;tip.setAttribute('role','status');
  actions.append(install,close);heading.append(copy,actions);banner.append(heading,tip);
  const main=document.querySelector('main');
  if(main)main.before(banner);else document.body.prepend(banner);
  close.addEventListener('click',()=>{
    dismissed=true;
    banner.remove();banner=null;
    try{localStorage.setItem(dismissedKey,'yes');}catch{}
  });
  install.addEventListener('click',async ()=>{
    if(deferredPrompt){
      install.disabled=true;
      const ok=await triggerNativeInstall();
      if(ok||!banner)return;
      install.disabled=false;
      install.textContent='Cách cài';
    }
    if(document.getElementById('tt-install-guide')){openInstallGuide();return;}
    tip.textContent=ios?'1. Trong Safari, bấm nút Chia sẻ. 2. Chọn “Thêm vào MH chính”, rồi bấm “Thêm”.':
      'Trong Chrome, mở menu ⋮ và chọn “Cài đặt ứng dụng” hoặc “Thêm vào màn hình chính”.';
    tip.hidden=!tip.hidden;
    install.setAttribute('aria-expanded',String(!tip.hidden));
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
const onReady=()=>{wireInstallUi();showBanner();};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',onReady,{once:true});
else onReady();
if('serviceWorker' in navigator&&window.isSecureContext){
  const hadController=Boolean(navigator.serviceWorker.controller);
  let swReloaded=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(!hadController||swReloaded)return;
    swReloaded=true;
    location.reload();
  });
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
