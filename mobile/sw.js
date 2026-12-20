const prefix="family-mobile-"+self.registration.scope;
const version=prefix+"-v3";
const files=["./app.js","./concepts.js","./documents.js","./batch.js","./vendor/fflate.js","./","./index.html","./homework.html","./knowledge.html","./homework.webmanifest","./knowledge.webmanifest"];
const resources=new Set(files.map(file=>new URL(file,self.registration.scope).pathname));
const models=new Set(["tesseract.min.js","worker.min.js","tesseract-core-lstm.wasm.js","chi_sim.traineddata.gz"].map(f=>new URL("./ocr/"+f,self.registration.scope).pathname));
for(const name of ["pdf.min.mjs","pdf.worker.min.mjs"])models.add(new URL("./vendor/"+name,self.registration.scope).pathname);
self.addEventListener("install",e=>e.waitUntil(caches.open(version).then(c=>c.addAll(files))));
self.addEventListener("message",event=>{
 if(event.data!=="prepare"||!event.ports[0])return;
 event.waitUntil((async()=>{
  try{
   const cache=await caches.open(version);
   for(const path of models){
    if(!await cache.match(path))await cache.add(path);
   }
   event.ports[0].postMessage(true);
  }catch(e){event.ports[0].postMessage(false)}
 })());
});
self.addEventListener("activate",e=>e.waitUntil((async()=>{
 for(const key of await caches.keys()){
  if(!key.startsWith(prefix+"-")||key===version)continue;
  if(key===prefix+"-v2"){
   const old=await caches.open(key);
   const next=await caches.open(version);
   for(const path of models){
    const response=await old.match(path);
    if(response)try{await next.put(path,response)}catch(e){}
   }
  }
  await caches.delete(key);
 }
 await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=="GET"||url.origin!==self.location.origin)return;
 if(!resources.has(url.pathname)&&!models.has(url.pathname))return;
 event.respondWith((async()=>{
  const cache=await caches.open(version);
  const cached=await cache.match(event.request,{ignoreSearch:true});
  if(cached)return cached;
  const response=await fetch(event.request);
  if(response.ok&&models.has(url.pathname)){
   try{await cache.put(event.request,response.clone())}catch(e){}
  }
  return response;
 })());
});
