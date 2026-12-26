import{useEffect,useState}from'react';
import{Bell,BellOff,LoaderCircle}from'lucide-react';
import{useAuth}from'../main';
import{pushSupported,subscribeToWickets,unsubscribeFromWickets}from'../lib/push';

/**
 * Wicket alerts.
 *
 * Reports the reason it cannot enable rather than failing silently: an
 * unsupported browser and a non-secure connection are the two conditions that
 * actually stop a fan, and without a message the toggle would be
 * indistinguishable from a button that does nothing.
 *
 * Hidden entirely when the feature is unavailable, so it never offers something
 * the browser will refuse.
 */
export default function WicketAlerts({matchId}){
 const{user}=useAuth();
 const[state,setState]=useState('idle');
 const[message,setMessage]=useState('');

 useEffect(()=>{
  if(!user||!pushSupported())return;
  let cancelled=false;
  (async()=>{
   try{
    const registration=await navigator.serviceWorker.ready;
    const existing=await registration.pushManager.getSubscription();
    if(!cancelled&&existing)setState('on');
   }catch{}
  })();
  return()=>{cancelled=true};
 },[user]);

 if(!user||!pushSupported())return null;

 const toggle=async()=>{
  setState('working');setMessage('');
  const token=localStorage.getItem('kb_token');
  // Subscribe with no match. The demo starts a fresh match every few minutes, so
  // pinning a subscription to one match orphans it as soon as that match ends —
  // the row remains, notifyWicket matches nothing, and alerts silently stop.
  // The matchId prop is kept for display context but not used as a filter.
  const result=state==='on'?await unsubscribeFromWickets(token):await subscribeToWickets(token,null);
  if(result.ok){setState(state==='on'?'idle':'on')}
  else{setState('error');setMessage(result.reason||'Could not change alert settings.')}
 };

 return<div className="flex flex-col gap-2">
  <button
   type="button"
   onClick={toggle}
   disabled={state==='working'}
   aria-pressed={state==='on'}
   className={`btn border ${state==='on'?'border-mint/40 text-mint':'border-slate-700 text-slate-300'} hover:border-mint disabled:opacity-50`}>
   {state==='working'?<LoaderCircle size={16} className="animate-spin"/>:state==='on'?<Bell size={16}/>:<BellOff size={16}/>}
   {state==='working'?'Please wait…':state==='on'?'Wicket alerts on':'Wicket alerts off'}
  </button>
  {message&&<p role="alert" className="text-xs text-amber-300">{message}</p>}
 </div>;
}
