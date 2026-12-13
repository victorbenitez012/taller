// Service worker de Taller de código: guarda la página, el editor del celu y Python
// para que la app se pueda instalar y ande sin señal.
// armar-web.py completa VERSION, PYV, CM y FUENTES al copiarlo a web/.
const VERSION = '942d4afee5';
const PYV = '0.26.4';
const CM = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.16/';
const FUENTES = 'https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;800&family=JetBrains+Mono:wght@400;600&display=swap';

// La página y sus archivos: se renuevan en cada versión. El nombre lleva la dirección de la app, así la
// vista previa (/preview/) y la página principal no se borran lo guardado una a la otra.
const DE_ESTA = 'taller-propio-' + self.registration.scope + '-';
const PROPIO = DE_ESTA + VERSION;
const EXTERNO = 'taller-externo';            // editor, Python y letras: no cambian, se guardan una sola vez

const ARCHIVOS = ['./', 'index.html', 'manifest.webmanifest', 'py-worker.js',
  'icono-192.png', 'icono-512.png', 'icono-maskable-512.png', 'apple-touch-icon.png'];
const PY = 'https://cdn.jsdelivr.net/pyodide/v' + PYV + '/full/';
const EXTERNOS = [
  ...['codemirror.min.css', 'addon/hint/show-hint.min.css', 'codemirror.min.js', 'mode/python/python.min.js',
      'mode/javascript/javascript.min.js', 'mode/sql/sql.min.js', 'mode/xml/xml.min.js', 'mode/jsx/jsx.min.js', 'mode/clike/clike.min.js', 'addon/hint/show-hint.min.js', 'addon/edit/matchbrackets.min.js',
      'addon/edit/closebrackets.min.js', 'addon/fold/foldgutter.min.css',
      'addon/fold/foldcode.min.js', 'addon/fold/foldgutter.min.js', 'addon/fold/indent-fold.min.js', 'addon/fold/brace-fold.min.js'].map(u => CM + u),
  ...['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'].map(u => PY + u),
  FUENTES
];
// De estos sitios se guarda todo lo que se use (Monaco en la PC, los archivos de las letras, etc.)
const SITIOS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'esm.sh', 'fonts.googleapis.com', 'fonts.gstatic.com'];

// Los CDN mandan permisos CORS: pidiéndolo así la respuesta se puede leer y no ocupa de más en el celu.
const bajar = url => fetch(url, {mode: 'cors', credentials: 'omit'});

async function guardarSiFalta(cache, url){
  try {
    if (await cache.match(url)) return;
    const r = await bajar(url);
    if (r.ok) await cache.put(url, r);
  } catch (e) { /* sin señal o el CDN falló: se guarda la primera vez que se use */ }
}

self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const propio = await caches.open(PROPIO);
    await propio.addAll(ARCHIVOS);
    const externo = await caches.open(EXTERNO);
    // Python pesa unos 10 MB: se baja una sola vez, de a un archivo, y si alguno falla no frena la instalación
    await Promise.all(EXTERNOS.map(u => guardarSiFalta(externo, u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    // Las versiones viejas de esta misma app. Las de antes no llevaban la dirección en el nombre y eran de la
    // página principal: solo ella las borra.
    const principal = !/\/preview\/$/.test(self.registration.scope);
    for (const k of await caches.keys())
      if ((k.startsWith(DE_ESTA) && k !== PROPIO) || (principal && k.startsWith('taller-propio-') && !k.includes('://'))) await caches.delete(k);
    // Si cambió la versión de Python, se borra la vieja para no ocupar lugar
    const externo = await caches.open(EXTERNO);
    for (const r of await externo.keys())
      if (r.url.includes('/pyodide/') && !r.url.startsWith(PY)) await externo.delete(r);
    await self.clients.claim();
  })());
});

// La página y sus archivos: primero la red (así llegan los cambios), y si no hay señal o tarda, lo guardado.
async function redPrimero(req){
  const cache = await caches.open(PROPIO);
  const guardado = () => cache.match(req, {ignoreSearch: true})
    .then(r => r || (req.mode === 'navigate' ? cache.match('./') : undefined));
  // no-cache: pregunta siempre si hay versión nueva, así un cambio se ve apenas se publica
  const red = fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(r => {
    if (r.ok && new URL(req.url).origin === location.origin) cache.put(req, r.clone()).catch(() => {});
    return r;
  });
  red.catch(() => {});  // si falla después de mostrar lo guardado, no pasa nada
  const espera = new Promise(ok => setTimeout(ok, 4000));
  try {
    const r = await Promise.race([red, espera.then(guardado)]);
    if (r) return r;
    return await red;
  } catch (e) {
    const r = await guardado();
    if (r) return r;
    throw e;
  }
}

// Editor, Python y letras: tienen la versión en la dirección, así que lo guardado nunca queda viejo.
async function guardadoPrimero(req){
  const cache = await caches.open(EXTERNO);
  const r = await cache.match(req.url, {ignoreVary: true});
  if (r) return r;
  let nueva;
  try { nueva = await bajar(req.url); } catch (e) { return fetch(req); }
  if (nueva.ok) cache.put(req.url, nueva.clone()).catch(() => {});
  return nueva;
}

// input() / prompt() que esperan de verdad: el worker que corre el código pide '__entrada__?id=N' de forma
// sincrónica (se queda frenado) y acá se retiene el pedido hasta que la página manda la respuesta.
const ESPERAN = new Map(), LLEGARON = new Map();
const responder = v => new Response(JSON.stringify(v), {headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});
self.addEventListener('message', ev => {
  const d = ev.data || {};
  if (d.tallerHola) { if (ev.source) ev.source.postMessage({tallerVivo: true}); return; }
  if (!d.tallerEntrada) return;
  const f = ESPERAN.get(d.id);
  if (f) { ESPERAN.delete(d.id); f(d.valor); }
  else LLEGARON.set(d.id, d.valor);   // llegó antes que el pedido: se guarda
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (/\/__entrada__$/.test(new URL(req.url).pathname)) {
    const id = new URL(req.url).searchParams.get('id');
    if (LLEGARON.has(id)) { const v = LLEGARON.get(id); LLEGARON.delete(id); ev.respondWith(responder(v)); return; }
    ev.respondWith(new Promise(listo => {
      ESPERAN.set(id, v => listo(responder(v)));
      // a los 10 minutos se suelta solo (null = sin respuesta)
      setTimeout(() => { if (ESPERAN.delete(id)) listo(responder(null)); }, 600000);
    }));
    return;
  }
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) ev.respondWith(redPrimero(req));
  else if (SITIOS.includes(u.hostname)) ev.respondWith(guardadoPrimero(req));
  // lo demás (el contador de visitas) va directo a la red, como siempre
});
