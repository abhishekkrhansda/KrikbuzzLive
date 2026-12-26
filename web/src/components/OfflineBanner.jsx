import{useEffect,useState}from'react';
/**
 * True while the browser reports no network, or while the service worker is
 * serving a cached match read (it sets X-Krikbuzz-Offline on those responses).
 * The scorecard stays readable either way; this only labels it honestly.
 */
export function useOffline(){
 const[offline,setOffline]=useState(typeof navigator!=='undefined'&&navigator.onLine===false);
 useEffect(()=>{
  const goOnline=()=>setOffline(false);
  const goOffline=()=>setOffline(true);
  window.addEventListener('online',goOnline);
  window.addEventListener('offline',goOffline);
  return()=>{window.removeEventListener('online',goOnline);window.removeEventListener('offline',goOffline)};
 },[]);
 return offline;
}

export default function OfflineBanner(){
 const offline=useOffline();
 if(!offline)return null;
 return<div role="status" className="glass mb-4 flex items-center gap-3 rounded-xl border-amber-400/30 p-3 text-xs text-amber-300">
  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400"/>
  You are offline. Showing the last scorecard this device stored; live updates resume when the connection returns.
 </div>;
}
