/**
 * Browser side of wicket push notifications.
 *
 * Every request goes through API_BASE, the same base the rest of the app uses.
 * A relative path such as '/api/push/public-key' resolves against the page's own
 * origin, which in production is the static host — it answers with HTML, and the
 * JSON parse then fails with "Unexpected token '<'". Locally the Vite proxy hid
 * this, because it forwarded /api to the API.
 *
 * Returns a plain result object rather than throwing, so the UI can report the
 * reason a fan cannot subscribe.
 */
import {API_BASE} from './api';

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
  const keyResponse=await fetch(`${API_BASE}/api/push/public-key`);
  // A static host answers an unknown /api path with HTML, which would throw on
  // .json(). Read the body as text and parse only if it is JSON.
  const raw=await keyResponse.text();
  let payload=null;
  try{payload=JSON.parse(raw)}catch{
   return{ok:false,reason:'The API did not respond to the push key request. Check that the API URL is configured for this deployment.'};
  }
  const {key,enabled}=payload||{};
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
  const response=await fetch(`${API_BASE}/api/push/subscribe`,{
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
  await fetch(`${API_BASE}/api/push/unsubscribe`,{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
   body:JSON.stringify({endpoint})
  });
  return{ok:true};
 }catch(error){
  return{ok:false,reason:error.message||'Could not disable notifications.'};
 }
}
