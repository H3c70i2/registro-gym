// Almacén de los datos de la app dentro del Durable Object (SQLite).
// Cada documento de la app (por ejemplo "conf/rutinas" o "sesiones/abc123") es una fila.
// v = el documento en JSON, o NULL si se borró (así el celular se entera del borrado).
// t = cuándo se escribió (milisegundos), para que gane la escritura más nueva.
// ver = número que sube con cada cambio, para que el celular pida solo lo nuevo.

export class Almacen {
  constructor(storage) {
    const sql = this.sql = storage.sql;
    this.storage = storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS docs (p TEXT PRIMARY KEY, v TEXT, t INTEGER NOT NULL, ver INTEGER NOT NULL)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS docs_ver ON docs(ver)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT, vence INTEGER)`);
  }

  // corre fn y deshace todo lo que haya escrito: sirve para ver el resultado antes de guardar
  probar(fn) {
    const deshacer = {};
    let r;
    try { this.storage.transactionSync(() => { r = fn(); throw deshacer; }); }
    catch (e) { if (e !== deshacer) throw e; }
    return r;
  }
  // corre fn como un solo cambio: si devuelve algo (un error), no queda nada escrito
  juntos(fn) {
    const deshacer = {};
    let r;
    try { this.storage.transactionSync(() => { r = fn(); if (r) throw deshacer; }); }
    catch (e) { if (e !== deshacer) throw e; }
    return r;
  }

  ultimaVer() {
    const r = this.sql.exec(`SELECT MAX(ver) AS m FROM docs`).toArray()[0];
    return (r && r.m) || 0;
  }

  leer(p) {
    const r = this.sql.exec(`SELECT v FROM docs WHERE p = ?`, p).toArray()[0];
    return r && r.v != null ? JSON.parse(r.v) : undefined;
  }

  // escribe sin mirar la hora (lo usa Claude): siempre gana
  escribir(p, v, t = Date.now()) {
    const ver = this.ultimaVer() + 1;
    this.sql.exec(`INSERT INTO docs (p, v, t, ver) VALUES (?, ?, ?, ?) ON CONFLICT(p) DO UPDATE SET v = excluded.v, t = excluded.t, ver = excluded.ver`,
      p, v === undefined || v === null ? null : JSON.stringify(v), t, ver);
    return ver;
  }

  // documentos de una colección (solo los hijos directos, sin los borrados)
  coleccion(col) {
    const a = col + '/', b = col + '/\uffff';
    return this.sql.exec(`SELECT p, v FROM docs WHERE p >= ? AND p < ? AND v IS NOT NULL`, a, b).toArray()
      .filter(r => r.p.indexOf('/', a.length) < 0)
      .map(r => [r.p.slice(a.length), JSON.parse(r.v)]);
  }

  rutas() {
    return this.sql.exec(`SELECT p, LENGTH(v) AS n, t FROM docs WHERE v IS NOT NULL ORDER BY p`).toArray();
  }

  // cambios desde una versión, en tandas de unos 4 MB
  cambios(desde, maxBytes = 4e6) {
    const filas = this.sql.exec(`SELECT p, v, t, ver FROM docs WHERE ver > ? ORDER BY ver`, desde);
    const docs = [];
    let bytes = 0, ver = desde, mas = false;
    for (const r of filas) {
      if (docs.length && bytes + (r.v ? r.v.length : 0) > maxBytes) { mas = true; break; }
      docs.push({p: r.p, v: r.v == null ? null : JSON.parse(r.v), t: r.t});
      bytes += r.v ? r.v.length : 0;
      ver = r.ver;
    }
    return {ver, docs, mas};
  }

  // lo que manda el celular: gana la escritura más nueva
  subir(docs) {
    const rechazados = [];
    let n = 0;
    for (const d of docs) {
      if (!d || typeof d.p !== 'string' || !/^[^/]+\/[^/]+$/.test(d.p)) continue;
      const t = Number.isFinite(d.t) ? d.t : Date.now();
      const r = this.sql.exec(`SELECT t FROM docs WHERE p = ?`, d.p).toArray()[0];
      if (r && r.t > t) { rechazados.push(d.p); continue; }
      this.escribir(d.p, d.v, t);
      n++;
    }
    return {ver: this.ultimaVer(), guardados: n, rechazados};
  }

  // ---- llaves sueltas (clientes, códigos y fichas de OAuth, contadores)
  kvLeer(k) {
    const r = this.sql.exec(`SELECT v, vence FROM kv WHERE k = ?`, k).toArray()[0];
    if (!r) return undefined;
    if (r.vence && r.vence < Date.now()) { this.kvBorrar(k); return undefined; }
    return JSON.parse(r.v);
  }
  kvGuardar(k, v, msVida) {
    this.sql.exec(`INSERT INTO kv (k, v, vence) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, vence = excluded.vence`,
      k, JSON.stringify(v), msVida ? Date.now() + msVida : null);
  }
  kvBorrar(k) { this.sql.exec(`DELETE FROM kv WHERE k = ?`, k); }
  kvLimpiar() { this.sql.exec(`DELETE FROM kv WHERE vence IS NOT NULL AND vence < ?`, Date.now()); }
}
