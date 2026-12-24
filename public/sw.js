self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url),page=e.request.mode==='navigate';
  if(e.request.method!=='GET'||u.origin!==location.origin||!(page||u.pathname==='/socket.io/socket.io.js'))return;
  const key=page?'/':u.pathname;
  e.respondWith((async()=>{
    const c=await caches.open('dd2'),old=await c.match(key);
    const net=fetch(e.request).then(r=>{if(r.ok&&(r.headers.get('x-doodle')||/javascript/.test(r.headers.get('content-type')))){c.put(key,r.clone());return r}return old||r});
    if(!old)return net;
    return Promise.race([net.catch(()=>old),new Promise(res=>setTimeout(()=>res(old),3000))]);
  })());
});
