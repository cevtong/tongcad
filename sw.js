/* Uretilen dosya. Her surum butun dosyalariyla birlikte iner; hepsi inince eskisinin yerine gecer. */
const V='tongcad-3ad9ff897ef8',FILES=["./", "cad.js", "libredwg.js", "libredwg.wasm", "manifest.webmanifest", "simge-192.png", "simge-512.png", "simge-48.png", "simge-tel-180.png", "simge-tel-512.png", "fonts.css", "inter.woff2", "inter-ext.woff2", "tight.woff2", "tight-ext.woff2"];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'no-cache'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('tongcad-')&&n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
 e.respondWith(caches.open(V).then(c=>c.match(e.request.mode==='navigate'?'./':e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)))});
