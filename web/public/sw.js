/**
 * Krikbuzz service worker.
 *
 * Two strategies, deliberately different:
 *  - the app shell is cache-first, so the UI opens with no network at all
 *  - API reads are network-first with a cache fallback, so a dropped connection
 *    still shows the last known scorecard rather than an error
 *
 * Nothing here is authoritative: the API remains the source of truth, and a
 * cached response is only served after the network has already failed.
 */
const VERSION='krikbuzz-v1';
const SHELL=`${VERSION}-shell`;
const DATA=`${VERSION}-data`;
const SHELL_ASSETS=['/','/index.html','/manifest.webmanifest'];

self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(SHELL);
  await cache.addAll(SHELL_ASSETS).catch(()=>{});
  await self.skipWaiting();
 })());
});

self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  // Drop caches from earlier versions so a stale shell cannot linger.
  for(const key of await caches.keys()){
   if(!key.startsWith(VERSION))await caches.delete(key);
  }
  await self.clients.claim();
 })());
});

const isMatchRead=url=>url.pathname.startsWith('/api/matches');

self.addEventListener('fetch',event=>{
 const {request}=event;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin)return;

 // Navigations: serve the shell from cache when the network is gone.
 if(request.mode==='navigate'){
  event.respondWith((async()=>{
   try{
    const fresh=await fetch(request);
    const cache=await caches.open(SHELL);
    cache.put('/index.html',fresh.clone());
    return fresh;
   }catch{
    const cached=await caches.match('/index.html');
    return cached||new Response('Offline',{status:503,headers:{'Content-Type':'text/plain'}});
   }
  })());
  return;
 }

 if(isMatchRead(url)){
  event.respondWith((async()=>{
   try{
    const fresh=await fetch(request);
    // Only a successful read replaces a good snapshot.
    if(fresh.ok){
     const cache=await caches.open(DATA);
     cache.put(request,fresh.clone());
    }
    return fresh;
   }catch{
    const cached=await caches.match(request);
    if(cached){
     // Mark it so the page can show its offline badge.
     const body=await cached.text();
     return new Response(body,{status:200,headers:{'Content-Type':'application/json','X-Krikbuzz-Offline':'1'}});
    }
    return new Response(JSON.stringify({error:'You are offline and no cached scorecard is available.'}),
     {status:503,headers:{'Content-Type':'application/json'}});
   }
  })());
  return;
 }

 // Other same-origin requests: cache-first for built assets.
 event.respondWith((async()=>{
  const cached=await caches.match(request);
  if(cached)return cached;
  try{
   const fresh=await fetch(request);
   if(fresh.ok&&url.pathname.startsWith('/assets/')){
    const cache=await caches.open(SHELL);
    cache.put(request,fresh.clone());
   }
   return fresh;
  }catch{
   return new Response('',{status:503,statusText:'Offline'});
  }
 })());
});
