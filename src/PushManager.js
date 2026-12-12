// Device registration is opt-in and never admits a user to private data.
const DEFAULT_SDK='https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging.js';
const iosMessage='Trong Safari, bấm Chia sẻ → Thêm vào MH chính, mở Times CTV và bấm Bật thông báo.';
const ios=n=>/iPhone|iPad|iPod/.test(n?.userAgent??'')||(/Mac/.test(n?.platform??'')&&n?.maxTouchPoints>1);
export function supportPush({nav=globalThis.navigator,win=globalThis.window,notifications=globalThis.Notification}={}){
 if(ios(nav)&&!nav?.standalone&&!win?.matchMedia?.('(display-mode: standalone)')?.matches)return {ok:false,message:iosMessage};
 if(!win?.isSecureContext||!nav?.serviceWorker||!notifications?.requestPermission||!win.PushManager)return {ok:false,message:'Thiết bị hoặc trình duyệt chưa hỗ trợ thông báo web.'};
 if(notifications.permission==='denied')return {ok:false,message:'Thông báo đang bị chặn. Mở cài đặt thiết bị để cấp lại.'};
 return {ok:true,platform:ios(nav)?'ios':/Android/i.test(nav?.userAgent??'')?'android':'web'};
}
async function enableAfterPermission({firebaseApp,vapidKey,register,deviceName,nav,win,notifications,messagingSdk}){
 const supported=supportPush({nav,win,notifications});
 if(!supported.ok)return supported;
 // Request permission before awaiting any SDK/network work, within the button's user activation.
 const permission=await notifications.requestPermission();
 if(permission!=='granted')return {ok:false,message:'Chưa bật thông báo trên thiết bị.'};
 const sdk=messagingSdk??await import(DEFAULT_SDK);
 if(!await sdk.isSupported())return {ok:false,message:'Thiết bị chưa hỗ trợ Firebase Messaging.'};
 const serviceWorkerRegistration=await nav.serviceWorker.ready;
 const scope=new URL(serviceWorkerRegistration.scope);
 if(scope.origin!==win.location.origin||!win.location.pathname.startsWith(scope.pathname))throw Error('WRONG_PUSH_WORKER');
 const messaging=sdk.getMessaging(firebaseApp);
 const token=await sdk.getToken(messaging,{vapidKey,serviceWorkerRegistration});
 if(typeof token!=='string'||!token)throw Error('MISSING_PUSH_TOKEN');
 const result=await register({token,platform:supported.platform,deviceName});
 if(result?.ok!==true)throw Error('PUSH_REGISTER_FAILED');
 return {ok:true,message:'Đã bật thông báo trên thiết bị này.',token};
}
export function enablePush({firebaseApp,vapidKey,register,deviceName='Times CTV',nav=globalThis.navigator,win=globalThis.window,
 notifications=globalThis.Notification,messagingSdk}={}){
 if(!firebaseApp||typeof register!=='function'||typeof vapidKey!=='string'||!/^[a-zA-Z0-9_-]{60,160}$/.test(vapidKey))
  return Promise.resolve({ok:false,message:'Chưa cấu hình thông báo cho dự án thử.'});
 return enableAfterPermission({firebaseApp,vapidKey,register,deviceName,nav,win,notifications,messagingSdk})
  .catch(()=>({ok:false,message:'Chưa đăng ký được thiết bị. Thử lại sau.'}));
}
export async function disablePush({firebaseApp,messagingSdk}={}){
 try{if(!firebaseApp)return false;const sdk=messagingSdk??await import(DEFAULT_SDK);
  if(!await sdk.isSupported())return false;return await sdk.deleteToken(sdk.getMessaging(firebaseApp));}
 catch(_){return false;}
}
