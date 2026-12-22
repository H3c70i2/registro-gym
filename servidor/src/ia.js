// Conexión con el modelo que hace de entrenador dentro de la app.
// entrenador.js solo conoce la forma común de abajo, así que para cambiar a otro proveedor (por ejemplo Claude)
// se agrega aquí otro objeto con las mismas funciones y se elige con PROVEEDOR_IA en wrangler.toml.
//
// Mensajes, en orden:
//   {rol: 'persona', texto, fotos: [{mime, data}]}          data va en base64
//   {rol: 'entrenador', texto, llamadas: [{id, nombre, args}], crudo}
//   {rol: 'herramientas', resultados: [{id, nombre, resultado}]}
// crudo es la respuesta tal como la mandó el proveedor: Gemini exige devolver sus firmas de razonamiento sin tocarlas.

// tipo: 'cupo' | 'clave' | 'ocupado' | 'modelo' | 'zona' | 'bloqueo' | 'otro'. Con cupo, ocupado y modelo se prueba el modelo siguiente.
export class ErrorIA extends Error {
  constructor(tipo, detalle) { super(detalle || tipo); this.tipo = tipo; }
}

// Gemini acepta solo una parte de JSON Schema: sin additionalProperties y con nullable en vez de ['number', 'null']
function esquemaGemini(s) {
  if (Array.isArray(s)) return s.map(esquemaGemini);
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'additionalProperties') continue;
    if (k === 'type' && Array.isArray(v)) { o.type = v.find(x => x !== 'null'); if (v.includes('null')) o.nullable = true; continue; }
    if (k === 'properties') { o.properties = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, esquemaGemini(x)])); continue; }
    o[k] = k === 'items' ? esquemaGemini(v) : v;
  }
  return o;
}

const gemini = {
  nombre: 'Gemini',
  listo: env => !!env.GEMINI_API_KEY,
  modelos: env => String(env.MODELOS_GEMINI || 'gemini-3.5-flash-lite').split(',').map(x => x.trim()).filter(Boolean),
  async pedir(env, modelo, {sistema, mensajes, herramientas}) {
    const contents = mensajes.map(m => {
      if (m.rol === 'entrenador') return m.crudo || {role: 'model', parts: [{text: m.texto || '…'}]};
      if (m.rol === 'herramientas') return {role: 'user', parts: m.resultados.map(r => ({functionResponse: {...(r.id ? {id: r.id} : {}), name: r.nombre, response: {resultado: r.resultado}}}))};
      return {role: 'user', parts: [...(m.fotos || []).map(f => ({inlineData: {mimeType: f.mime, data: f.data}})), {text: m.texto || 'Mira la foto.'}]};
    });
    const cuerpo = {systemInstruction: {parts: [{text: sistema}]}, contents};
    if (herramientas.length) cuerpo.tools = [{functionDeclarations: herramientas.map(h => ({name: h.name, description: h.description,
      ...(Object.keys(h.inputSchema.properties).length ? {parameters: esquemaGemini(h.inputSchema)} : {})}))}];
    let r;
    try {
      r = await fetch(`${env.URL_GEMINI || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`,
        {method: 'POST', headers: {'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY}, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(60e3)});
    } catch (e) { throw new ErrorIA('ocupado', 'sin respuesta: ' + e.name); }
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const m = String(j?.error?.message || ''), d = `${r.status} ${m}`.slice(0, 500);
      if (r.status === 429) throw new ErrorIA('cupo', d);
      if (r.status === 404) throw new ErrorIA('modelo', d);
      if (r.status >= 500) throw new ErrorIA('ocupado', d);
      if (/location is not supported/i.test(m)) throw new ErrorIA('zona', d);
      if (r.status === 401 || r.status === 403 || /api key/i.test(m)) throw new ErrorIA('clave', d);
      throw new ErrorIA('otro', d);
    }
    const c = j?.candidates?.[0], partes = c?.content?.parts || [];
    const texto = partes.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
    const llamadas = partes.filter(p => p.functionCall).map(p => ({id: p.functionCall.id, nombre: p.functionCall.name, args: p.functionCall.args || {}}));
    if (!texto && !llamadas.length) throw new ErrorIA('bloqueo', j?.promptFeedback?.blockReason || c?.finishReason || 'respuesta vacía');
    return {texto, llamadas, crudo: {role: 'model', parts: partes}};
  }
};

const PROVEEDORES = {gemini};
export const proveedorIA = env => PROVEEDORES[env.PROVEEDOR_IA || 'gemini'] || gemini;
