// Registro gym: datos guardados en el mismo celular (IndexedDB).
// Imita la forma de la base de datos que usaba la versión de Claude, para que el resto de la app no cambie.
(() => {
  const NOMBRE = 'registro-gym', VERSION = 1;
  let abierta = null;
  function abrir(){
    if (abierta) return abierta;
    abierta = new Promise((ok, mal) => {
      const r = indexedDB.open(NOMBRE, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs');
        if (!d.objectStoreNames.contains('fotos')) d.createObjectStore('fotos');
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => mal(r.error);
    });
    return abierta;
  }
  const req = r => new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
  async function tx(store, modo, fn){
    const d = await abrir();
    return new Promise((ok, mal) => {
      const t = d.transaction(store, modo), s = t.objectStore(store);
      let res;
      Promise.resolve(fn(s)).then(v => { res = v; });
      t.oncomplete = () => ok(res);
      t.onerror = () => mal(t.error);
      t.onabort = () => mal(t.error || new Error('cancelado'));
    });
  }
  const copia = v => v == null ? v : JSON.parse(JSON.stringify(v));
  const meta = {fromCache: false, hasPendingWrites: false};
  const snapDoc = (path, v) => ({id: path.split('/').pop(), exists: v !== undefined, data: () => copia(v), metadata: meta});
  async function leerColeccion(col){
    return tx('docs', 'readonly', async s => {
      const rango = IDBKeyRange.bound(col + '/', col + '/\uffff');
      const [ks, vs] = await Promise.all([req(s.getAllKeys(rango)), req(s.getAll(rango))]);
      return ks.map((k, i) => [k, vs[i]]).filter(([k]) => k.indexOf('/', col.length + 1) < 0);
    });
  }
  const snapCol = filas => ({docs: filas.map(([k, v]) => snapDoc(k, v)), size: filas.length, empty: !filas.length, metadata: meta});

  const oyDoc = new Map(), oyCol = new Map();
  function avisar(path){
    const col = path.slice(0, path.lastIndexOf('/'));
    for (const cb of oyDoc.get(path) || []) db.doc(path).get().then(cb).catch(() => {});
    if (oyCol.get(col)?.size) leerColeccion(col).then(f => { for (const cb of oyCol.get(col) || []) cb(snapCol(f)); }).catch(() => {});
  }
  function oir(mapa, clave, cb, primero){
    if (!mapa.has(clave)) mapa.set(clave, new Set());
    mapa.get(clave).add(cb);
    primero().then(cb).catch(() => {});
    return () => mapa.get(clave)?.delete(cb);
  }

  const db = {
    doc(path){
      return {
        id: path.split('/').pop(), path,
        async get(){ return snapDoc(path, await tx('docs', 'readonly', s => req(s.get(path)))); },
        async set(v){ await tx('docs', 'readwrite', s => { s.put(copia(v), path); }); avisar(path); },
        async delete(){ await tx('docs', 'readwrite', s => { s.delete(path); }); avisar(path); },
        onSnapshot(cb, err){ return oir(oyDoc, path, cb, () => this.get()); }
      };
    },
    collection(col){
      return {
        async get(){ return snapCol(await leerColeccion(col)); },
        onSnapshot(cb, err){ return oir(oyCol, col, cb, () => this.get()); }
      };
    }
  };

  // ---- fotos guardadas en el celular
  const urls = new Map();
  const assets = {
    async upload(file, o){
      const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const type = o?.type || file.type || 'image/jpeg';
      const blob = new Blob([await file.arrayBuffer()], {type});
      await tx('fotos', 'readwrite', s => { s.put(blob, id); });
      return {id, contentType: type};
    },
    async blob(id){ return tx('fotos', 'readonly', s => req(s.get(id))); },
    async delete(id){ await tx('fotos', 'readwrite', s => { s.delete(id); }); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } },
    async url(id){
      if (urls.has(id)) return urls.get(id);
      const b = await assets.blob(id);
      if (!b) return '';
      const u = URL.createObjectURL(b); urls.set(id, u); return u;
    }
  };
  // pone la imagen a las <img data-foto="id"> que aún no la tienen
  function hidratarFotos(raiz = document){
    for (const img of raiz.querySelectorAll('img[data-foto]:not([src])')) assets.url(img.dataset.foto).then(u => { if (u) img.src = u; });
  }

  // ---- descargar y compartir archivos
  const comoBlob = (data, filename) => data instanceof Blob ? data
    : new Blob([data], {type: /\.json$/i.test(filename) ? 'application/json' : 'text/plain;charset=utf-8'});
  const downloads = {
    async save({filename, data}){
      const b = comoBlob(data, filename), u = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = u; a.download = filename; a.style.display = 'none';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    },
    puedeCompartir(filename){
      try { return !!navigator.canShare?.({files: [new File(['x'], filename, {type: comoBlob('x', filename).type})]}); } catch (e) { return false; }
    },
    async share({filename, data, title}){
      const b = comoBlob(data, filename);
      await navigator.share({files: [new File([b], filename, {type: b.type})], title: title || filename});
    }
  };

  // ---- respaldo completo: todo lo guardado + las fotos, en un solo archivo
  const aBase64 = b => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => mal(r.error); r.readAsDataURL(b); });
  async function exportar(extra){
    const docs = await tx('docs', 'readonly', async s => { const [ks, vs] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]); return ks.map((k, i) => [k, vs[i]]); });
    const fk = await tx('fotos', 'readonly', s => req(s.getAllKeys()));
    const fotos = [];
    for (const id of fk) { const b = await assets.blob(id); if (b) fotos.push([id, b.type, await aBase64(b)]); }
    return {app: 'registro-gym', formato: 1, creado: new Date().toISOString(), docs, fotos, extra: extra || {}};
  }
  async function importar(r, {reemplazar} = {}){
    if (!r || r.app !== 'registro-gym' || !Array.isArray(r.docs)) throw new Error('no es un respaldo de Registro gym');
    if (reemplazar) await tx('docs', 'readwrite', s => { s.clear(); });
    let n = 0, f = 0;
    await tx('docs', 'readwrite', s => { for (const [k, v] of r.docs) { if (typeof k === 'string' && k.includes('/')) { s.put(v, k); n++; } } });
    for (const [id, type, b64] of r.fotos || []) {
      const bin = atob(b64), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      await tx('fotos', 'readwrite', s => { s.put(new Blob([u], {type}), id); }); f++;
    }
    const cols = new Set(r.docs.map(([k]) => String(k).slice(0, String(k).lastIndexOf('/'))));
    for (const k of r.docs.map(([k]) => k)) for (const cb of oyDoc.get(k) || []) db.doc(k).get().then(cb);
    for (const c of cols) if (oyCol.get(c)?.size) leerColeccion(c).then(x => { for (const cb of oyCol.get(c)) cb(snapCol(x)); });
    return {docs: n, fotos: f};
  }

  async function persistir(){
    try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist(); return !!(await navigator.storage?.persisted?.()); } catch (e) { return false; }
  }

  window.LOCAL = {db, assets, downloads, exportar, importar, persistir, hidratarFotos};
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // siempre revisa si hay una versión nueva de la app y, si la hay, recarga sola
    const habia = !!navigator.serviceWorker.controller;
    let recargando = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia && !recargando) { recargando = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(reg => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
})();
