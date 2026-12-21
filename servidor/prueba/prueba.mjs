// Prueba de punta a punta contra el servidor local (npx wrangler dev, con CLAVE en .dev.vars).
// Uso: node prueba/prueba.mjs [ruta del base.json de la app] [ruta de un JSON de datos del Dashboard]
import {readFileSync} from 'node:fs';
import {createHash, randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:8787', CLAVE = process.env.CLAVE || 'clave-de-prueba-123456';
const [rutaBase, rutaDash] = process.argv.slice(2);
const H = {Authorization: 'Bearer ' + CLAVE, 'Content-Type': 'application/json'};
const pide = async (ruta, o = {}) => { const r = await fetch(BASE + ruta, o); const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; } return {s: r.status, j, h: r.headers}; };
const b64u = b => b.toString('base64url');
let ok = 0; const paso = (m) => { ok++; console.log('✓', m); };

// 1. la app sube sus datos
const docs = [];
if (rutaBase) {
  const b = JSON.parse(readFileSync(rutaBase, 'utf8'));
  docs.push({p: 'conf/rutinas', v: b.conf, t: Date.now()});
  for (let k = 0; k * 1500 < b.alimentos.length; k++) docs.push({p: 'alimentos/p' + k, v: {a: b.alimentos.slice(k * 1500, (k + 1) * 1500).map(r => ({r}))}, t: Date.now()});
}
if (rutaDash) {
  const d = JSON.parse(readFileSync(rutaDash, 'utf8')), meta = {generado: d.generado, config: d.config, plan: d.plan, ejercicios: d.ejercicios, partes: {}};
  for (const [t, v] of Object.entries(d.tablas)) { if (!v) { meta.partes[t] = null; continue; } const n = Math.max(1, Math.ceil(v.f.length / 600)); meta.partes[t] = {c: v.c, n}; for (let k = 0; k < n; k++) docs.push({p: 'dash/' + t + '~' + k, v: {f: v.f.slice(k * 600, (k + 1) * 600).map(r => ({r}))}, t: Date.now()}); }
  docs.push({p: 'dash/meta', v: meta, t: Date.now()});
}
const hoy = new Date().toISOString().slice(0, 10);
docs.push({p: 'sesiones/s1', t: Date.now(), v: {id: 's1', fecha: hoy, rutina: 'Full body A', lugar: 'Gym', inicio: '18:00', fin: '19:10', estado: 'enviada', ejercicios: [{ej: 'Sentadilla con barra', modo: 'reps', series: [{tipo: 'Efectiva', peso: 80, reps: 8, rir: 2, hecha: true}]}]}});
docs.push({p: 'diario/d1', t: Date.now(), v: {tipo: 'diario', id: 'd1', forma: 'comida', fecha: hoy, hora: '13:00', campos: [['Fecha', 'd', hoy], ['Hora', 'h', '13:00'], ['Comida', 't', 'Almuerzo'], ['Alimento', 't', 'Abadejo, a la plancha'], ['Gramos', 'n', 200], ['Nota', 't', null]]}});
docs.push({p: 'diario/d2', t: Date.now(), v: {tipo: 'diario', id: 'd2', forma: 'sueno', fecha: hoy, campos: [['Fecha', 'd', hoy], ['Calidad (1-10)', 's', 8]]}});
docs.push({p: 'pesajes/p1', t: Date.now(), v: {tipo: 'pesaje', id: 'p1', fecha: hoy, hora: '07:30', peso: 78.1, grasa: 23.5}});
let r = await pide('/api/subir', {method: 'POST', headers: H, body: JSON.stringify({docs})});
assert.equal(r.s, 200); assert.equal(r.j.guardados, docs.length); paso('subir ' + docs.length + ' documentos');

r = await pide('/api/estado', {headers: {Authorization: 'Bearer mala-clave-xxxxx'}}); assert.equal(r.s, 401); paso('clave mala rechazada');
r = await pide('/api/cambios?desde=0', {headers: H}); assert.equal(r.s, 200); assert.ok(r.j.docs.length >= docs.length); paso('bajar cambios: ver ' + r.j.ver);
const verApp = r.j.ver;

// escritura vieja no pisa una nueva
r = await pide('/api/subir', {method: 'POST', headers: H, body: JSON.stringify({docs: [{p: 'pesajes/p1', v: {peso: 1}, t: 1}]})});
assert.deepEqual(r.j.rechazados, ['pesajes/p1']); paso('gana la escritura más nueva');

// 2. OAuth como lo hace Claude
r = await pide('/mcp', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
assert.equal(r.s, 401); assert.match(r.h.get('www-authenticate'), /resource_metadata=/); paso('MCP sin ficha pide OAuth');
r = await pide('/.well-known/oauth-protected-resource'); assert.equal(r.j.resource, BASE.replace('127.0.0.1', '127.0.0.1') + '/mcp');
r = await pide('/.well-known/oauth-authorization-server'); assert.ok(r.j.registration_endpoint); paso('metadatos OAuth');
r = await pide('/register', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({redirect_uris: ['https://evil.example/cb']})});
assert.equal(r.s, 400); paso('rechaza regreso que no es de Claude');
const redir = 'https://claude.ai/api/mcp/auth_callback';
r = await pide('/register', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({redirect_uris: [redir], client_name: 'Claude'})});
assert.equal(r.s, 201); const cid = r.j.client_id; paso('registro del cliente');
const ver = b64u(randomBytes(32)), chal = b64u(createHash('sha256').update(ver).digest());
const q = new URLSearchParams({response_type: 'code', client_id: cid, redirect_uri: redir, code_challenge: chal, code_challenge_method: 'S256', state: 'xyz', scope: 'registro'});
r = await pide('/authorize?' + q); assert.equal(r.s, 200); assert.match(r.j, /type="password"/); paso('página que pide la clave');
const form = (o) => ({method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams(o).toString()});
r = await pide('/authorize', form({...Object.fromEntries(q), clave: 'otra-clave-mala'})); assert.equal(r.s, 401); paso('clave mala en la página');
r = await pide('/authorize', form({...Object.fromEntries(q), clave: CLAVE})); assert.equal(r.s, 302);
const vuelta = new URL(r.h.get('location')); assert.equal(vuelta.origin + vuelta.pathname, redir); assert.equal(vuelta.searchParams.get('state'), 'xyz');
const code = vuelta.searchParams.get('code'); paso('código de autorización');
r = await pide('/token', form({grant_type: 'authorization_code', code, client_id: cid, redirect_uri: redir, code_verifier: 'malo'})); assert.equal(r.s, 400); paso('PKCE malo rechazado (y el código se gasta)');
r = await pide('/authorize', form({...Object.fromEntries(q), clave: CLAVE})); const code2 = new URL(r.h.get('location')).searchParams.get('code');
r = await pide('/token', form({grant_type: 'authorization_code', code: code2, client_id: cid, redirect_uri: redir, code_verifier: ver})); assert.equal(r.s, 200);
let acc = r.j.access_token; const ref = r.j.refresh_token; paso('ficha de acceso');
r = await pide('/token', form({grant_type: 'refresh_token', refresh_token: ref, client_id: cid})); assert.equal(r.s, 200); acc = r.j.access_token; paso('renovar ficha');
r = await pide('/token', form({grant_type: 'refresh_token', refresh_token: ref, client_id: cid})); assert.equal(r.s, 400); paso('ficha de renovación usada no sirve otra vez');

// 2b. OAuth como lo hace Gemini: Client ID escrito a mano, regreso a Google, secreto en Authorization: Basic
{
  const gr = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-123-registro';
  const gq = new URLSearchParams({response_type: 'code', client_id: 'gemini', redirect_uri: gr, code_challenge: chal, code_challenge_method: 'S256', state: 'g1'});
  r = await pide('/authorize?' + new URLSearchParams({...Object.fromEntries(gq), redirect_uri: 'https://evil.example/cb'})); assert.equal(r.s, 400); paso('cliente desconocido con regreso ajeno sigue rechazado');
  r = await pide('/authorize?' + gq); assert.equal(r.s, 200); assert.match(r.j, /type="password"/); paso('Gemini llega a la página de la clave');
  r = await pide('/authorize', form({...Object.fromEntries(gq), clave: CLAVE})); assert.equal(r.s, 302);
  const gc = new URL(r.h.get('location')).searchParams.get('code');
  const fb = form({grant_type: 'authorization_code', code: gc, redirect_uri: gr, code_verifier: ver}); fb.headers.Authorization = 'Basic ' + Buffer.from('gemini:secreto-cualquiera').toString('base64');
  r = await pide('/token', fb); assert.equal(r.s, 200, JSON.stringify(r.j)); paso('Gemini obtiene ficha (Basic)');
  const x = await pide('/mcp', {method: 'POST', headers: {Authorization: 'Bearer ' + r.j.access_token, 'Content-Type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'})}); assert.equal(x.s, 200); paso('Gemini lista herramientas');
}

// 3. MCP
let id = 0;
const rpc = async (method, params) => { const x = await pide('/mcp', {method: 'POST', headers: {Authorization: 'Bearer ' + acc, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'}, body: JSON.stringify({jsonrpc: '2.0', id: ++id, method, params})}); assert.equal(x.s, 200, JSON.stringify(x.j)); return x.j.result ?? x.j; };
const tool = async (name, args = {}) => { const x = await rpc('tools/call', {name, arguments: args}); const t = x.content[0].text; let j; try { j = JSON.parse(t); } catch (e) { j = t; } return {err: !!x.isError, j}; };
let x = await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'prueba', version: '1'}}); assert.equal(x.protocolVersion, '2025-06-18');
r = await pide('/mcp', {method: 'POST', headers: {Authorization: 'Bearer ' + acc, 'Content-Type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'})}); assert.equal(r.s, 202);
x = await rpc('tools/list'); console.log('  herramientas:', x.tools.map(t => t.name).join(', ')); paso('initialize y tools/list');

let t = await tool('resumen'); assert.ok(!t.err); console.log('  resumen:', JSON.stringify(t.j).slice(0, 400));
t = await tool('ver_sesiones'); assert.equal(t.j.total, 1);
t = await tool('ver_comidas'); console.log('  comidas:', JSON.stringify(t.j).slice(0, 300)); if (rutaBase) assert.equal(t.j.dias[0].kcal, 236);
t = await tool('ver_diario', {forma: 'sueno'}); assert.equal(t.j.registros[0]['Calidad (1-10)'], 8);
t = await tool('ver_pesajes'); assert.equal(t.j.pesajes[0].peso, 78.1);
if (rutaDash) { t = await tool('ver_historial_excel'); assert.ok(t.j.tablas.length); t = await tool('ver_historial_excel', {tabla: 'tblSeries', ejercicio: 'sentadilla', limite: 3}); console.log('  excel:', JSON.stringify(t.j).slice(0, 300)); t = await tool('ver_historial_excel', {tabla: 'tblSesiones', limite: 2}); console.log('  excel sesiones:', JSON.stringify(t.j.filas)); }
t = await tool('buscar_ejercicios', {texto: 'press inclinado'}); console.log('  buscar:', t.j.total, t.j.ejercicios.slice(0, 3));
paso('herramientas de lectura');

t = await tool('guardar_rutina', {nombre: 'Fuerza A', ejercicios: [{ej: 'Sentadilla con barra', series: 5, rmin: 3, rmax: 5, rir: 2, desc: 180}, {ej: 'Ejercicio inventado de remo', series: 3}]});
assert.ok(!t.err, JSON.stringify(t.j)); console.log('  guardar_rutina:', JSON.stringify(t.j));
t = await tool('guardar_rutina', {nombre: 'Fuerza B', ejercicios: [{ej: 'Peso muerto con barra', series: 4, rmin: 3, rmax: 5}]}); assert.ok(!t.err);
t = await tool('guardar_plan', {nombre: 'Fuerza 4 días', dias: ['Fuerza A', null, 'Fuerza B', null, 'Fuerza A', null, 'descanso'], activar: true}); assert.ok(!t.err, JSON.stringify(t.j));
t = await tool('guardar_plan', {nombre: 'Malo', dias: ['No existe', null, null, null, null, null, null]}); assert.ok(t.err); console.log('  plan malo:', t.j);
const lunes = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10); })();
t = await tool('guardar_ciclo', {nombre: 'Fuerza 8 semanas', fase: 'Fuerza', inicio: lunes, semanas: [...Array(7)].map((_, i) => ({plan: 'Fuerza 4 días', ajuste: i % 3 === 2 ? 'serie' : 'normal'})).concat([{plan: 'Fuerza 4 días', ajuste: 'descarga'}])});
assert.ok(!t.err, JSON.stringify(t.j)); console.log('  ciclo:', JSON.stringify(t.j));
t = await tool('guardar_ciclo', {nombre: 'Cruzado', fase: 'Fuerza', inicio: lunes, semanas: [{plan: 'Fuerza 4 días'}]}); assert.ok(t.err); console.log('  ciclo cruzado:', t.j);
t = await tool('borrar_plan', {plan: 'Fuerza 4 días'}); assert.ok(t.err);
t = await tool('guardar_rutina', {nombre: 'Fuerza A1', nombre_anterior: 'Fuerza A', ejercicios: [{ej: 'Sentadilla con barra', series: 5, rmin: 3, rmax: 5}]}); assert.equal(t.j.dias_de_plan_actualizados, 2);
t = await tool('ver_planes'); assert.equal(t.j.planes.find(p => p.nombre === 'Fuerza 4 días').dias.lunes, 'Fuerza A1');
t = await tool('ver_ciclos'); assert.equal(t.j.ciclos[0].semanas.length, 8);
t = await tool('guardar_pesaje', {fecha: hoy, hora: '7:45', peso: 77.9, grasa: 23.1, agua: 54.8, musculo: 57.2, mme: 32.6, visceral: 10}); assert.ok(!t.err, JSON.stringify(t.j)); console.log('  pesaje:', JSON.stringify(t.j));
t = await tool('guardar_pesaje', {fecha: hoy, hora: '07:45', peso: 77.8}); assert.equal(t.j.accion, 'reemplazado');
t = await tool('guardar_pesaje', {peso: 5}); assert.ok(t.err);
t = await tool('ver_pesajes'); assert.equal(t.j.total, 2);
if (rutaBase) {
  t = await tool('buscar_alimentos', {texto: 'arroz cocido'}); assert.ok(t.j.total > 0); console.log('  alimentos:', JSON.stringify(t.j.por_100g.slice(0, 2)));
  const arroz = t.j.por_100g[0].alimento;
  t = await tool('guardar_comida', {fecha: hoy, hora: '13:30', comida: 'Almuerzo', items: [{alimento: arroz, gramos: 150}, {alimento: 'Porotos con riendas (plato casero)', gramos: 350, kcal: 420, prot: 21, carb: 60, grasa: 9}]});
  assert.ok(!t.err, JSON.stringify(t.j)); console.log('  comida:', JSON.stringify(t.j));
  t = await tool('guardar_comida', {fecha: hoy, hora: '13:30', comida: 'Almuerzo', items: [{alimento: arroz, gramos: 150}]}); assert.equal(t.j.alimentos[0].accion, 'reemplazado');
  t = await tool('guardar_comida', {comida: 'Cena', items: [{alimento: 'Cosa sin datos', gramos: 100}]}); assert.ok(t.err);
  t = await tool('ver_comidas', {desde: hoy}); const d = t.j.dias[0]; console.log('  día:', d.kcal, 'kcal,', d.items.length, 'items'); assert.equal(d.items.length, 3); assert.ok(d.items.some(x => x.estimado));
}
t = await tool('guardar_agua', {fecha: hoy, hora: '10:00', ml: 500}); assert.equal(t.j.total_del_dia_ml, 500);
t = await tool('guardar_agua', {fecha: hoy, hora: '10:00', ml: 500}); assert.equal(t.j.accion, 'reemplazado');
t = await tool('guardar_sueno', {fecha: hoy, acostarse: '23:40', despertar: '7:10', calidad: 7, pulso_reposo: 55}); assert.equal(t.j.horas_dormidas, 7.5); assert.equal(t.j.accion, 'reemplazado');
t = await tool('guardar_cardio', {fecha: hoy, actividad: 'Trote', minutos: 30, distancia_km: 5}); assert.equal(t.j.accion, 'creado');
t = await tool('guardar_pasos', {fecha: hoy, pasos: 9500}); assert.equal(t.j.accion, 'creado');
t = await tool('guardar_cardio', {actividad: 'Patinaje'}); assert.ok(t.err);
t = await tool('ver_diario', {forma: 'sueno'}); assert.equal(t.j.total, 1); assert.equal(t.j.registros[0].Despertar, '07:10');
t = await tool('ver_rangos_volumen'); console.log('  rangos:', t.j.origen, JSON.stringify(t.j.rangos.slice(0, 2)));
const g0 = t.j.rangos[0].grupo;
t = await tool('cambiar_rangos_volumen', {cambios: [{grupo: g0, min: 14, max: 22}]}); assert.equal(t.j.guardado, false); console.log('  vista previa:', JSON.stringify(t.j.vista_previa));
t = await tool('ver_rangos_volumen'); assert.notEqual(t.j.rangos[0].min, 14);
t = await tool('cambiar_rangos_volumen', {cambios: [{grupo: g0, min: 25, max: 20}], confirmado: true}); assert.ok(t.err);
t = await tool('cambiar_rangos_volumen', {cambios: [{grupo: 'Orejas', min: 1, max: 2}]}); assert.ok(t.err);
t = await tool('cambiar_rangos_volumen', {cambios: [{grupo: g0, min: 14, max: 22}], confirmado: true}); assert.ok(t.j.ok);
t = await tool('ver_rangos_volumen'); assert.equal(t.j.rangos[0].min, 14); assert.equal(t.j.origen, 'guardados en la app');
t = await tool('ver_ajustes'); assert.ok(t.j.limites.length > 10); assert.ok('protKg' in t.j);
paso('herramientas de escritura');

// 4. la app ve lo que escribió Claude
r = await pide('/api/cambios?desde=' + verApp, {headers: H});
const rutas = r.j.docs.map(d => d.p).sort(); console.log('  la app baja:', rutas.join(', ')); assert.deepEqual(rutas.filter(p => p.startsWith('conf/')), ['conf/ajustes', 'conf/ciclos', 'conf/planes', 'conf/rutinas']); assert.ok(rutas.filter(p => p.startsWith('diario/')).length >= 5); assert.equal(rutas.filter(p => p.startsWith('pesajes/')).length, 1);
const rut = r.j.docs.find(d => d.p === 'conf/rutinas').v; assert.ok(rut.rutinas.some(x => x.nombre === 'Fuerza A1')); assert.ok(rut.ejercicios.length > 10);
paso('la app recibe los cambios de Claude');
console.log(`\nTodo bien: ${ok} pasos.`);
