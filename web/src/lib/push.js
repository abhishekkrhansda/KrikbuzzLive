/**
 * Browser side of wicket push notifications.
 *
 * Returns a plain result object rather than throwing, so the UI can report the
 * reason a fan cannot subscribe. Web Push requires a secure context: https or
 * localhost. A LAN address such as 192.168.x.x is refused by the browser, and
 * that failure is reported here as unsupported.
 */
const urlBase64ToUint8Array=base64=>{
 const padding='='.repeat((4-base64.length%4)%4);
 const raw=atob((base64+padding).replace(/-/g,'+').replace(/_/g,'/'));
 return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
};

export const pushSupported=()=>
 typeof window!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window;

export async function subscribeToWickets(token,matchId){
 if(!pushSupported())return{ok:false,reason:'This browser does not support push notifications.'};
 if(!window.isSecureContext)return{ok:false,reason:'Notifications need a secure connection (https or localhost).'};
 try{
  const keyResponse=await fetch('/api/push/public-key');
  const {key,enabled}=await keyResponse.json();
  if(!enabled||!key)return{ok:false,reason:'Push notifications are not configured on this server.'};

  const permission=await Notification.requestPermission();
  if(permission!=='granted')return{ok:false,reason:'Notification permission was not granted.'};

  const registration=await navigator.serviceWorker.ready;
  const existing=await registration.pushManager.getSubscription();
  const subscription=existing||await registration.pushManager.subscribe({
   userVisibleOnly:true,
   applicationServerKey:urlBase64ToUint8Array(key)
  });

  const body=subscription.toJSON();
  const response=await fetch('/api/push/subscribe',{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
   body:JSON.stringify({endpoint:body.endpoint,keys:body.keys,matchId:matchId||null})
  });
  if(!response.ok)return{ok:false,reason:'The server rejected the subscription.'};
  return{ok:true};
 }catch(error){
  return{ok:false,reason:error.message||'Could not enable notifications.'};
 }
}

export async function unsubscribeFromWickets(token){
 if(!pushSupported())return{ok:false,reason:'Not supported in this browser.'};
 try{
  const registration=await navigator.serviceWorker.ready;
  const subscription=await registration.pushManager.getSubscription();
  if(!subscription)return{ok:true};
  const {endpoint}=subscription;
  await subscription.unsubscribe();
  await fetch('/api/push/unsubscribe',{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
   body:JSON.stringify({endpoint})
  });
  return{ok:true};
 }catch(error){
  return{ok:false,reason:error.message||'Could not disable notifications.'};
 }
}
