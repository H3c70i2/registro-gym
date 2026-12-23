// Motor de cálculo: hace en el celular lo que antes hacían las macros del Excel.
// Junta el historial que vino del Excel (una sola vez) con todo lo que se anota en la app,
// y arma los datos que usa la pestaña Progreso: series, volumen por músculo, 1RM, estándares,
// comidas, sueño, báscula y somatotipo.
(function (raiz) {
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const aFecha = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const lunes = f => { const d = aFecha(f); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
  const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
  const fraccion = h => { if (!h) return null; const m = /^(\d{1,2}):(\d{2})/.exec(h); return m ? (+m[1] * 60 + +m[2]) / 1440 : null; };
  const mod1 = x => ((x % 1) + 1) % 1;

  // ---- reglas (las mismas fórmulas del Excel)
  function rm1(peso, reps, rm) {
    if (peso == null || reps == null || !rm) return null;
    if (reps > rm.repsMax) return null;
    if (rm.formula === 'Epley') return peso * (1 + reps / 30);
    if (rm.formula === 'Brzycki') return peso * 36 / (37 - reps);
    return peso * (1 + 0.025 * reps);
  }
  function cuenta(ej, tipo, reps, rir, c) {
    if (!ej || tipo === 'Calentamiento') return 'No';
    if (reps == null) return c.sinReps === 'Sí' ? 'Sí' : 'No';
    if (reps < c.repsMin || reps > c.repsMax) return 'No';
    if (rir == null) return c.sinRIR === 'Sí' ? 'Sí' : 'No';
    return (rir < 0 || rir > c.rirMax) ? 'No' : 'Sí';
  }
  // ejercicio -> [[grupo, factor, participación, directa]]
  function relDe(ej, motor) {
    const r = motor.rel[ej];
    if (r) return Object.entries(r).filter(([, p]) => p[0] > 0 || p[2]).map(([g, p]) => [g, Math.max(0, p[0]), p[1], p[2]]);
    const g = motor.prin[ej];
    return g ? [[g, motor.prim, 'Principal', true]] : [];
  }
  function volumen(fecha, ej, motor) {
    const sem = lunes(fecha);
    return relDe(ej, motor).map(([g, f, p, d]) => [sem, g, p, d ? 1 : 0, f]);
  }
  // plan semanal: rutinas [{nombre, ejercicios:[{ej, series,...}]}] y dias [7 x nombre de rutina o null], de lunes a domingo
  // -> {grupo: series ponderadas planificadas en la semana} (la misma cuenta que hace el Excel con tblRutinas × tblFrecuencia)
  function planVolumen(rutinas, dias, motor, grupos) {
    const out = {};
    for (const g of grupos || []) out[g] = 0;
    if (!motor) return out;
    const porNombre = {}; for (const r of rutinas || []) porNombre[r.nombre] = r;
    for (const d of dias || []) {
      const r = d && porNombre[d]; if (!r) continue;
      for (const e of r.ejercicios || []) {
        const n = num(e.series) || 0;
        for (const [g, f] of relDe(e.ej, motor)) out[g] = (out[g] || 0) + n * f;
      }
    }
    return out;
  }
  function somatotipo(m) {
    const t = m['Talla (cm) *'], p = m['Peso (kg) *'];
    const tr = m['Pl. tríceps *'], sb = m['Pl. subescapular *'], sp = m['Pl. supraespinal *'], pa = m['Pl. pantorrilla *'];
    const bc = m['Per. brazo contraído *'], pp = m['Per. pantorrilla *'], h = m['Diám. húmero *'], fe = m['Diám. fémur *'];
    let endo = null, meso = null, ecto = null;
    if ([t, tr, sb, sp].every(v => v != null)) {
      const x = (tr + sb + sp) * 170.18 / t;
      endo = Math.max(0.1, -0.7182 + 0.1451 * x - 0.00068 * x * x + 0.0000014 * x * x * x);
    }
    if ([t, tr, pa, bc, pp, h, fe].every(v => v != null))
      meso = Math.max(0.1, 0.858 * h + 0.601 * fe + 0.188 * (bc - tr / 10) + 0.161 * (pp - pa / 10) - 0.131 * t + 4.5);
    if (p != null && t != null) {
      const ip = t / Math.cbrt(p);
      ecto = Math.max(0.1, ip >= 40.75 ? 0.732 * ip - 28.58 : ip > 38.25 ? 0.463 * ip - 17.63 : 0.1);
    }
    return {Endomorfia: endo, Mesomorfia: meso, Ectomorfia: ecto};
  }
  const NIVELES = ['Novato', 'Principiante', 'Intermedio', 'Avanzado', 'Competitivo'];
  function nivel(row, cols, r1, pesoCorp) {
    const i = n => cols.indexOf(n);
    const f = row[i('Medida')] === '× peso corporal' ? (pesoCorp || 0) : 1;
    const k = NIVELES.map(n => (num(row[i(n)]) || 0) * f);
    const hay = NIVELES.some(n => num(row[i(n)]) != null);
    const n = k.filter(x => x > 0 && r1 >= x).length;
    const sig = k.find(x => x > 0 && x > r1);
    row[i('Tu 1RM (90 días)')] = r1;
    row[i('Tu nivel')] = !hay ? 'Sin niveles' : r1 === 0 ? 'Sin 1RM' : n === 0 ? 'Bajo Novato' : NIVELES[n - 1];
    row[i('Siguiente nivel (kg)')] = sig != null ? Math.round(sig * 10) / 10 : null;
    row[i('Te faltan (kg)')] = sig != null ? Math.round((sig - r1) * 10) / 10 : null;
  }

  // ---- ¿este registro ya venía en el historial del Excel?
  function yaEnExcel(r, tBase) { return !!(r.descargada && tBase && r.descargada <= tBase); }

  // base: {generado, config, plan, ejercicios, tablas} importado una vez del Excel (puede ser null)
  // app: {sesiones, pesajes, diario} guardados en el celular; alim: Map alimento -> fila; motor: reglas del Excel
  // opts.plan: {rutinas, dias} del plan activo de la app; si viene, reemplaza el plan que traía el Excel
  function construir(base, app, motor, alim, hoy, opts) {
    hoy = hoy || new Date();
    opts = opts || {};
    const D = base ? JSON.parse(JSON.stringify(base)) : {config: {}, plan: {}, ejercicios: {}, tablas: {}};
    const T = D.tablas;
    const tBase = base && base.generado ? new Date(String(base.generado).replace(' ', 'T')).getTime() : 0;
    const tabla = (n, cols) => { if (!T[n]) T[n] = {c: cols, f: []}; return T[n]; };
    const agregar = (n, cols, obj) => { const t = tabla(n, cols); t.f.push(t.c.map(c => obj[c] === undefined ? null : obj[c])); };
    const nuevos = {sesiones: 0, series: 0, pesajes: 0, registros: 0};

    const C_SES = ['IDSesión', 'Fecha', 'Rutina', 'Lugar', 'Inicio', 'Fin', 'Esfuerzo (1-10)', 'Energía (1-10)', 'Fatiga (1-10)', 'Nota', 'Duración (min)'];
    const C_SER = ['IDSesión', 'Fecha', 'Ejercicio', 'Serie', 'Tipo', 'Peso (kg)', 'Reps', 'Segundos', 'RIR', 'Tonelaje (kg)', '1RM est. (kg)', 'Cuenta para volumen'];
    const C_VOL = ['Semana', 'Grupo', 'Participación', 'Directa', 'Ponderada'];
    let id = 0;
    for (const r of tabla('tblSesiones', C_SES).f) { const v = +r[0]; if (v > id) id = v; }

    // sesiones y series
    const ses = [...(app.sesiones || [])].filter(s => s.estado !== 'borrador' && !yaEnExcel(s, tBase))
      .sort((a, b) => (a.fecha + (a.inicio || '')).localeCompare(b.fecha + (b.inicio || '')));
    for (const s of ses) {
      id++;
      const ini = fraccion(s.inicio), fin = fraccion(s.fin);
      agregar('tblSesiones', C_SES, {'IDSesión': id, 'Fecha': s.fecha, 'Rutina': s.rutina || 'Sesión libre', 'Lugar': s.lugar || null,
        'Inicio': ini, 'Fin': fin, 'Esfuerzo (1-10)': s.esfuerzo, 'Energía (1-10)': s.energia, 'Fatiga (1-10)': s.fatiga, 'Nota': s.nota || null,
        'Duración (min)': ini != null && fin != null ? Math.round(mod1(fin - ini) * 1440) : null});
      nuevos.sesiones++;
      for (const e of s.ejercicios || []) {
        let k = 0;
        for (const x of e.series || []) {
          if (!x.hecha) continue;
          k++;
          const peso = num(x.peso), reps = e.modo === 'seg' ? null : num(x.reps), seg = e.modo === 'seg' ? num(x.seg) : null, rir = num(x.rir);
          const cv = motor ? cuenta(e.ej, x.tipo || 'Efectiva', reps, rir, motor.criterios) : (x.tipo === 'Calentamiento' ? 'No' : 'Sí');
          agregar('tblSeries', C_SER, {'IDSesión': id, 'Fecha': s.fecha, 'Ejercicio': e.ej, 'Serie': k, 'Tipo': x.tipo || 'Efectiva',
            'Peso (kg)': peso, 'Reps': reps, 'Segundos': seg, 'RIR': rir,
            'Tonelaje (kg)': peso != null && reps != null ? peso * reps : null,
            '1RM est. (kg)': motor ? rm1(peso, reps, motor.rm) : null, 'Cuenta para volumen': cv});
          nuevos.series++;
          if (cv === 'Sí' && motor) for (const v of volumen(s.fecha, e.ej, motor)) agregar('tblVolDatos', C_VOL, {Semana: v[0], Grupo: v[1], 'Participación': v[2], Directa: v[3], Ponderada: v[4]});
          if (!D.ejercicios[e.ej] && motor) { const g = motor.prin[e.ej]; if (g) D.ejercicios[e.ej] = [g, '']; }
        }
      }
    }

    // báscula
    for (const p of app.pesajes || []) {
      if (yaEnExcel(p, tBase)) continue;
      agregar('tblBascula', ['Fecha', 'Hora', 'Peso (kg)', 'Grasa (%)', 'Agua (%)', 'Músculo (kg)', 'Masa musculoesquelética (kg)', 'Hueso (kg)', 'Proteína (%)', 'Grasa visceral', 'Basal (kcal)'],
        {'Fecha': p.fecha, 'Hora': fraccion(p.hora), 'Peso (kg)': p.peso, 'Grasa (%)': p.grasa, 'Agua (%)': p.agua, 'Músculo (kg)': p.musculo,
         'Masa musculoesquelética (kg)': p.mme, 'Hueso (kg)': p.hueso, 'Proteína (%)': p.proteina, 'Grasa visceral': p.visceral, 'Basal (kcal)': p.basal});
      nuevos.pesajes++;
    }

    // registros del diario
    for (const r of app.diario || []) {
      if (yaEnExcel(r, tBase)) continue;
      const v = {}; for (const [c, , x] of r.campos || []) v[c] = x;
      if (r.forma === 'comida') {
        const a = alim && alim.get(v['Alimento']), g = num(v['Gramos']);
        const e = r.macros, ek = [null, 'k', 'p', 'c', 'g'];   // macros estimados del registro si el alimento no está en la base
        const m = i => a && g != null && a[i] != null ? a[i] * g / 100 : !a && e && e[ek[i]] != null ? +e[ek[i]] : null;
        agregar('tblComidas', ['Fecha', 'Calorías (kcal)', 'Proteína (g)', 'Carbohidratos (g)', 'Grasa (g)'],
          {'Fecha': v['Fecha'] || r.fecha, 'Calorías (kcal)': m(1), 'Proteína (g)': m(2), 'Carbohidratos (g)': m(3), 'Grasa (g)': m(4)});
      } else if (r.forma === 'sueno') {
        const a = fraccion(v['Acostarse']), d = fraccion(v['Despertar']);
        agregar('tblSueno', ['Fecha', 'Calidad (1-10)', 'Pulso en reposo', 'HRV (ms)', 'Horas'],
          {'Fecha': v['Fecha'] || r.fecha, 'Calidad (1-10)': num(v['Calidad (1-10)']), 'Pulso en reposo': num(v['Pulso en reposo']), 'HRV (ms)': num(v['HRV (ms)']),
           'Horas': a != null && d != null ? mod1(d - a) * 24 : null});
      } else if (r.forma === 'cardio' || r.forma === 'pasos') {
        agregar('tblCardio', ['Fecha', 'Actividad', 'Minutos', 'Distancia (km)', 'Pasos'],
          {'Fecha': v['Fecha'] || r.fecha, 'Actividad': v['Actividad'] || null, 'Minutos': num(v['Minutos']), 'Distancia (km)': num(v['Distancia (km)']), 'Pasos': num(v['Pasos'])});
      } else if (r.forma === 'medidas') {
        const t = tabla('tblAntropometria', ['Fecha']);
        const o = {...v, Fecha: v['Fecha'] || r.fecha};
        for (const k of Object.keys(o)) if (/\*|^Pl\.|^Per\.|^Diám\./.test(k)) o[k] = num(o[k]);
        Object.assign(o, somatotipo(o));
        t.f.push(t.c.map(c => o[c] === undefined ? null : o[c]));
      } else continue;
      nuevos.registros++;
    }

    // cuánto suma cada serie a cada músculo, por ejercicio registrado: {ejercicio: [[grupo, factor, directa]]}
    if (motor && T.tblSeries) {
      const iE = T.tblSeries.c.indexOf('Ejercicio');
      D.relaciones = {};
      for (const r of T.tblSeries.f) if (r[iE] && !D.relaciones[r[iE]]) D.relaciones[r[iE]] = relDe(r[iE], motor).map(([g, f, , d]) => [g, f, d ? 1 : 0]);
    }

    // estándares: 1RM de los últimos 90 días con todas las series
    const est = T.tblEstandares;
    if (est && T.tblSeries) {
      const sc = T.tblSeries.c, iE = sc.indexOf('Ejercicio'), iF = sc.indexOf('Fecha'), iR = sc.indexOf('1RM est. (kg)');
      const desde = new Date(hoy); desde.setDate(desde.getDate() - 90); const dDesde = ymd(desde);
      const mejor = {};
      for (const r of T.tblSeries.f) { const x = num(r[iR]); if (x != null && String(r[iF]).slice(0, 10) >= dDesde) mejor[r[iE]] = Math.max(mejor[r[iE]] || 0, x); }
      let pesoCorp = null;
      if (T.tblBascula) { const b = T.tblBascula, i = b.c.indexOf('Peso (kg)'), j = b.c.indexOf('Fecha'); let uf = ''; for (const r of b.f) if (r[i] != null && String(r[j]) >= uf) { uf = String(r[j]); pesoCorp = +r[i]; } }
      for (const r of est.f) nivel(r, est.c, mejor[r[est.c.indexOf('Ejercicio')]] || 0, pesoCorp);
    }

    // plan de la app: volumen planificado, rutinas y veces por semana
    const pl = opts.plan;
    if (pl && (pl.dias || []).some(Boolean)) {
      const grupos = T.tblLimites ? T.tblLimites.f.map(r => r[T.tblLimites.c.indexOf('Grupo muscular')]).filter(Boolean) : [];
      D.plan = planVolumen(pl.rutinas, pl.dias, motor, grupos);
      const usadas = {}; for (const d of pl.dias) if (d) usadas[d] = (usadas[d] || 0) + 1;
      const C_RUT = ['Rutina', 'Orden', 'Ejercicio', 'Series', 'Reps mín.', 'Reps máx.', 'Carga (kg)', 'RIR', 'Descanso (s)', 'Técnica especial', 'Nota'];
      T.tblRutinas = {c: C_RUT, f: []};
      for (const r of pl.rutinas || []) {
        if (!usadas[r.nombre]) continue;
        (r.ejercicios || []).forEach((e, k) => T.tblRutinas.f.push([r.nombre, k + 1, e.ej, num(e.series), num(e.rmin), num(e.rmax), num(e.carga), num(e.rir), num(e.desc), e.tec || null, e.nota || null]));
      }
      T.tblFrecuencia = {c: ['Rutina', 'Veces por semana'], f: Object.entries(usadas)};
      D.planApp = pl.nombre || true;
    }

    D.generado = ymd(hoy) + ' ' + pad(hoy.getHours()) + ':' + pad(hoy.getMinutes());
    D.base = base ? base.generado : null;
    D.nuevos = nuevos;
    return D;
  }

  raiz.MOTOR = {construir, rm1, cuenta, volumen, somatotipo, lunes, relDe, planVolumen};
})(typeof window !== 'undefined' ? window : globalThis);
