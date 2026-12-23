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
        async set(v){ await tx('docs', 'readwrite', s => { s.put(copia(v), path); }); avisar(path); nube.marcar(path); },
        async delete(){ await tx('docs', 'readwrite', s => { s.delete(path); }); avisar(path); nube.marcar(path); },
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
  // elegido: la persona escogió esto, así que en el servidor también manda; si no, gana lo que ya esté allá
  async function importar(r, {elegido} = {}){
    if (!r || r.app !== 'registro-gym' || !Array.isArray(r.docs)) throw new Error('no es un respaldo de Registro gym');
    const docs = r.docs.filter(([k]) => typeof k === 'string' && k.includes('/')), ks = docs.map(([k]) => k);
    let f = 0;
    await tx('docs', 'readwrite', s => { for (const [k, v] of docs) s.put(v, k); });
    for (const [id, type, b64] of r.fotos || []) {
      const bin = atob(b64), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      await tx('fotos', 'readwrite', s => { s.put(new Blob([u], {type}), id); }); f++;
    }
    nube.marcarVarios(ks, !elegido);
    avisarVarios(ks);
    return {docs: ks.length, fotos: f};
  }
  // borra muchos de una vez: uno por uno, cada borrado vuelve a leer toda la colección
  async function borrarVarios(ks){
    if (!ks.length) return;
    await tx('docs', 'readwrite', s => { for (const k of ks) s.delete(k); });
    nube.marcarVarios(ks);
    avisarVarios(ks);
  }
  function avisarVarios(ks){
    for (const k of ks) for (const cb of oyDoc.get(k) || []) db.doc(k).get().then(cb).catch(() => {});
    for (const c of new Set(ks.map(k => k.slice(0, k.lastIndexOf('/'))))) if (oyCol.get(c)?.size) leerColeccion(c).then(x => { for (const cb of oyCol.get(c)) cb(snapCol(x)); }).catch(() => {});
  }
  const claves = () => tx('docs', 'readonly', s => req(s.getAllKeys()));
  const clavesFotos = () => tx('fotos', 'readonly', s => req(s.getAllKeys()));

  async function persistir(){
    try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist(); return !!(await navigator.storage?.persisted?.()); } catch (e) { return false; }
  }


  // ---- sincronizar con un servidor propio (opcional, apagado si no se configura).
  // Solo lo usa quien tiene su propio servidor (por ejemplo para conectar sus datos con Claude).
  // La dirección y la clave quedan solo en este celular (localStorage), nunca en los respaldos ni en el código.
  // Gana la escritura más nueva de cada documento. Las fotos no se suben.
  const NUBE = 'gymreg.nube', NUBE_PEND = 'gymreg.nube.pend';
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const nube = {
    estado(){ const c = lsGet(NUBE); return c ? {url: c.url, ultima: c.ultima || null, error: c.error || null, pendientes: Object.keys(lsGet(NUBE_PEND) || {}).length, sincronizando: !!this._corre} : null; },
    activa(){ return !!lsGet(NUBE)?.url; },
    marcarVarios(paths, viejo){
      if (!this.activa() || !paths.length) return;
      const p = lsGet(NUBE_PEND) || {}, t = viejo ? 1 : Date.now();
      for (const k of paths) p[k] = t;
      lsSet(NUBE_PEND, p); this.programar(1000);
    },
    marcar(path, viejo){
      if (!this.activa() || typeof path !== 'string') return;
      const p = lsGet(NUBE_PEND) || {}; p[path] = viejo ? 1 : Date.now(); lsSet(NUBE_PEND, p);
      if (!viejo) this.programar();
    },
    programar(ms = 8000){ clearTimeout(this._t); if (this.activa()) this._t = setTimeout(() => this.sincronizar().catch(() => {}), ms); },
    async _pedir(ruta, o = {}){
      const c = lsGet(NUBE);
      const r = await fetch(c.url + ruta, {...o, headers: {Authorization: 'Bearer ' + c.clave, 'Content-Type': 'application/json'}, cache: 'no-store'});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'El servidor respondió ' + r.status);
      return j;
    },
    async conectar(url, clave){
      url = String(url || '').trim().replace(/\/+$/, '');
      if (!/^(https:\/\/[^/\s]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(url)) throw new Error('La dirección tiene que partir con https://');
      if (String(clave || '').length < 12) throw new Error('La clave tiene al menos 12 caracteres.');
      const r = await fetch(url + '/api/estado', {headers: {Authorization: 'Bearer ' + clave}, cache: 'no-store'}).catch(() => null);
      if (!r) throw new Error('No pude llegar al servidor. Revisa la dirección y tu internet.');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'El servidor respondió ' + r.status);
      lsSet(NUBE, {url, clave, ver: 0});
      // la primera vez: lo que ya está en el servidor gana; lo demás del celular se sube
      const ks = await tx('docs', 'readonly', s => req(s.getAllKeys()));
      const p = {}; for (const k of ks) p[k] = 1; lsSet(NUBE_PEND, p);
      return this.sincronizar();
    },
    // chat con el entrenador: pasa por el servidor propio, que es el que tiene la clave de Gemini
    async entrenador(accion, cuerpo){
      if (!this.activa()) throw new Error('Este celular no está conectado a tu servidor.');
      if (navigator.onLine === false) throw new Error('Sin internet. El entrenador necesita conexión.');
      try { return await this._pedir('/api/entrenador' + (accion ? '/' + accion : ''), cuerpo ? {method: 'POST', body: JSON.stringify(cuerpo)} : {}); }
      catch (e) { throw e instanceof TypeError ? new Error('No pude llegar a tu servidor. Revisa tu internet.') : e; }
    },
    desconectar(){ clearTimeout(this._t); lsSet(NUBE, null); lsSet(NUBE_PEND, null); },
    sincronizar(){
      if (!this.activa()) return Promise.resolve(null);
      if (this._corre) { this._otra = true; return this._corre; }
      this._corre = (async () => {
        const cambiados = new Set();
        try {
          await this._bajar(cambiados);
          const rech = await this._subir();
          if (rech) await this._bajar(cambiados);
          const c = lsGet(NUBE); if (c) { c.ultima = Date.now(); c.error = null; lsSet(NUBE, c); }
        } catch (e) {
          const c = lsGet(NUBE); if (c) { c.error = navigator.onLine === false ? 'Sin internet' : String(e?.message || e); lsSet(NUBE, c); }
        } finally {
          this._corre = null;
          if (cambiados.size) { avisarVarios([...cambiados]); dispatchEvent(new CustomEvent('nube-cambios', {detail: [...cambiados]})); }
          dispatchEvent(new CustomEvent('nube-estado'));
          if (this._otra) { this._otra = false; this.programar(500); }
        }
        return this.estado();
      })();
      return this._corre;
    },
    async _bajar(cambiados){
      for (let vueltas = 0; vueltas < 50; vueltas++) {
        const c = lsGet(NUBE); if (!c) return;
        const r = await this._pedir('/api/cambios?desde=' + (c.ver || 0));
        const pend = lsGet(NUBE_PEND) || {};
        for (const d of r.docs || []) {
          if (typeof d.p !== 'string' || !d.p.includes('/')) continue;
          if (pend[d.p] && pend[d.p] > d.t) continue; // lo del celular es más nuevo: se sube después
          const local = await tx('docs', 'readonly', s => req(s.get(d.p)));
          if (JSON.stringify(local ?? null) !== JSON.stringify(d.v ?? null)) {
            await tx('docs', 'readwrite', s => { if (d.v == null) s.delete(d.p); else s.put(d.v, d.p); });
            cambiados.add(d.p);
          }
          if (pend[d.p]) { const q = lsGet(NUBE_PEND) || {}; if (q[d.p] === pend[d.p]) { delete q[d.p]; lsSet(NUBE_PEND, q); } }
        }
        const c2 = lsGet(NUBE); if (!c2) return;
        c2.ver = r.ver || c2.ver; lsSet(NUBE, c2);
        if (!r.mas) return;
      }
    },
    async _subir(){
      let rech = 0;
      const pend = lsGet(NUBE_PEND) || {}, rutas = Object.keys(pend);
      let lote = [], bytes = 0;
      const enviar = async () => {
        if (!lote.length) return;
        const r = await this._pedir('/api/subir', {method: 'POST', body: JSON.stringify({docs: lote})});
        rech += (r.rechazados || []).length;
        const q = lsGet(NUBE_PEND) || {};
        for (const d of lote) if (q[d.p] === pend[d.p]) delete q[d.p];
        lsSet(NUBE_PEND, q); lote = []; bytes = 0;
      };
      for (const p of rutas) {
        const v = await tx('docs', 'readonly', s => req(s.get(p)));
        const t = JSON.stringify(v ?? null);
        if (bytes && bytes + t.length > 3e6) await enviar();
        lote.push({p, v: v ?? null, t: pend[p]}); bytes += t.length;
      }
      await enviar();
      return rech;
    }
  };
  addEventListener('online', () => nube.programar(1000));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') nube.programar(300); });
  if (nube.activa()) nube.programar(1500);

  window.LOCAL = {db, assets, downloads, exportar, importar, borrarVarios, claves, clavesFotos, persistir, hidratarFotos, nube};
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
