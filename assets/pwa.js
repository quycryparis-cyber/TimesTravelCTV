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
    const eligible=deferredPrompt;
    if(eligible) {
      deferredPrompt=null;
      install.disabled=true;
      try {
        await eligible.prompt();
        if((await eligible.userChoice)?.outcome==='accepted'){installed=true;banner?.remove();banner=null;return;}
      } catch(_) {/* Show device instructions when native prompt is unavailable. */}
      if(!banner)return;
      install.disabled=false;
      install.textContent='Cách cài';
    }
    tip.textContent=ios?'1. Trong Safari, bấm nút Chia sẻ. 2. Chọn “Thêm vào MH chính”, rồi bấm “Thêm”.':
      'Trong Chrome, mở menu ⋮ và chọn “Cài đặt ứng dụng” hoặc “Thêm vào màn hình chính”.';
    tip.hidden=!tip.hidden;
    install.setAttribute('aria-expanded',String(!tip.hidden));
  });
}
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();
  deferredPrompt=event;
  showBanner();
});
window.addEventListener('appinstalled',()=>{
  installed=true;deferredPrompt=null;
  banner?.remove();banner=null;
});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',showBanner,{once:true});
else showBanner();
if('serviceWorker' in navigator&&window.isSecureContext){
  navigator.serviceWorker.register(new URL('sw.js',APP_ROOT),{scope:APP_ROOT.pathname}).catch(()=>{
    // Browsing on old browsers or blocked PWA storage remains possible.
  });
}
