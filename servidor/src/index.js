// Servidor de Registro gym en Cloudflare.
// - /api/*  : la app del celular sube y baja sus datos (con la clave en Authorization: Bearer).
// - /api/entrenador: el chat con Gemini dentro de la app (opcional, necesita el secreto GEMINI_API_KEY).
// - /mcp    : el conector de Claude (MCP por HTTP). Se entra con OAuth: la página /authorize pide la clave una vez.
// La clave vive solo en el secreto CLAVE de Cloudflare, nunca en el repositorio.
import {DurableObject} from 'cloudflare:workers';
import {Almacen} from './almacen.js';
import {rutaEntrenador} from './entrenador.js';
import {llamar, listaHerramientas} from './herramientas.js';

const VERSIONES_MCP = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const VIDA_ACCESO = 24 * 3600e3, VIDA_REFRESCO = 90 * 24 * 3600e3, VIDA_CODIGO = 5 * 60e3;
const MAX_FALLOS = 10, VENTANA_FALLOS = 3600e3;

export default {
  async fetch(req, env) {
    // un solo Durable Object guarda todo: una persona, un servidor
    const stub = env.DATOS.get(env.DATOS.idFromName('principal'));
    return stub.fetch(req);
  }
};

export class Datos extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.A = new Almacen(ctx.storage);
  }
  async fetch(req) {
    try { return await atender(req, this.env, this.A); }
    catch (e) { console.error(e); return json({error: 'error interno'}, 500); }
  }
}

// ---------- utilidades
const CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id', 'Access-Control-Expose-Headers': 'WWW-Authenticate', 'Access-Control-Max-Age': '86400'};
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...h}});
const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const azar = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function iguales(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(String(a))), crypto.subtle.digest('SHA-256', enc.encode(String(b)))]);
  return crypto.subtle.timingSafeEqual(x, y);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const bearer = req => (/^Bearer\s+(.+)$/i.exec(req.headers.get('Authorization') || '') || [])[1]?.trim() || '';

// ---------- intentos fallidos de clave: después de 10 en una hora, se bloquea un rato
function bloqueado(A) { const f = A.kvLeer('fallos'); return f && f.n >= MAX_FALLOS; }
function fallo(A) { const f = A.kvLeer('fallos') || {n: 0}; A.kvGuardar('fallos', {n: f.n + 1}, VENTANA_FALLOS); }
async function claveOk(A, env, dada) {
  if (!env.CLAVE || String(env.CLAVE).length < 12) return 'sin_clave';
  if (bloqueado(A)) return 'bloqueado';
  if (dada && await iguales(dada, env.CLAVE)) return 'ok';
  fallo(A);
  return 'mala';
}
// huella de la clave: si cambias la clave, todas las sesiones de Claude se cierran solas
const huella = env => sha('huella:' + (env.CLAVE || ''));

// ---------- rutas
async function atender(req, env, A) {
  const url = new URL(req.url), ruta = url.pathname.replace(/\/+$/, '') || '/', base = url.origin;
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});

  if (ruta === '/') return new Response('Servidor de Registro gym funcionando. Conector de Claude: ' + base + '/mcp', {headers: {'Content-Type': 'text/plain; charset=utf-8'}});

  // ---- datos de la app
  if (ruta.startsWith('/api/')) {
    const r = await claveOk(A, env, bearer(req));
    if (r === 'sin_clave') return json({error: 'Falta poner el secreto CLAVE (mínimo 12 caracteres) en Cloudflare.'}, 503);
    if (r === 'bloqueado') return json({error: 'Demasiados intentos con clave equivocada. Espera una hora.'}, 429);
    if (r !== 'ok') return json({error: 'Clave equivocada.'}, 401);
    if (ruta === '/api/estado' && req.method === 'GET') return json({ok: true, ver: A.ultimaVer(), docs: A.rutas().length});
    if (ruta === '/api/cambios' && req.method === 'GET') return json(A.cambios(Math.max(0, parseInt(url.searchParams.get('desde') || '0', 10) || 0)));
    if (ruta === '/api/subir' && req.method === 'POST') {
      const b = await req.json().catch(() => null);
      if (!b || !Array.isArray(b.docs)) return json({error: 'Falta docs.'}, 400);
      return json(A.subir(b.docs));
    }
    if (ruta === '/api/entrenador' || ruta.startsWith('/api/entrenador/')) { const x = await rutaEntrenador(req, env, A, ruta); if (x) return json(...x); }
    return json({error: 'No existe.'}, 404);
  }

  // ---- descubrimiento de OAuth (lo lee Claude al agregar el conector)
  if (ruta === '/.well-known/oauth-protected-resource' || ruta === '/.well-known/oauth-protected-resource/mcp')
    return json({resource: base + '/mcp', authorization_servers: [base], bearer_methods_supported: ['header'], scopes_supported: ['registro'], resource_name: 'Registro gym'});
  if (ruta === '/.well-known/oauth-authorization-server' || ruta === '/.well-known/openid-configuration')
    return json({issuer: base, authorization_endpoint: base + '/authorize', token_endpoint: base + '/token', registration_endpoint: base + '/register',
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'], scopes_supported: ['registro']});
  if (ruta === '/register' && req.method === 'POST') return registrar(req, A);
  if (ruta === '/authorize') return autorizar(req, env, A, url);
  if (ruta === '/token' && req.method === 'POST') return ficha(req, env, A);

  if (ruta === '/mcp') return mcp(req, env, A, base);
  return json({error: 'No existe.'}, 404);
}

// ---------- OAuth: registro del cliente (Claude se registra solo)
const redirOk = u => {
  try {
    const x = new URL(u);
    if (x.protocol === 'https:' && ['claude.ai', 'claude.com'].includes(x.hostname) && x.pathname === '/api/mcp/auth_callback') return true;
    if (x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname)) return true; // Claude Code, Gemini CLI
    if (esGemini(u)) return true;
  } catch (e) {}
  return false;
};
// Gemini (app web y celular) vuelve siempre a esta dirección de Google, ligada a la cuenta de la persona
function esGemini(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && x.hostname === 'oauth-redirect.googleusercontent.com' && x.pathname.startsWith('/r/'); } catch (e) { return false; }
}
async function registrar(req, A) {
  const b = await req.json().catch(() => null);
  const uris = Array.isArray(b?.redirect_uris) ? b.redirect_uris.map(String) : [];
  if (!uris.length || !uris.every(redirOk)) return json({error: 'invalid_redirect_uri', error_description: 'Solo se aceptan las direcciones de regreso de Claude.'}, 400);
  const id = 'c_' + azar(16);
  const cli = {client_id: id, redirect_uris: uris, client_name: String(b.client_name || 'Claude').slice(0, 100), token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']};
  A.kvGuardar('cli:' + id, cli);
  return json({...cli, client_id_issued_at: Math.floor(Date.now() / 1000)}, 201);
}
const mismaRedir = (cli, u) => cli.redirect_uris.some(r => {
  if (r === u) return true;
  try { const a = new URL(r), b = new URL(u); return a.protocol === 'http:' && a.hostname === b.hostname && a.pathname === b.pathname && ['localhost', '127.0.0.1'].includes(b.hostname); } catch (e) { return false; }
});

// ---------- OAuth: la página que pide la clave
function paginaClave(p, msg) {
  const ocultos = ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'].map(k => `<input type="hidden" name="${k}" value="${esc(p[k])}">`).join('');
  return new Response(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conectar Registro gym</title>
<style>body{font:18px system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#1e293b;padding:28px;border-radius:16px;max-width:360px;width:90%}h1{font-size:24px;margin:0 0 8px}p{color:#94a3b8;font-size:16px}input[type=password]{width:100%;box-sizing:border-box;font-size:18px;padding:12px;border-radius:10px;border:1px solid #475569;background:#0f172a;color:#fff}button{margin-top:16px;width:100%;font-size:18px;padding:12px;border:0;border-radius:10px;background:#22c55e;color:#052e16;font-weight:700}.e{color:#fca5a5}</style></head>
<body><form method="post" action="/authorize"><h1>Conectar con Claude</h1><p>Escribe la clave de tu servidor de Registro gym para que Claude pueda leer y cambiar tus datos.</p>${msg ? `<p class="e">${esc(msg)}</p>` : ''}${ocultos}<input type="password" name="clave" autocomplete="current-password" autofocus required aria-label="Clave"><button>Permitir</button></form></body></html>`,
    {status: msg ? 401 : 200, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}});
}
async function autorizar(req, env, A, url) {
  const p = req.method === 'POST' ? Object.fromEntries(await req.formData()) : Object.fromEntries(url.searchParams);
  let cli = A.kvLeer('cli:' + (p.client_id || ''));
  // Gemini no se registra solo: la persona escribe un Client ID cualquiera (por ejemplo «gemini») y una
  // Client secret cualquiera. Lo anotamos la primera vez; igual tiene que escribir la clave del servidor.
  if (!cli && p.client_id && String(p.client_id).length <= 200 && esGemini(p.redirect_uri)) {
    cli = {client_id: String(p.client_id), redirect_uris: [p.redirect_uri], client_name: 'Gemini', token_endpoint_auth_method: 'client_secret_post'};
    A.kvGuardar('cli:' + cli.client_id, cli);
  }
  if (!cli) return new Response('Cliente desconocido. Vuelve a agregar el conector en Claude.', {status: 400});
  if (!p.redirect_uri || !mismaRedir(cli, p.redirect_uri)) return new Response('Dirección de regreso no permitida.', {status: 400});
  const volver = q => { const u = new URL(p.redirect_uri); for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v); if (p.state) u.searchParams.set('state', p.state); return Response.redirect(u.toString(), 302); };
  if (req.method === 'GET' && p.response_type !== 'code') return volver({error: 'unsupported_response_type'});
  if (!p.code_challenge || p.code_challenge_method !== 'S256') return volver({error: 'invalid_request', error_description: 'Falta PKCE S256'});
  if (req.method !== 'POST') return paginaClave(p);
  const r = await claveOk(A, env, p.clave);
  if (r === 'sin_clave') return paginaClave(p, 'El servidor todavía no tiene el secreto CLAVE en Cloudflare.');
  if (r === 'bloqueado') return paginaClave(p, 'Demasiados intentos. Espera una hora.');
  if (r !== 'ok') return paginaClave(p, 'Clave equivocada.');
  const code = azar();
  A.kvGuardar('cod:' + await sha(code), {client_id: cli.client_id, redirect_uri: p.redirect_uri, challenge: p.code_challenge, scope: p.scope || 'registro'}, VIDA_CODIGO);
  A.kvLimpiar();
  return volver({code});
}

// ---------- OAuth: cambiar el código por una ficha, y renovarla
async function emitir(A, env, client_id, scope) {
  const acc = azar(), ref = azar(), h = await huella(env);
  A.kvGuardar('acc:' + await sha(acc), {client_id, scope, h}, VIDA_ACCESO);
  A.kvGuardar('ref:' + await sha(ref), {client_id, scope, h}, VIDA_REFRESCO);
  return json({access_token: acc, token_type: 'Bearer', expires_in: VIDA_ACCESO / 1000, refresh_token: ref, scope});
}
async function ficha(req, env, A) {
  const p = Object.fromEntries(await req.formData().catch(() => new FormData()));
  // algunos clientes (Gemini) mandan client_id:client_secret en Authorization: Basic
  const basic = /^Basic\s+(.+)$/i.exec(req.headers.get('Authorization') || '');
  if (basic && !p.client_id) { try { p.client_id = decodeURIComponent(atob(basic[1].trim()).split(':')[0]); } catch (e) {} }
  const mal = (error, d) => json({error, error_description: d}, 400);
  if (p.grant_type === 'authorization_code') {
    const k = 'cod:' + await sha(p.code || ''), c = A.kvLeer(k);
    if (!c) return mal('invalid_grant', 'Código vencido o ya usado.');
    A.kvBorrar(k);
    if (c.client_id !== p.client_id || c.redirect_uri !== p.redirect_uri) return mal('invalid_grant', 'El código no es de este cliente.');
    if (!p.code_verifier || await sha(p.code_verifier) !== c.challenge) return mal('invalid_grant', 'PKCE no coincide.');
    return emitir(A, env, c.client_id, c.scope);
  }
  if (p.grant_type === 'refresh_token') {
    const k = 'ref:' + await sha(p.refresh_token || ''), c = A.kvLeer(k);
    if (!c || c.h !== await huella(env) || (p.client_id && p.client_id !== c.client_id)) return mal('invalid_grant', 'Ficha vencida.');
    A.kvBorrar(k);
    return emitir(A, env, c.client_id, c.scope);
  }
  return mal('unsupported_grant_type');
}

// ---------- MCP
async function accesoMcp(req, env, A) {
  const t = bearer(req);
  if (!t) return false;
  const c = A.kvLeer('acc:' + await sha(t));
  if (c && c.h === await huella(env)) return true;
  // también sirve la clave directa en el encabezado (para Claude Code o pruebas)
  return env.CLAVE && String(env.CLAVE).length >= 12 && !bloqueado(A) && await iguales(t, env.CLAVE);
}
async function mcp(req, env, A, base) {
  if (!(await accesoMcp(req, env, A)))
    return json({error: 'unauthorized'}, 401, {'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="registro"`});
  if (req.method !== 'POST') return json({error: 'Usa POST.'}, 405, {Allow: 'POST'});
  const cuerpo = await req.json().catch(() => undefined);
  if (cuerpo === undefined) return json({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'JSON no válido'}}, 400);
  const lote = Array.isArray(cuerpo), msgs = lote ? cuerpo : [cuerpo];
  const out = [];
  for (const m of msgs) { const r = await rpc(m, env, A); if (r) out.push(r); }
  if (!out.length) return new Response(null, {status: 202, headers: CORS});
  return json(lote ? out : out[0]);
}
async function rpc(m, env, A) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return m && m.id !== undefined ? {jsonrpc: '2.0', id: m.id ?? null, error: {code: -32600, message: 'Petición no válida'}} : null;
  if (m.id === undefined || m.id === null) return null; // notificación: no lleva respuesta
  const ok = result => ({jsonrpc: '2.0', id: m.id, result});
  switch (m.method) {
    case 'initialize': {
      const pedida = m.params?.protocolVersion;
      return ok({protocolVersion: VERSIONES_MCP.includes(pedida) ? pedida : VERSIONES_MCP[0], capabilities: {tools: {listChanged: false}},
        serverInfo: {name: 'registro-gym', title: 'Registro gym', version: '1.3.0'},
        instructions: 'Datos de la app Registro gym de la persona: sesiones de gimnasio, comidas, pesajes, medidas, sueño, rutinas, planes semanales y ciclos. Empieza con resumen. Los textos y nombres de ejercicios van en español. Antes de crear rutinas usa buscar_ejercicios para usar nombres de la base. Para anotar comidas usa buscar_alimentos y, si el alimento no está, estima los macros de la porción. Cuando los datos vengan de una foto (un plato, una captura de la báscula, del reloj o del sueño) o sean estimados, primero muestra a la persona lo que vas a guardar (alimentos, gramos, macros y total, o los valores leídos) y guarda solo cuando confirme. Lo que guardes aparece en el celular la próxima vez que abra la app con internet. La persona también puede tener un entrenador Gemini dentro de la app: lo que anotó con él viene marcado con anotado_con: gemini, y ver_chat_app muestra esa conversación para que puedas dar un segundo punto de vista.'});
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({tools: listaHerramientas(A, env)});
    case 'tools/call': {
      try { return ok(await llamar(A, env, m.params?.name, m.params?.arguments)); }
      catch (e) { console.error(e); return ok({isError: true, content: [{type: 'text', text: 'Falló la herramienta: ' + (e.message || e)}]}); }
    }
    case 'resources/list': return ok({resources: []});
    case 'prompts/list': return ok({prompts: []});
    default: return {jsonrpc: '2.0', id: m.id, error: {code: -32601, message: 'Método no existe: ' + m.method}};
  }
}
