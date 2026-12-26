// Cache the shell only. Audio, questions, model files and API responses bypass this worker.
const cacheName='echonote-shell-1';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll(['/','/signal.svg','/manifest.webmanifest','/echo-192.png','/echo-512.png']);
  const html=await (await cache.match('/')).text();
  const files=[...html.matchAll(/(?:href|src)="(\/assets\/[^"]+\.(?:css|js))"/g)].map(m=>m[1]);
  await cache.addAll(files);
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin||event.request.method!=='GET')return;
  if(url.pathname==='/' && event.request.mode==='navigate'){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      try{
        const response=await fetch(event.request);
        if(response.ok)await cache.put('/',response.clone());
        return response;
      }catch{return await cache.match('/')||Response.error()}
    })());
  }else if(/^\/assets\/[^/]+\.(css|js)$/.test(url.pathname)||['/signal.svg','/manifest.webmanifest','/echo-192.png','/echo-512.png'].includes(url.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      const saved=await cache.match(event.request);
      if(saved)return saved;
      const response=await fetch(event.request);
      if(response.ok)await cache.put(event.request,response.clone());
      return response;
    })());
  }
});
