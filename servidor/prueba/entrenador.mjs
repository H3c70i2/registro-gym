// Prueba del entrenador dentro de la app, con un Gemini de mentira (no usa internet ni gasta cupo).
// Levanta solo el servidor local. Uso: node prueba/entrenador.mjs
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const CLAVE = 'clave-de-prueba-123456', PUERTO = 8790, FALSO = 8791, BASE = 'http://127.0.0.1:' + PUERTO;
const pedidos = []; let guion = [];
const fc = (name, args, id = 'f' + Math.random()) => ({functionCall: {name, args, id}});
const falso = createServer((q, s) => { let t = ''; q.on('data', d => t += d); q.on('end', () => {
  const b = JSON.parse(t), modelo = /models\/([^:]+):/.exec(q.url)[1]; pedidos.push({b, modelo, clave: q.headers['x-goog-api-key'], url: q.url});
  const x = guion.shift() || {partes: [{text: 'sin guion'}]};
  s.writeHead(x.estado || 200, {'Content-Type': 'application/json'});
  s.end(JSON.stringify(x.estado ? {error: {message: x.msg || 'error'}} : {candidates: [{content: {role: 'model', parts: x.partes}, finishReason: 'STOP'}]}));
}); }).listen(FALSO, '127.0.0.1');
const dir = mkdtempSync(join(tmpdir(), 'gym-'));
const W = spawn('npx', ['wrangler', 'dev', '--port', PUERTO, '--ip', '127.0.0.1', '--inspector-port', '9239', '--persist-to', dir, '--var', 'CLAVE:' + CLAVE, 'GEMINI_API_KEY:llave-falsa', 'URL_GEMINI:http://127.0.0.1:' + FALSO, 'MODELOS_GEMINI:uno,dos'], {detached: true, stdio: ['ignore', 'pipe', 'pipe']});
let log = ''; W.stdout.on('data', d => log += d); W.stderr.on('data', d => log += d);
const pide = async (ruta, cuerpo, clave = CLAVE) => { const r = await fetch(BASE + ruta, {method: cuerpo ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + clave, 'Content-Type': 'application/json'}, body: cuerpo && JSON.stringify(cuerpo)}); return {s: r.status, j: await r.json()}; };
const tool = async (name, args = {}) => JSON.parse((await pide('/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}})).j.result.content[0].text);
let n = 0; const paso = m => { n++; console.log('✓', m); };
const ult = r => r.j.chat.at(-1);

try {
  for (let i = 0; ; i++) { try { await fetch(BASE); break; } catch (e) { if (i > 120) throw new Error('no partió el servidor\n' + log); await new Promise(r => setTimeout(r, 500)); } }
  await pide('/api/subir', {docs: [{p: 'alimentos/p0', v: {a: [{r: ['Arroz blanco, cocido', 130, 2.7, 28, 0.3]}]}, t: Date.now()}]});
  assert.equal((await pide('/api/entrenador', null, 'mala-clave-xxxxx')).s, 401);
  assert.equal((await pide('/api/entrenador', {texto: 'hola'}, 'mala-clave-xxxxx')).s, 401);
  let r = await pide('/api/entrenador'); assert.equal(r.j.listo, true); assert.deepEqual(r.j.chat, []); paso('pide la clave de la app y avisa que está listo');

  // foto de un plato: busca, propone y NO guarda
  const comida = g => ({comida: 'Almuerzo', hora: '13:30', items: [{alimento: 'Arroz blanco, cocido', gramos: g}, {alimento: 'Charquicán', gramos: 300, kcal: 330, prot: 18, carb: 40, grasa: 10}]});
  guion = [{partes: [{...fc('buscar_alimentos', {texto: 'arroz'}, 'a1'), thoughtSignature: 'FIRMA'}]}, {partes: [fc('guardar_comida', comida(150), 'a2')]}, {partes: [{text: 'pensando', thought: true}, {text: 'Revisa y aprieta Guardar.'}]}];
  r = await pide('/api/entrenador', {texto: 'almorcé esto', fotos: [{mime: 'image/jpeg', data: 'QUJD'}]});
  assert.equal(r.s, 200, JSON.stringify(r.j)); let p = ult(r).propuesta;
  assert.equal(ult(r).texto, 'Revisa y aprieta Guardar.'); assert.equal(p.estado, 'pendiente'); assert.match(p.vistas[0].total, /^525\skcal/);
  assert.equal((await tool('ver_comidas')).dias.length, 0); assert.equal((await pide('/api/cambios?desde=1')).j.docs.length, 0); paso('la foto deja una propuesta y no guarda nada');
  assert.equal(pedidos[0].b.contents.at(-1).parts[0].inlineData.data, 'QUJD'); assert.equal(pedidos[0].clave, 'llave-falsa'); assert.ok(!pedidos[0].url.includes('llave'));
  assert.equal(pedidos[1].b.contents.at(-2).parts[0].thoughtSignature, 'FIRMA'); assert.equal(pedidos[1].b.contents.at(-1).parts[0].functionResponse.id, 'a1');
  const nombres = pedidos[0].b.tools[0].functionDeclarations.map(x => x.name); assert.ok(!nombres.some(x => /borrar|rutina$|documento|chat/.test(x) && !/^ver_/.test(x))); assert.ok(!nombres.includes('ver_documento'));
  assert.ok(!/additionalProperties|\["number","null"\]/.test(JSON.stringify(pedidos[0].b.tools))); paso('Gemini recibe la foto, sus firmas y un esquema que entiende');

  // corregir reemplaza; otra cosa no toca lo pendiente
  guion = [{partes: [fc('guardar_agua', {ml: 500, hora: '10:00'})]}, {partes: [{text: 'ok'}]}];
  r = await pide('/api/entrenador', {texto: 'y 500 de agua'}); const agua = ult(r).propuesta.id;
  assert.equal(r.j.chat.find(m => m.propuesta?.id === p.id).propuesta.estado, 'pendiente');
  assert.match(JSON.stringify(pedidos.at(-1).b.contents), /Mandó 1 foto, ya no disponible/); assert.ok(!JSON.stringify(pedidos.at(-1).b.contents).includes('QUJD'));
  guion = [{partes: [fc('guardar_comida', comida(200))]}, {partes: [{text: 'corregido'}]}];
  r = await pide('/api/entrenador', {texto: 'el arroz eran 200'}); const p2 = ult(r).propuesta;
  assert.equal(r.j.chat.find(m => m.propuesta?.id === p.id).propuesta.estado, 'reemplazada'); assert.equal(r.j.chat.find(m => m.propuesta?.id === agua).propuesta.estado, 'pendiente');
  assert.equal((await pide('/api/entrenador/guardar', {id: p.id})).s, 409); paso('una corrección reemplaza solo lo que corrige');

  r = await pide('/api/entrenador/guardar', {id: p2.id}); assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal((await pide('/api/entrenador/guardar', {id: p2.id})).s, 409);
  let d = (await tool('ver_comidas')).dias; assert.equal(d.length, 1); assert.equal(d[0].items.length, 2); assert.equal(d[0].kcal, 590); assert.equal(d[0].items[0].anotado_con, 'gemini');
  assert.equal((await pide('/api/cambios?desde=1')).j.docs.length, 2); paso('Guardar anota una sola vez, y Claude y la app lo ven');
  r = await pide('/api/entrenador/descartar', {id: agua}); assert.equal(r.s, 200); assert.equal((await tool('ver_diario', {forma: 'agua'})).total, 0); paso('descartar no guarda');
  const ch = await tool('ver_chat_app'); assert.equal(ch.total, 6); assert.equal(ch.mensajes[0].de, 'persona'); paso('Claude puede leer la conversación');

  // reglas de la persona
  assert.equal((await pide('/api/entrenador')).j.reglas, ''); assert.ok(!JSON.stringify(pedidos.at(-1).b.systemInstruction).includes('reglas_de_la_persona'));
  assert.equal((await pide('/api/entrenador/reglas', {reglas: 'x'}, 'mala-clave-xxxxx')).s, 401);
  assert.equal((await pide('/api/entrenador/reglas', {})).s, 400); assert.equal((await pide('/api/entrenador/reglas', {reglas: 'x'.repeat(8001)})).s, 400);
  assert.equal((await pide('/api/entrenador/reglas', {reglas: '  No me propongas mariscos.\n'})).j.reglas, 'No me propongas mariscos.');
  guion = [{partes: [{text: 'ya'}]}]; await pide('/api/entrenador', {texto: 'hola'});
  let s = pedidos.at(-1).b.systemInstruction.parts[0].text; assert.ok(s.indexOf('mariscos') > 0 && s.indexOf('mariscos') < s.indexOf('NO guardan')); assert.match(s, /siempre mandan/);
  await pide('/api/entrenador/limpiar', {}); assert.equal((await pide('/api/entrenador')).j.reglas, 'No me propongas mariscos.');
  assert.ok(!JSON.stringify((await pide('/api/cambios?desde=0')).j).includes('mariscos'));
  await pide('/api/entrenador/reglas', {reglas: ''}); guion = [{partes: [{text: 'ya'}]}]; await pide('/api/entrenador', {texto: 'hola'});
  s = pedidos.at(-1).b.systemInstruction.parts[0].text; assert.ok(!s.includes('mariscos') && s.includes('NO guardan')); paso('las reglas de la persona se usan al tiro y las fijas siguen mandando');

  // errores
  guion = [{estado: 429}, {partes: [{text: 'desde el otro'}]}];
  r = await pide('/api/entrenador', {texto: 'hola'}); assert.equal(ult(r).texto, 'desde el otro'); assert.equal(pedidos.at(-1).modelo, 'dos'); paso('sin cupo en un modelo, sigue con el otro');
  const antes = r.j.chat.length;
  guion = [{estado: 429}, {estado: 429}]; r = await pide('/api/entrenador', {texto: 'hola'}); assert.equal(r.s, 429); assert.match(r.j.error, /cupo/);
  guion = [{estado: 400, msg: 'API key not valid'}]; r = await pide('/api/entrenador', {texto: 'hola'}); assert.equal(r.s, 502); assert.match(r.j.error, /clave/);
  guion = [{partes: []}, {partes: []}]; r = await pide('/api/entrenador', {texto: 'hola'}); assert.equal(r.s, 502);
  guion = [{partes: [fc('guardar_pesaje', {peso: 5}), fc('borrar_rutina', {nombre: 'x'})]}, {partes: [{text: 'ese peso no calza'}]}];
  r = await pide('/api/entrenador', {texto: 'peso 5'}); assert.equal(ult(r).propuesta, undefined); assert.equal(r.j.chat.length, antes + 2);
  const fr = pedidos.at(-1).b.contents.at(-1).parts; assert.match(fr[0].functionResponse.response.resultado.error, /entre 20 y 350/); assert.match(fr[1].functionResponse.response.resultado.error, /No existe/);
  assert.equal((await pide('/api/entrenador', {texto: ''})).s, 400); assert.equal((await pide('/api/entrenador', {fotos: [{mime: 'text/html', data: 'QQ=='}]})).s, 400); paso('errores claros, y no puede usar herramientas que no le tocan');
  r = await pide('/api/entrenador/limpiar', {}); assert.deepEqual(r.j.chat, []); assert.equal((await pide('/api/entrenador')).j.chat.length, 0); paso('borrar la conversación');
  console.log(`\nTodo bien: ${n} pasos.`);
} catch (e) { console.error(e, '\n', log.slice(-3000)); process.exitCode = 1; }
finally { try { process.kill(-W.pid); } catch (e) {} falso.close(); setTimeout(() => { rmSync(dir, {recursive: true, force: true}); process.exit(); }, 1500); }
