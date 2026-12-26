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
const SHELL_ASSETS=['/','/index.html','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png'];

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

/**
 * Web Push. A wicket notification arrives as JSON from the server and is shown
 * even when no tab is open.
 *
 * The tag is the important part: without it every notification shares one slot
 * and each new wicket replaces the previous one, so a fan watching the match
 * never sees them while someone who is away sees a single late one. The tag is
 * per match and per ball so consecutive wickets each appear in their own right.
 */
self.addEventListener('push',event=>{
 let payload={title:'Krikbuzz',body:'A wicket has fallen.'};
 try{
  if(event.data)payload={...payload,...event.data.json()};
 }catch{
  if(event.data)payload.body=event.data.text();
 }
 const tag=`krikbuzz-wicket-${payload.matchId||'match'}-${payload.seq||Date.now()}`;
 event.waitUntil(self.registration.showNotification(payload.title,{
  body:payload.body,
  icon:'/icons/icon-192.png',
  badge:'/icons/icon-192.png',
  tag,
  renotify:true,
  data:{url:payload.url||'/'}
 }));
});

self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const target=event.notification.data?.url||'/';
 event.waitUntil((async()=>{
  const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  // Reuse a tab already showing that match rather than opening another.
  for(const client of all){
   if(client.url.includes(target)&&'focus' in client)return client.focus();
  }
  if(all.length&&'navigate' in all[0]){
   await all[0].navigate(target);
   return all[0].focus();
  }
  return self.clients.openWindow(target);
 })());
});
