// Arranque del worker que corre el código, en la versión web.
// La página le manda primero el código del worker (WSRC) y acá se carga. Como este archivo
// es de la misma página, el service worker lo cubre: Python sale de lo guardado y anda sin señal.
// Por las dudas (un navegador que no le pase este worker al service worker), si Python no se
// puede bajar, se busca en lo guardado desde acá mismo.
const cola = [];
self.onmessage = async ev => {
  self.onmessage = e => cola.push(e);   // lo que llegue mientras se prepara, se atiende después
  try { await usarGuardado(); } catch (e) { /* sin lo guardado sigue por internet, como siempre */ }
  importScripts(URL.createObjectURL(new Blob([ev.data], {type: 'text/javascript'})));
  for (const e of cola.splice(0)) self.onmessage(e);
};

const ES_PYTHON = /^https:\/\/cdn\.jsdelivr\.net\/pyodide\//;
async function usarGuardado(){
  if (!self.caches) return;
  const buscar = url => caches.match(url, {ignoreVary: true});
  // fetch (el .wasm y la biblioteca de Python): si la red falla, lo guardado
  const fetchRed = self.fetch.bind(self);
  self.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input && input.url;
    try { return await fetchRed(input, init); }
    catch (x) {
      const r = url && ES_PYTHON.test(url) ? await buscar(url).catch(() => null) : null;
      if (r) return r;
      throw x;
    }
  };
  // importScripts no puede esperar a lo guardado, así que los dos scripts de Python se dejan leídos antes
  const guardados = {};
  for (const nombre of await caches.keys()) {
    for (const req of await (await caches.open(nombre)).keys()) {
      if (!/\/pyodide\/v[^/]+\/full\/pyodide(\.asm)?\.js$/.test(req.url) || guardados[req.url]) continue;
      const r = await buscar(req.url);
      if (r) guardados[req.url] = URL.createObjectURL(new Blob([await r.text()], {type: 'text/javascript'}));
    }
  }
  const importarRed = self.importScripts.bind(self);
  self.importScripts = (...urls) => {
    try { return importarRed(...urls); }
    catch (x) {
      if (!urls.every(u => guardados[u])) throw x;
      return importarRed(...urls.map(u => guardados[u]));
    }
  };
}
