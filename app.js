/* =================================================================
   CUADERNO DOCENTE — app.js
   Config, capa de datos (cache local + cola offline), y pantallas.
   ================================================================= */

const CONFIG = {
  // Pega aquí la URL /exec de tu implementación de Apps Script
  API_URL: 'PEGA_AQUI_TU_URL_DE_APPS_SCRIPT_/exec',
  CICLO: '2026-2027',
  APP_VERSION: 'v55'
};
// Restaura la URL guardada ANTES de cualquier intento de conexión al arrancar
(function () {
  const saved = localStorage.getItem('cd_api_url');
  if (saved) CONFIG.API_URL = saved;
})();

const ESTATUS_ASISTENCIA = ['Presente', 'Ausente', 'Retardo', 'Justificado'];
const TIPOS_DIARIO = [
  { id: 'nota', label: 'Nota' },
  { id: 'avance', label: 'Avance' },
  { id: 'pendiente', label: 'Pendiente' },
  { id: 'incidencia', label: 'Incidencia' }
];
const TRIMESTRES = ['Trimestre 1', 'Trimestre 2', 'Trimestre 3'];

/* ---------------- Calendario de trimestres ----------------
   La asistencia solo guarda la fecha; el trimestre al que pertenece sale de estas fechas.
   inicio..fin = el trimestre para calificaciones; finAsistencia = último día en que se pasa lista
   (en el 3er trimestre los alumnos siguen asistiendo dos semanas después del fin).
   Lo que se guarde en Admin › Trimestres (hoja "Trimestres") manda; esto es solo el valor de partida. */
const CALENDARIO_DEFECTO = {
  '2026-2027': {
    'Trimestre 1': { inicio: '2026-10-01', fin: '2026-11-13' },
    'Trimestre 2': { inicio: '2026-11-16', fin: '2027-03-05' },
    'Trimestre 3': { inicio: '2027-03-08', fin: '2027-06-18', finAsistencia: '2027-07-02' }
  }
};
function calendarioTrimestres() {
  const guardados = Store.merged('Trimestres').filter(t => t.cicloEscolar === CONFIG.CICLO);
  const base = CALENDARIO_DEFECTO[CONFIG.CICLO] || {};
  return TRIMESTRES.map(tri => {
    const g = guardados.filter(t => t.trimestre === tri).pop();
    const d = base[tri] || {};
    const inicio = (g && g.inicio) || d.inicio || '';
    const fin = (g && g.fin) || d.fin || '';
    const finAsistencia = (g && g.finAsistencia) || (g && g.fin) || d.finAsistencia || fin;
    return { trimestre: tri, inicio, fin, finAsistencia, id: g ? g.id : null, guardado: !!g };
  });
}
function rangoTrimestre(tri) { return calendarioTrimestres().find(c => c.trimestre === tri) || null; }
function fechaEnRango(fecha, rango) { return !!(rango && rango.inicio && rango.finAsistencia && fecha >= rango.inicio && fecha <= rango.finAsistencia); }
function trimestreDeFecha(iso) { const c = calendarioTrimestres().find(x => fechaEnRango(iso, x)); return c ? c.trimestre : null; }
// El trimestre en curso: el que contiene hoy; entre trimestres (o en vacaciones) el último que ya empezó; antes del primero, el 1.
function trimestreActual(hoy) {
  hoy = hoy || todayISO();
  const cal = calendarioTrimestres();
  const dentro = cal.find(c => fechaEnRango(hoy, c));
  if (dentro) return dentro.trimestre;
  const iniciados = cal.filter(c => c.inicio && c.inicio <= hoy);
  return iniciados.length ? iniciados[iniciados.length - 1].trimestre : TRIMESTRES[0];
}
/* ---------------- Parciales (cortes dentro de un trimestre) ----------------
   Un parcial NO cambia el trimestre: es un corte por fechas. Solo se guardan las fechas en que EMPIEZAN los parciales
   2, 3...; el Parcial 1 empieza siempre con el trimestre y cada parcial termina el día antes de que empiece el siguiente
   (el último, al terminar la asistencia del trimestre). Un trimestre sin cortes no tiene parciales: se trabaja completo.
   El trimestre se sigue calculando con TODAS sus actividades; el parcial muestra lo mismo restringido a sus fechas. */
function diaAntes(iso) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
function cortesDe(tri) {   // filas guardadas (sin validar), por fecha
  return Store.merged('Parciales').filter(p => p.cicloEscolar === CONFIG.CICLO && p.trimestre === tri && p.inicio).sort((a, b) => a.inicio.localeCompare(b.inicio));
}
function parcialesDe(tri) {
  const r = rangoTrimestre(tri);
  if (!r || !r.inicio || !r.finAsistencia) return [];
  const validos = [];
  cortesDe(tri).forEach(c => {   // un corte fuera del trimestre, repetido o desordenado se ignora
    const previo = validos.length ? validos[validos.length - 1].inicio : r.inicio;
    if (c.inicio > previo && c.inicio <= r.finAsistencia) validos.push(c);
  });
  if (!validos.length) return [];
  const inicios = [r.inicio].concat(validos.map(c => c.inicio));
  return inicios.map((ini, i) => ({
    id: i === 0 ? 'P1:' + tri : validos[i - 1].id, trimestre: tri, nombre: 'Parcial ' + (i + 1), orden: i + 1, inicio: ini,
    fin: i < inicios.length - 1 ? diaAntes(inicios[i + 1]) : r.finAsistencia
  }));
}
// El parcial seleccionado (ctx.periodo) del trimestre en pantalla; null = "Todo el trimestre"
function periodoActivo(tri) {
  if (!ctx.periodo) return null;
  return parcialesDe(tri || ctx.trimestre).find(p => p.id === ctx.periodo) || null;
}
function periodoDeFecha(iso, tri) { const p = parcialesDe(tri).find(x => iso >= x.inicio && iso <= x.fin); return p ? p.id : ''; }
function etiquetaPeriodo() { const p = periodoActivo(); return p ? `${ctx.trimestre} · ${p.nombre}` : ctx.trimestre; }
function cambiarTrimestre(t) { ctx.trimestre = t; ctx.periodo = periodoDeFecha(todayISO(), t); renderCurrentView(); }
// Fechas con las que se cuenta la asistencia de una clave: 'Trimestre N', id de un parcial o 'CICLO' (todo, sin fechas)
function rangoAsistencia(clave) {
  if (!clave || clave === 'CICLO') return null;
  if (TRIMESTRES.includes(clave)) { const r = rangoTrimestre(clave); return r && r.inicio && r.finAsistencia ? { inicio: r.inicio, finAsistencia: r.finAsistencia } : null; }
  for (const t of TRIMESTRES) { const p = parcialesDe(t).find(x => x.id === clave); if (p) return { inicio: p.inicio, finAsistencia: p.fin }; }
  return null;
}
function selectorPeriodoHTML() {
  const ps = parcialesDe(ctx.trimestre);
  if (!ps.length) return '';
  const sel = periodoActivo() ? ctx.periodo : '';
  return `<select id="ctxPeriodo" onchange="ctx.periodo=this.value; renderCurrentView();">
      <option value="" ${sel === '' ? 'selected' : ''}>Todo el trimestre</option>
      ${ps.map(p => `<option value="${esc(p.id)}" ${sel === p.id ? 'selected' : ''}>${esc(p.nombre)} · desde ${fmtFechaCorta(p.inicio)}</option>`).join('')}
    </select>`;
}
// Una actividad con fecha fuera del parcial que se está viendo no aparece ahí: se avisa para que no parezca que se perdió
function avisoFueraDeParcial(fecha) {
  const p = periodoActivo();
  if (!p || !fecha || (fecha >= p.inicio && fecha <= p.fin)) return '';
  const donde = parcialesDe(ctx.trimestre).find(x => fecha >= x.inicio && fecha <= x.fin);
  return `Su fecha (${fmtFechaCorta(fecha)}) cae fuera de ${p.nombre}: ` + (donde ? `la verás en ${donde.nombre} y en "Todo el trimestre".` : 'solo la verás en "Todo el trimestre".');
}
function quitarPorId(hoja, id) {
  Store.data[hoja] = (Store.data[hoja] || []).filter(r => r.id !== id);
  Store.queue[hoja] = (Store.queue[hoja] || []).filter(r => r.id !== id);
}
function rangosParaServidor() {
  const tri = calendarioTrimestres().filter(c => c.inicio && c.finAsistencia).map(c => ({ t: c.trimestre, d: c.inicio, h: c.finAsistencia }));
  const par = [];
  TRIMESTRES.forEach(t => parcialesDe(t).forEach(p => par.push({ t: p.id, d: p.inicio, h: p.fin })));
  return tri.concat(par);
}
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fmtFechaCorta(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${Number(m[3])} ${MESES_CORTOS[Number(m[2]) - 1]} ${m[1]}` : '—'; }
const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
const MODULOS = [
  { modulo: 1, inicio: '07:00', fin: '07:50' },
  { modulo: 2, inicio: '07:50', fin: '08:40' },
  { modulo: 3, inicio: '08:40', fin: '09:30' },
  { modulo: 4, inicio: '10:00', fin: '10:50' },
  { modulo: 5, inicio: '10:50', fin: '11:40' },
  { modulo: 6, inicio: '11:40', fin: '12:30' },
  { modulo: 7, inicio: '12:30', fin: '13:20' },
  { modulo: 8, inicio: '13:40', fin: '14:30' },
  { modulo: 9, inicio: '14:30', fin: '15:20' },
  { modulo: 10, inicio: '15:20', fin: '16:10' },
  { modulo: 11, inicio: '16:40', fin: '17:30' },
  { modulo: 12, inicio: '17:30', fin: '18:20' },
  { modulo: 13, inicio: '18:20', fin: '19:10' },
  { modulo: 14, inicio: '19:10', fin: '20:00' }
];
const RECESOS = [{ inicio: '09:30', fin: '10:00', label: '9:30–10:00' }, { inicio: '16:10', fin: '16:40', label: '4:10–4:40' }];
function estadoHorarioActual() {
  const ahora = new Date();
  const diaIdx = ahora.getDay();
  if (diaIdx === 0 || diaIdx === 6) return { estado: 'fuera' };
  const dia = DIAS_SEMANA[diaIdx - 1];
  const hhmm = String(ahora.getHours()).padStart(2, '0') + ':' + String(ahora.getMinutes()).padStart(2, '0');
  const mod = MODULOS.find(m => hhmm >= m.inicio && hhmm < m.fin);
  if (mod) return { estado: 'clase', dia, modulo: mod.modulo, horaTxt: `${mod.inicio}–${mod.fin}` };
  const receso = RECESOS.find(r => hhmm >= r.inicio && hhmm < r.fin);
  if (receso) return { estado: 'receso', dia, horaTxt: receso.label };
  return { estado: 'fuera', dia };
}
function tarjetaHorarioActual() {
  const info = estadoHorarioActual();
  if (info.estado === 'receso') return `<div class="card-flat muted" style="text-align:center;">☕ Receso (${info.horaTxt})</div>`;
  if (info.estado !== 'clase') return '';
  const entry = Store.merged('Horario').find(h => h.dia === info.dia && Number(h.modulo) === info.modulo);
  if (!entry) return '';
  if (entry.tipo === 'muerta') return `<div class="card-flat" style="text-align:center;">Módulo ${info.modulo} (${info.horaTxt}) · Hora muerta</div>`;
  if (entry.tipo === 'apoyo') return `<div class="card-flat" style="text-align:center;">Módulo ${info.modulo} (${info.horaTxt}) · Hora de apoyo</div>`;
  const grupo = Store.data.Grupos.find(g => g.id === entry.grupoId);
  if (!grupo) return '';
  return `<div class="card" style="border-color:var(--accent);">
    <div class="row between">
      <div><div class="muted">Ahora · Módulo ${info.modulo} (${info.horaTxt})</div><strong>${esc(grupo.grado)}${esc(grupo.grupo)} · ${esc(grupo.asignatura)}</strong></div>
      <button class="btn small" onclick="ctx.grupoId='${grupo.id}'; goTo('asistencia')">Ir a Asistencia</button>
    </div>
  </div>`;
}

/* ---------------------------------------------------------------
   CAPA DE DATOS: cache local (localStorage) + cola de sincronización
   --------------------------------------------------------------- */
const Store = {
  data: { Grupos: [], Alumnos: [], Asistencia: [], Encuadres: [], Calificaciones: [], Incidencias: [], Diario: [], Actividades: [], Diagnosticos: [], Horario: [], Proyectos: [], ProyectoEquipos: [], ProyectoSesiones: [], ProyectoNotas: [], Planeaciones: [], Trimestres: [], Parciales: [], RubricaCriterios: [], RubricaValores: [] },
  queue: { Borrar: [], Asistencia: [], Calificaciones: [], Incidencias: [], Diario: [], Grupos: [], Alumnos: [], Actividades: [], Diagnosticos: [], Horario: [], Proyectos: [], ProyectoEquipos: [], ProyectoSesiones: [], ProyectoNotas: [], Planeaciones: [], Trimestres: [], Parciales: [], RubricaCriterios: [], RubricaValores: [] },
  // Estructura vacía completa: se usa al recibir datos del servidor, para que una
  // pestaña que aún no exista allá (backend sin actualizar) nunca deje un hueco aquí.
  emptyData() {
    return { Grupos: [], Alumnos: [], Asistencia: [], Encuadres: [], Calificaciones: [], Incidencias: [], Diario: [], Actividades: [], Diagnosticos: [], Horario: [], Proyectos: [], ProyectoEquipos: [], ProyectoSesiones: [], ProyectoNotas: [], Planeaciones: [], Trimestres: [], Parciales: [], RubricaCriterios: [], RubricaValores: [] };
  },

  load() {
    try {
      const d = localStorage.getItem('cd_data');
      if (d) this.data = Object.assign({}, this.data, JSON.parse(d));
      const q = localStorage.getItem('cd_queue');
      if (q) this.queue = Object.assign({}, this.queue, JSON.parse(q));
    } catch (e) { console.warn('No se pudo leer cache local', e); }
  },
  persist() {
    localStorage.setItem('cd_data', JSON.stringify(this.data));
    localStorage.setItem('cd_queue', JSON.stringify(this.queue));
    updateSyncDot();
  },
  pendingCount() {
    return Object.values(this.queue).reduce((a, arr) => a + arr.length, 0);
  },

  upsertLocal(sheet, obj) {
    if (!obj.id) obj.id = 'local_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    if (!this.data[sheet]) this.data[sheet] = [];
    const arr = this.data[sheet];
    const idx = arr.findIndex(r => r.id === obj.id);
    if (idx >= 0) arr[idx] = { ...arr[idx], ...obj }; else arr.push(obj);
    return obj.id;
  },

  enqueue(sheet, obj) {
    if (!this.queue[sheet]) this.queue[sheet] = [];
    // Si ya había una versión pendiente del mismo registro (p.ej. lo marcaste Presente
    // y lo corregiste a Ausente antes de que la primera terminara de sincronizar),
    // la REEMPLAZA en vez de dejarla ahí — nunca debe haber dos versiones peleando.
    const idx = this.queue[sheet].findIndex(r => r.id === obj.id);
    if (idx >= 0) this.queue[sheet][idx] = obj; else this.queue[sheet].push(obj);
    this.persist();
  },

  activeGrupos() { return this.data.Grupos.filter(g => g.activo === true || g.activo === 'TRUE' || g.activo === 'VERDADERO'); },
  alumnosDeGrupo(grupoId) { return this.data.Alumnos.filter(a => a.grupoId === grupoId && (a.activo === true || a.activo === 'TRUE' || a.activo === 'VERDADERO')); },
  encuadre(asignatura, trimestre) {
    return this.data.Encuadres.filter(e => e.asignatura === asignatura && e.trimestre === trimestre && (e.activo === true || e.activo === 'TRUE' || e.activo === 'VERDADERO'));
  },
  // Combina lo ya sincronizado con lo pendiente de la cola SIN duplicar:
  // un registro recién capturado vive en ambos arreglos hasta que sincroniza,
  // así que se combina por id (la versión de la cola, más reciente, gana).
  merged(sheet) {
    const map = new Map();
    (this.data[sheet] || []).forEach(r => map.set(r.id, r));
    (this.queue[sheet] || []).forEach(r => map.set(r.id, r));
    return Array.from(map.values());
  }
};
Store.load();

/* ---------------------------------------------------------------
   JSONP client — GET con callback, evita problemas de CORS
   --------------------------------------------------------------- */
let _jsonpCounter = 0;
function jsonp(action, params = {}) {
  return new Promise((resolve, reject) => {
    if (!CONFIG.API_URL || CONFIG.API_URL.indexOf('PEGA_AQUI') === 0) {
      reject(new Error('offline-config'));
      return;
    }
    const cbName = '_jsonp_cb_' + (++_jsonpCounter);
    const timeout = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, 20000);
    function cleanup() {
      clearTimeout(timeout);
      delete window[cbName];
      const s = document.getElementById(cbName);
      if (s) s.remove();
    }
    window[cbName] = (res) => { cleanup(); resolve(res); };
    const qs = new URLSearchParams({ action, callback: cbName, ...params });
    const script = document.createElement('script');
    script.id = cbName;
    script.src = CONFIG.API_URL + '?' + qs.toString();
    script.onerror = () => { cleanup(); reject(new Error('network')); };
    document.body.appendChild(script);
  });
}

/* ---------------------------------------------------------------
   SINCRONIZACIÓN
   --------------------------------------------------------------- */
let syncing = false;
let _renderSafeTimer = null;
function renderCurrentViewSafe(delay) {
  clearTimeout(_renderSafeTimer);
  _renderSafeTimer = setTimeout(() => {
    const activo = document.activeElement;
    const enCampo = activo && ['INPUT', 'SELECT', 'TEXTAREA'].includes(activo.tagName);
    if (enCampo) { renderCurrentViewSafe(800); return; } // sigues escribiendo: espera y reintenta
    renderCurrentView();
  }, delay || 150);
}
async function refreshFromServer() {
  try {
    const res = await jsonp('getAll');
    if (res && res.ok) {
      Store.data = Object.assign({}, Store.emptyData(), res.data);
      // Lo que se borró aquí y el servidor aún no confirma NO debe reaparecer al actualizar
      (Store.queue.Borrar || []).forEach(b => { if (Store.data[b.hoja]) Store.data[b.hoja] = Store.data[b.hoja].filter(r => r.id !== b.id); });
      Store.persist();
      toast('Datos actualizados');
      renderCurrentViewSafe();
    }
  } catch (e) { /* seguimos con lo local */ }
}

// Un borrado se manda al servidor con reintento: si no hay internet queda pendiente (sobrevive a cerrar la app y a
// "actualizar") y se confirma después. Antes se mandaba una sola vez y, si fallaba, el dato reaparecía.
const ACCION_BORRADO = { Calificaciones: 'deleteCalificacion', Actividades: 'deleteActividad', Asistencia: 'deleteAsistencia',
  Diario: 'deleteDiario', Diagnosticos: 'deleteDiagnostico', Horario: 'deleteHorario', Parciales: 'deleteParcial' };
function borrarConReintento(hoja, id) {
  if (!Store.queue.Borrar) Store.queue.Borrar = [];
  if (!Store.queue.Borrar.some(b => b.hoja === hoja && b.id === id)) Store.queue.Borrar.push({ hoja, id });
  Store.persist();
  scheduleSyncPending();
}

async function syncPending(manual) {
  if (syncing) { if (manual) toast('Ya está sincronizando…'); return; }
  if (Store.pendingCount() === 0) { updateSyncDot(); if (manual) toast('No hay nada pendiente'); return; }
  if (!navigator.onLine) { updateSyncDot(); if (manual) toast('Sin conexión detectada'); return; }
  syncing = true;
  updateSyncDot();
  const CHUNK_SIZE = 15; // evita URLs demasiado largas en el JSONP
  try {
    // Primero los borrados pendientes (el servidor ignora el que ya no exista, así que repetirlos es seguro)
    for (const b of (Store.queue.Borrar || []).slice()) {
      const res = await jsonp(ACCION_BORRADO[b.hoja], { id: b.id });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó un borrado');
      Store.queue.Borrar = Store.queue.Borrar.filter(x => x !== b);
      Store.persist();
    }
    const categorias = [
      { key: 'Asistencia', campo: 'asistencia' },
      { key: 'Calificaciones', campo: 'calificaciones' },
      { key: 'Incidencias', campo: 'incidencias' },
      { key: 'Diario', campo: 'diario' }
    ];
    for (const cat of categorias) {
      const items = Store.queue[cat.key].slice();
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        const payload = { asistencia: [], calificaciones: [], incidencias: [], diario: [] };
        payload[cat.campo] = chunk;
        const res = await jsonp('sync', { data: JSON.stringify(payload) });
        if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó ' + cat.key);
        // Se borran de la cola SOLO las versiones exactas que se mandaron (por referencia,
        // no por id): si mientras el servidor respondía llegó una corrección más nueva del
        // mismo registro, "enqueue" ya la puso en su lugar — y esa nueva se queda intacta
        // para la siguiente sincronización, en vez de borrarse por error junto con la vieja.
        const sentSet = new Set(chunk);
        Store.queue[cat.key] = Store.queue[cat.key].filter(r => !sentSet.has(r));
        Store.persist();
      }
    }
    for (const g of Store.queue.Grupos.slice()) {
      const res = await jsonp('saveGrupo', { data: JSON.stringify(g) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó el grupo');
      Store.queue.Grupos = Store.queue.Grupos.filter(x => x !== g);
    }
    for (const a of Store.queue.Alumnos.slice()) {
      const res = await jsonp('saveAlumno', { data: JSON.stringify(a) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó el alumno');
      Store.queue.Alumnos = Store.queue.Alumnos.filter(x => x !== a);
    }
    for (const act of Store.queue.Actividades.slice()) {
      const res = await jsonp('saveActividad', { data: JSON.stringify(act) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó la actividad');
      Store.queue.Actividades = Store.queue.Actividades.filter(x => x !== act);
    }
    for (const d of Store.queue.Diagnosticos.slice()) {
      const res = await jsonp('saveDiagnostico', { data: JSON.stringify(d) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó el diagnóstico');
      Store.queue.Diagnosticos = Store.queue.Diagnosticos.filter(x => x !== d);
    }
    for (const h of Store.queue.Horario.slice()) {
      const res = await jsonp('saveHorario', { data: JSON.stringify(h) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó el horario');
      Store.queue.Horario = Store.queue.Horario.filter(x => x !== h);
    }
    for (const pl of Store.queue.Planeaciones.slice()) {
      const res = await jsonp('savePlaneacionCarpeta', { data: JSON.stringify(pl) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó la carpeta de planeaciones');
      Store.queue.Planeaciones = Store.queue.Planeaciones.filter(x => x !== pl);
    }
    for (const rc of Store.queue.RubricaCriterios.slice()) {
      const res = await jsonp('saveRubricaCriterio', { data: JSON.stringify(rc) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó el criterio de la rúbrica');
      Store.queue.RubricaCriterios = Store.queue.RubricaCriterios.filter(x => x !== rc);
    }
    for (const rv of Store.queue.RubricaValores.slice()) {
      const res = await jsonp('saveRubricaValor', { data: JSON.stringify(rv) });
      if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó la calificación de la rúbrica');
      Store.queue.RubricaValores = Store.queue.RubricaValores.filter(x => x !== rv);
    }
    // Proyectos: en orden (proyecto → equipos → sesiones → notas). Cada elemento se
    // quita de la cola solo cuando el servidor confirma, para no perder nada si se corta.
    const tablasProyecto = [
      { hoja: 'Proyectos', accion: 'saveProyecto', txt: 'el proyecto' },
      { hoja: 'ProyectoEquipos', accion: 'saveProyectoEquipo', txt: 'el equipo' },
      { hoja: 'ProyectoSesiones', accion: 'saveProyectoSesion', txt: 'la sesión' },
      { hoja: 'ProyectoNotas', accion: 'saveProyectoNota', txt: 'la nota' }
    ];
    for (const t of tablasProyecto) {
      const pendientes = (Store.queue[t.hoja] || []).slice();
      for (const item of pendientes) {
        const res = await jsonp(t.accion, { data: JSON.stringify(item) });
        if (!res || !res.ok) throw new Error((res && res.error) || 'el servidor no confirmó ' + t.txt);
        Store.queue[t.hoja] = Store.queue[t.hoja].filter(x => x !== item);
      }
    }
    // El calendario va al final: si fallara, no debe impedir que se sincronice nada más
    for (const t of (Store.queue.Trimestres || []).slice()) {
      const res = await jsonp('saveTrimestre', { data: JSON.stringify(t) });
      if (!res || !res.ok) throw new Error('No se pudo guardar el calendario de trimestres' + (res && res.error ? ': ' + res.error : ''));
      Store.queue.Trimestres = Store.queue.Trimestres.filter(x => x !== t);
    }
    for (const pr of (Store.queue.Parciales || []).slice()) {
      const res = await jsonp('saveParcial', { data: JSON.stringify(pr) });
      if (!res || !res.ok) throw new Error('No se pudo guardar el calendario de parciales' + (res && res.error ? ': ' + res.error : ''));
      Store.queue.Parciales = Store.queue.Parciales.filter(x => x !== pr);
    }
    Store.persist();
    toast('Sincronizado ✓');
    await refreshFromServer();
  } catch (e) {
    console.warn('Sync falló, se reintentará', e);
    if (manual) toast('Error al sincronizar: ' + e.message);
  } finally {
    syncing = false;
    updateSyncDot();
  }
}

function updateSyncDot() {
  const dot = document.getElementById('syncDot');
  if (!dot) return;
  if (!navigator.onLine) { dot.className = 'sync-dot offline'; dot.title = 'Sin conexión — capturando localmente'; return; }
  if (Store.pendingCount() > 0) { dot.className = 'sync-dot pending'; dot.title = Store.pendingCount() + ' cambios por sincronizar'; return; }
  dot.className = 'sync-dot'; dot.title = 'Todo sincronizado';
}
window.addEventListener('online', syncPending);
window.addEventListener('offline', updateSyncDot);
setInterval(syncPending, 30000);
let _syncDebounceTimer = null;
function scheduleSyncPending() {
  // Agrupa varias capturas seguidas en una sola sincronización, en vez de
  // perseguir cada toque individual — evita que la pantalla repinte de más
  // mientras estás capturando rápido (ej. pase de lista completo).
  clearTimeout(_syncDebounceTimer);
  _syncDebounceTimer = setTimeout(() => syncPending(), 1500);
}
// Refresca la tarjeta de "módulo actual" cada minuto si estamos en el panorama general
setInterval(() => { if (currentView === 'dashboard' && !ctx.grupoId) renderCurrentViewSafe(); }, 60000);

/* ---------------------------------------------------------------
   UI helpers
   --------------------------------------------------------------- */
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}
function openModal(html) {
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalOverlay').classList.add('show');
}
function closeModal() { document.getElementById('modalOverlay').classList.remove('show'); }
document.getElementById('modalOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'modalOverlay') closeModal();
});
function uid() { return 'id_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function dateToISO(d) { const tz = d.getTimezoneOffset(); return new Date(d.getTime() - tz * 60000).toISOString().slice(0, 10); }
function todayISO() { return dateToISO(new Date()); }
function esc(s) { return (s ?? '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// Categorías de "nota particular" — cada una con su color y su nombre.
// El nombre SIEMPRE acompaña al color (nunca es la única pista), para quien
// tenga dificultad para distinguir colores.
const CATEGORIAS_NOTA = {
  especial:  { color: '#2F5C82', label: 'Caso especial', icono: '🧩' },
  salud:     { color: '#B5533C', label: 'Salud',         icono: '⚕' },
  conducta:  { color: '#D9B72E', label: 'Conducta',      icono: '⚠' },
  sobresale: { color: '#4C7A5E', label: 'Sobresale',     icono: '★' },
  otro:      { color: '#C48A34', label: 'Otro',          icono: '📌' }
};
function categoriaNota(alumnoId) {
  const a = Store.data.Alumnos.find(x => x.id === alumnoId);
  if (!a || !a.notas || !String(a.notas).trim()) return null;
  return CATEGORIAS_NOTA[a.notaCategoria] || CATEGORIAS_NOTA.especial;
}
// Punto discreto junto al nombre cuando el alumno tiene una nota particular
// (nunca muestra el contenido aquí, solo el color + nombre de categoría).
function tieneNota(alumnoId) { return !!categoriaNota(alumnoId); }
function puntoNota(alumnoId) {
  const c = categoriaNota(alumnoId);
  // El ícono distingue la categoría por su FORMA, no solo por el color — así también
  // funciona para quien tenga dificultad para distinguir colores.
  return c ? `<span class="nota-dot" style="background:${c.color};" title="Nota: ${esc(c.label)}">${c.icono}</span>` : '';
}
// Para insertar texto libre del usuario como literal JS ('...') dentro de un atributo onclick="..."
function attrJs(s) {
  const js = (s ?? '').toString().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return js.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ---------------------------------------------------------------
   NAVEGACIÓN
   --------------------------------------------------------------- */
const NAV = [
  { id: 'dashboard', label: 'Inicio', icon: iconHome },
  { id: 'asistencia', label: 'Asistencia', icon: iconCheck },
  { id: 'calificaciones', label: 'Calif.', icon: iconStar },
  { id: 'diario', label: 'Diario', icon: iconBook },
  { id: 'clase', label: 'Clase', icon: iconDice },
  { id: 'admin', label: 'Admin', icon: iconSettings }
];
let currentView = 'dashboard';
let ctx = { grupoId: null, fecha: todayISO(), asignatura: null, trimestre: trimestreActual(), periodo: '' };
ctx.periodo = periodoDeFecha(todayISO(), ctx.trimestre);   // al abrir, el parcial en curso (si el trimestre tiene)

function iconHome(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>';}
function iconCheck(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12l5 5L20 6"/></svg>';}
function iconStar(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21 7.5 13.5 2 9h7z"/></svg>';}
function iconBook(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h11a3 3 0 013 3v13H7a3 3 0 01-3-3V4z"/><path d="M4 4v13a3 3 0 003 3"/></svg>';}
function iconSettings(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09A1.65 1.65 0 0015 4.6a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>';}
function iconDice(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="16" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="16" r="1.2" fill="currentColor"/><circle cx="16" cy="16" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/></svg>';}

function renderNav() {
  document.getElementById('bottomnav').innerHTML = NAV.map(n => `
    <button class="navbtn ${currentView === n.id ? 'active' : ''}" onclick="goTo('${n.id}')">
      ${n.icon()}<span>${n.label}</span>
    </button>`).join('');
}
function goTo(id) { currentView = id; informeAbierto = false; renderNav(); renderCurrentView(); }
function renderCurrentView() {
  const titles = { dashboard: 'Cuaderno Docente', asistencia: 'Pase de lista', calificaciones: 'Calificaciones', diario: 'Diario docente', clase: 'Herramientas de clase', admin: 'Administración' };
  document.getElementById('viewTitle').textContent = titles[currentView];
  const fns = { dashboard: viewDashboard, asistencia: viewAsistencia, calificaciones: viewCalificaciones, diario: viewDiario, clase: viewClase, admin: viewAdmin };
  try {
    renderContextRow();
    document.getElementById('views').innerHTML = `<div class="view active">${fns[currentView]()}</div>`;
    postRenderHooks();
  } catch (err) {
    // Si algo falla al dibujar, se muestra el motivo en pantalla (en vez de dejarla en blanco)
    console.error(err);
    document.getElementById('views').innerHTML = `<div class="view active"><div class="card" style="border-color:var(--danger);"><h3 style="color:var(--danger);margin-top:0;">Algo falló al dibujar esta pantalla</h3><p class="muted">Tus datos no se han perdido. Mándame una captura de este texto:</p><pre style="white-space:pre-wrap;font-size:.75rem;">${esc(String(err && err.stack || err)).slice(0, 700)}</pre></div></div>`;
  }
}

function renderContextRow() {
  const row = document.getElementById('contextRow');
  if (currentView === 'admin') { row.innerHTML = ''; return; }
  const grupos = Store.activeGrupos();
  if (currentView === 'dashboard') {
    row.innerHTML = `<select id="ctxGrupo" onchange="ctx.grupoId=this.value; renderCurrentView();">
        <option value="">Panorama general (todos los grupos)</option>
        ${grupos.map(g => `<option value="${g.id}" ${ctx.grupoId === g.id ? 'selected' : ''}>${esc(g.escuela)} · ${esc(g.grado)}${esc(g.grupo)} · ${esc(g.asignatura)}</option>`).join('')}
      </select>
      ${ctx.grupoId ? `<select id="ctxTrimestre" onchange="cambiarTrimestre(this.value);">
          ${TRIMESTRES.map(t => `<option ${ctx.trimestre === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select>${selectorPeriodoHTML()}` : ''}`;
    return;
  }
  let html = `<select id="ctxGrupo" onchange="ctx.grupoId=this.value; renderCurrentView();">
      <option value="">Selecciona grupo…</option>
      ${grupos.map(g => `<option value="${g.id}" ${ctx.grupoId === g.id ? 'selected' : ''}>${esc(g.escuela)} · ${esc(g.grado)}${esc(g.grupo)} · ${esc(g.asignatura)}</option>`).join('')}
    </select>`;
  if (currentView === 'asistencia' || currentView === 'diario') {
    html += `<input type="date" id="ctxFecha" value="${ctx.fecha}" onchange="ctx.fecha=this.value; renderCurrentView();">`;
  }
  if (currentView === 'calificaciones') {
    html += `<select id="ctxTrimestre" onchange="cambiarTrimestre(this.value);">
        ${TRIMESTRES.map(t => `<option ${ctx.trimestre === t ? 'selected' : ''}>${t}</option>`).join('')}
      </select>${selectorPeriodoHTML()}`;
  }
  row.innerHTML = html;
}

/* ================================================================
   DASHBOARD
   ================================================================ */
function viewDashboard() {
  if (ctx.grupoId) return viewDashboardGrupo();
  const grupos = Store.activeGrupos();
  const totalAlumnos = Store.data.Alumnos.filter(a => a.activo === true || a.activo === 'TRUE' || a.activo === 'VERDADERO').length;
  const pend = Store.pendingCount();
  if (grupos.length === 0) {
    return `<div class="empty"><div class="mark-big"></div>
      <h2>Vamos a empezar</h2>
      <p class="muted">Aún no tienes grupos configurados.</p>
      <button class="btn" onclick="goTo('admin')">Configurar grupos</button>
    </div>`;
  }
  const riesgoTotal = [];
  grupos.forEach(g => { ensureResumenAsistencia(g.id); alumnosEnRiesgo(g.id).forEach(x => riesgoTotal.push({ ...x, grupo: g })); });
  riesgoTotal.sort((a, b) => b.racha - a.racha);
  return `
    ${tarjetaHorarioActual()}
    <div class="card"><div class="row between"><div><div class="muted">Grupos activos</div><h2>${grupos.length}</h2></div>
      <div><div class="muted">Alumnos</div><h2>${totalAlumnos}</h2></div>
      <div><div class="muted">Por sincronizar</div><h2 style="color:${pend ? 'var(--warn)' : 'var(--ok)'}">${pend}</h2></div></div></div>
    ${riesgoTotal.length ? `
      <div class="card" style="border-color:var(--danger);">
        <h3 style="color:var(--danger);">⚠ ${riesgoTotal.length} alumno(s) con 3+ faltas seguidas</h3>
        ${riesgoTotal.map(x => `<div class="row between" style="margin-top:6px;">
          <span>${esc(x.alumno.nombre)} <span class="muted">· ${esc(x.grupo.grado)}${esc(x.grupo.grupo)}</span></span>
          <span class="tag" style="background:var(--danger); color:#fff;">${x.racha} faltas</span>
        </div>`).join('')}
      </div>` : ''}
    <p class="muted" style="text-align:center; margin:6px 0 12px;">Selecciona un grupo arriba para ver sus estadísticas</p>
    <h3>Grupos</h3>
    ${grupos.map(g => `
      <div class="card-flat row between">
        <div><strong>${esc(g.grado)}${esc(g.grupo)}</strong> · ${esc(g.asignatura)}<br><span class="muted">${esc(g.escuela)}</span></div>
        <button class="btn small secondary" onclick="ctx.grupoId='${g.id}'; goTo('asistencia')">Pase de lista</button>
      </div>`).join('')}
    <div class="divider"></div>
    <button class="btn block secondary" onclick="syncPending(true)">Sincronizar ahora</button>
    <button class="btn block ghost" style="margin-top:8px;" onclick="refreshFromServer()">Actualizar datos del servidor</button>
  `;
}
function viewDashboardGrupo() {
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  if (!grupo) return '';
  if (informeAbierto) return viewInforme();
  ensureResumenAsistencia(ctx.grupoId);
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const riesgo = alumnosEnRiesgo(ctx.grupoId);
  const rubros = Store.encuadre(grupo.asignatura, ctx.trimestre);
  const vigentes = calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoActivo());

  const informe = alumnos.map(a => {
    const final = acumuladoAlumno(a.id, rubros, vigentes).final;
    const asis = contarAsistencia(a.id, ctx.grupoId);
    const totalAsis = asis.Presente + asis.Ausente + asis.Retardo + asis.Justificado;
    const pctAsis = totalAsis ? Math.round((asis.Presente / totalAsis) * 100) : null;
    return { nombre: a.nombre, final: rubros.length ? fmtNota(final) : '—', pctAsis: pctAsis === null ? '—' : pctAsis + '%' };
  });

  return `
    <div class="row between no-print" style="margin-bottom:4px;">
      <span class="muted">${esc(grupo.escuela)} · ${esc(grupo.grado)}${esc(grupo.grupo)} · ${esc(grupo.asignatura)} · ${alumnos.length} alumnos</span>
      <span class="row" style="gap:6px;"><button class="btn small" onclick="informeAbierto=true; renderCurrentView();">📄 Informe del ${periodoActivo() ? 'parcial' : 'trimestre'}</button>
      <button class="btn small secondary" onclick="window.print()">Imprimir / PDF</button></span>
    </div>
    <div class="card-flat muted" style="display:none;" id="printHeader">${esc(grupo.escuela)} · ${esc(grupo.grado)}${esc(grupo.grupo)} · ${esc(grupo.asignatura)} · ${alumnos.length} alumnos · ${esc(etiquetaPeriodo())}</div>
    ${riesgo.length ? `
      <div class="card" style="border-color:var(--danger);">
        <h3 style="color:var(--danger);">⚠ ${riesgo.length} alumno(s) con 3+ faltas seguidas</h3>
        ${riesgo.map(x => `<div class="row between" style="margin-top:6px;">
          <span>${esc(x.alumno.nombre)}</span>
          <span class="tag" style="background:var(--danger); color:#fff;">${x.racha} faltas</span>
        </div>`).join('')}
      </div>` : ''}
    <h3>Informe del grupo — ${esc(etiquetaPeriodo())}</h3>
    <div class="card">
      <table>
        <thead><tr><th>Alumno</th><th>${periodoActivo() ? 'Acumulado' : 'Calificación'}</th><th>% Asistencia</th></tr></thead>
        <tbody>
          ${informe.map(r => `<tr><td>${esc(r.nombre)}</td><td>${r.final}</td><td>${r.pctAsis}</td></tr>`).join('')}
        </tbody>
      </table>
      ${rubros.length === 0 ? '<p class="muted" style="margin-top:8px;">No hay encuadre configurado para esta materia/trimestre — las calificaciones se muestran vacías.</p>' : ''}
    </div>
    <h3>Asistencia acumulada</h3>
    <div class="card chart-box"><canvas id="chartAsistenciaGrupo"></canvas></div>
    <h3>% de entregas por rubro — ${esc(etiquetaPeriodo())}</h3>
    <div class="card chart-box"><canvas id="chartEntregas"></canvas></div>
    <h3>Distribución de calificaciones por rubro — ${esc(etiquetaPeriodo())}</h3>
    ${rubros.length === 0 ? '<p class="muted">No hay encuadre configurado para esta materia/trimestre.</p>' :
      rubros.map((r, i) => `
        <p class="muted" style="margin:10px 0 4px;">${esc(r.rubro)} (${r.porcentaje}%)</p>
        <div class="card chart-box" style="height:190px;"><canvas id="chartRubroDist-${i}"></canvas></div>
      `).join('')}
    <h3>Distribución de calificaciones — ${esc(etiquetaPeriodo())}</h3>
    <div class="card chart-box"><canvas id="chartDistribucion"></canvas></div>
  `;
}

const chartInstances = {};
function destroyChart(id) { if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; } }
const CHART_COLORS = { Presente: '#4C7A5E', Ausente: '#B5533C', Retardo: '#C48A34', Justificado: '#5B7EA6', accent: '#2F4A3D', line: '#DAD0BC' };

/* ---------- Encabezado fijo en las cuadrículas largas ----------
   Al bajar por la lista de alumnos, los nombres de las actividades (Calificaciones) o las
   fechas (Asistencia) se quedan fijos debajo de la barra superior. Se logra con una COPIA del
   encabezado que solo se muestra cuando el real ya salió de la pantalla: se mueve de lado junto
   con la tabla y el toque en una actividad sigue abriendo su edición. (Un encabezado "sticky"
   normal no funciona aquí porque la tabla tiene su propio desplazamiento horizontal.) */
function prepararEncabezadosFijos() {
  document.querySelectorAll('.tabla-fija').forEach(wrap => {
    const previo = wrap.previousElementSibling;
    if (previo && previo.classList.contains('encab-flotante')) return;
    const thead = wrap.querySelector('thead');
    if (!thead) return;
    const flot = document.createElement('div');
    flot.className = 'encab-flotante';
    flot.setAttribute('aria-hidden', 'true');
    const t = document.createElement('table');
    t.appendChild(thead.cloneNode(true));
    flot.appendChild(t);
    wrap.parentNode.insertBefore(flot, wrap);
  });
  actualizarEncabezadosFijos();
}
function actualizarEncabezadosFijos() {
  const barra = document.querySelector('.topbar');
  const tope = barra ? barra.getBoundingClientRect().bottom : 0;
  document.querySelectorAll('.encab-flotante').forEach(flot => {
    const wrap = flot.nextElementSibling;
    const tabla = wrap && wrap.querySelector('table');
    const thead = tabla && tabla.querySelector('thead');
    if (!thead) { flot.style.display = 'none'; return; }
    const rw = wrap.getBoundingClientRect();
    const rh = thead.getBoundingClientRect();
    // Solo se ve mientras el encabezado real quedó arriba de la pantalla y aún queda tabla por ver
    if (!(rh.top < tope && rw.bottom > tope + rh.height + 24)) { flot.style.display = 'none'; return; }
    const orig = thead.querySelectorAll('th');
    const anchos = Array.prototype.map.call(orig, th => th.getBoundingClientRect().width);   // primero se lee…
    const ancho = tabla.offsetWidth;
    flot.style.display = 'block';                                                            // …y luego se escribe
    flot.style.top = tope + 'px';
    flot.style.left = rw.left + 'px';
    flot.style.width = rw.width + 'px';
    flot.firstElementChild.style.width = ancho + 'px';
    flot.querySelectorAll('th').forEach((th, i) => {
      if (anchos[i] === undefined) return;
      th.style.width = th.style.minWidth = th.style.maxWidth = anchos[i] + 'px';
    });
    flot.scrollLeft = wrap.scrollLeft;
  });
}
let _encabPendiente = false;
function programarEncabezadosFijos() {
  if (_encabPendiente) return;
  _encabPendiente = true;
  requestAnimationFrame(() => { _encabPendiente = false; actualizarEncabezadosFijos(); });
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', programarEncabezadosFijos);
// Los eventos "scroll" no suben por el DOM: se escuchan en captura para enterarse también del desplazamiento lateral de la tabla.
if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('scroll', programarEncabezadosFijos, { capture: true, passive: true });

function postRenderHooks() {
  prepararEncabezadosFijos();
  if (currentView === 'dashboard' && ctx.grupoId && !informeAbierto) renderDashboardCharts();
  if (currentView === 'admin' && typeof adminTab !== 'undefined' && adminTab === 'perfil' && typeof perfilAlumnoId !== 'undefined' && perfilAlumnoId) {
    if (typeof renderPerfilChart === 'function') renderPerfilChart();
  }
}
function renderDashboardCharts() {
  if (typeof Chart === 'undefined') {
    ['chartAsistenciaGrupo', 'chartEntregas', 'chartDistribucion'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.parentElement.innerHTML = '<p class="muted">No se pudo cargar la librería de gráficas. Verifica tu conexión y recarga.</p>';
    });
    return;
  }
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  if (!grupo) return;
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId);

  // 1. Asistencia acumulada
  const counts = { Presente: 0, Ausente: 0, Retardo: 0, Justificado: 0 };
  alumnos.forEach(a => {
    const c = contarAsistencia(a.id, ctx.grupoId);
    counts.Presente += c.Presente; counts.Ausente += c.Ausente; counts.Retardo += c.Retardo; counts.Justificado += c.Justificado;
  });
  const elA = document.getElementById('chartAsistenciaGrupo');
  if (elA) {
    destroyChart('chartAsistenciaGrupo');
    chartInstances.chartAsistenciaGrupo = new Chart(elA, {
      type: 'doughnut',
      data: { labels: Object.keys(counts), datasets: [{ data: Object.values(counts), backgroundColor: Object.keys(counts).map(k => CHART_COLORS[k]) }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
    });
  }

  // 2. % de entregas por rubro
  const rubros = Store.encuadre(grupo.asignatura, ctx.trimestre);
  const elE = document.getElementById('chartEntregas');
  if (elE) {
    destroyChart('chartEntregas');
    const vigentesE = calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoActivo());
    const idsAlumnos = new Set(alumnos.map(a => a.id));
    const pcts = rubros.map(r => {
      if (alumnos.length === 0) return 0;
      const entregaron = new Set(vigentesE.filter(c => c.rubro === r.rubro && idsAlumnos.has(c.alumnoId)).map(c => c.alumnoId)).size;
      return Math.round((entregaron / alumnos.length) * 100);
    });
    chartInstances.chartEntregas = new Chart(elE, {
      type: 'bar',
      data: { labels: rubros.map(r => r.rubro), datasets: [{ label: '% entregó', data: pcts, backgroundColor: CHART_COLORS.accent }] },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });
  }

  // 3. Distribución de calificaciones por rubro (cuántos 10, 9, 8...)
  const calRowsTrimestre = calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoActivo()).filter(c => alumnos.some(a => a.id === c.alumnoId));
  const buckets = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  rubros.forEach((r, i) => {
    const elR = document.getElementById(`chartRubroDist-${i}`);
    if (!elR) return;
    destroyChart(`chartRubroDist-${i}`);
    const valores = calRowsTrimestre.filter(c => c.rubro === r.rubro).map(c => Math.round(Number(c.valor)));
    const counts = buckets.map(b => valores.filter(v => v === b).length);
    chartInstances[`chartRubroDist-${i}`] = new Chart(elR, {
      type: 'bar',
      data: { labels: buckets.map(String), datasets: [{ label: r.rubro, data: counts, backgroundColor: CHART_COLORS.accent }] },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }, plugins: { legend: { display: false } } }
    });
  });

  // 4. Distribución de calificaciones (aprobado/reprobado/sin calificar)
  const elD = document.getElementById('chartDistribucion');
  if (elD) {
    destroyChart('chartDistribucion');
    let aprobado = 0, reprobado = 0, sinCalificar = 0;
    const vigentesD = calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoActivo());
    alumnos.forEach(a => {
      const acum = acumuladoAlumno(a.id, rubros, vigentesD);
      if (!acum.tieneCalif) { sinCalificar++; return; }
      if (notaRedondeada(acum.final) >= 6) aprobado++; else reprobado++;   // mismo número que se muestra
    });
    chartInstances.chartDistribucion = new Chart(elD, {
      type: 'doughnut',
      data: { labels: periodoActivo() ? ['Acumulado ≥ 6', 'Acumulado < 6', 'Sin calificar'] : ['Aprobado (≥6)', 'Reprobado (<6)', 'Sin calificar'], datasets: [{ data: [aprobado, reprobado, sinCalificar], backgroundColor: [CHART_COLORS.Presente, CHART_COLORS.Ausente, CHART_COLORS.line] }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
    });
  }
}

/* ================================================================
   ASISTENCIA
   ================================================================ */
let asistVista = 'lista';
let asistSemanaInicio = null;
function lunesDe(fechaISO) {
  const d = new Date(fechaISO + 'T00:00:00');
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return dateToISO(d);
}
function sumarDias(fechaISO, n) {
  const d = new Date(fechaISO + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dateToISO(d);
}
function viewAsistencia() {
  if (!ctx.grupoId) return `<div class="empty"><p class="muted">Selecciona un grupo arriba para tomar asistencia.</p></div>`;
  const toggle = `<div class="chip-list">
      <span class="chip ${asistVista === 'lista' ? 'active' : ''}" onclick="asistVista='lista'; renderCurrentView();">Pase de lista</span>
      <span class="chip ${asistVista === 'grid' ? 'active' : ''}" onclick="asistVista='grid'; renderCurrentView();">Cuadrícula semanal</span>
    </div>`;
  return toggle + (asistVista === 'grid' ? viewAsistenciaGrid() : viewAsistenciaLista());
}
function viewAsistenciaLista() {
  ensureResumenAsistencia(ctx.grupoId);
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (alumnos.length === 0) return `<div class="empty"><p class="muted">Este grupo no tiene alumnos activos. Agrégalos en Admin.</p></div>`;

  const existentes = {};
  Store.merged('Asistencia').forEach(r => {
    if (r.grupoId === ctx.grupoId && r.fecha === ctx.fecha) existentes[r.alumnoId] = r;
  });

  return `
    <div class="row between" style="margin-bottom:10px;">
      <span class="muted">${alumnos.length} alumnos · ${ctx.fecha}</span>
      <div class="row">
        <button class="btn small ghost" onclick="verResumenAsistencia()">Ver resumen</button>
        <button class="btn small" onclick="marcarTodosPresente()">Todos presentes</button>
      </div>
    </div>
    <p class="muted" style="text-align:center; font-size:.78rem; margin-bottom:8px;">Cada marca se guarda al instante, no hace falta botón de guardar</p>
    <div id="rosterList">
      ${alumnos.map(a => rosterRow(a, existentes[a.id])).join('')}
    </div>
  `;
}
function viewAsistenciaGrid() {
  ensureResumenAsistencia(ctx.grupoId);
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (alumnos.length === 0) return `<div class="empty"><p class="muted">Este grupo no tiene alumnos activos.</p></div>`;
  if (!asistSemanaInicio) asistSemanaInicio = lunesDe(todayISO());
  const dias = [0, 1, 2, 3, 4].map(i => sumarDias(asistSemanaInicio, i));
  const nombresDia = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
  const registros = Store.merged('Asistencia').filter(r => r.grupoId === ctx.grupoId);

  return `
    <div class="row between" style="margin:10px 0;">
      <button class="btn small ghost" onclick="asistSemanaInicio=sumarDias(asistSemanaInicio,-7); renderCurrentView();">← Anterior</button>
      <span class="muted">${dias[0]} al ${dias[4]}</span>
      <button class="btn small ghost" onclick="asistSemanaInicio=sumarDias(asistSemanaInicio,7); renderCurrentView();">Siguiente →</button>
    </div>
    <p class="muted" style="text-align:center; font-size:.8rem;">Toca una celda para cambiar el estatus (vacío → P → A → R → J → vacío)</p>
    <div class="tabla-fija" style="overflow-x:auto; margin-top:8px;">
    <table style="min-width:480px;">
      <thead><tr>
        <th style="position:sticky; left:0; background:var(--paper); min-width:140px;">Alumno</th>
        ${dias.map((f, i) => `<th style="min-width:54px; text-align:center;">${nombresDia[i]}<br><span style="font-weight:400; font-size:.68rem;">${f.slice(5)}</span></th>`).join('')}
      </tr></thead>
      <tbody>
        ${alumnos.map(a => `<tr>
          <td style="position:sticky; left:0; background:var(--paper-raised); font-weight:500;">${esc(a.nombre)}${puntoNota(a.id)}${rachaFaltasConsecutivas(a.id, ctx.grupoId) >= 3 ? ` <span title="3+ faltas seguidas" style="color:var(--danger);">⚠</span>` : ''}</td>
          ${dias.map(f => {
            const reg = registros.find(r => r.alumnoId === a.id && r.fecha === f);
            const est = reg ? reg.estatus : '';
            return `<td style="text-align:center;"><button class="stat ${est ? 'on' : ''}" data-s="${est}" onclick="ciclarAsistenciaCelda('${a.id}','${f}',this)">${est ? est[0] : '·'}</button></td>`;
          }).join('')}
        </tr>`).join('')}
      </tbody>
    </table>
    </div>
    <button class="btn small ghost" style="margin-top:10px;" onclick="asistSemanaInicio=lunesDe(todayISO()); renderCurrentView();">Ir a esta semana</button>
  `;
}
function ciclarAsistenciaCelda(alumnoId, fecha, el) {
  const ORDEN = ['Presente', 'Ausente', 'Retardo', 'Justificado'];
  const registro = Store.merged('Asistencia').find(r => r.alumnoId === alumnoId && r.grupoId === ctx.grupoId && r.fecha === fecha);
  const curIdx = registro ? ORDEN.indexOf(registro.estatus) : -1;
  const nextIdx = curIdx + 1;
  if (nextIdx >= ORDEN.length) {
    if (registro) {
      Store.data.Asistencia = Store.data.Asistencia.filter(r => r.id !== registro.id);
      Store.queue.Asistencia = Store.queue.Asistencia.filter(r => r.id !== registro.id);
      Store.persist();
      borrarConReintento('Asistencia', registro.id);
    }
    el.textContent = '·'; el.classList.remove('on'); el.dataset.s = '';
    return;
  }
  const nuevoEstatus = ORDEN[nextIdx];
  const row = { id: registro ? registro.id : uid(), alumnoId, grupoId: ctx.grupoId, fecha, estatus: nuevoEstatus, observacion: registro ? registro.observacion : '' };
  Store.upsertLocal('Asistencia', row);
  Store.enqueue('Asistencia', row);
  Store.persist();
  scheduleSyncPending();
  el.textContent = nuevoEstatus[0];
  el.classList.add('on');
  el.dataset.s = nuevoEstatus;
}
// En qué trimestre se cuenta la asistencia que se está viendo: en Asistencia/Diario el de la fecha elegida;
// en Panorama, Calificaciones y Perfil el trimestre seleccionado.
function triParaAsistencia() {
  if (currentView === 'asistencia' || currentView === 'diario') {
    const t = trimestreDeFecha(ctx.fecha) || ctx.trimestre;
    return periodoDeFecha(ctx.fecha, t) || t;   // el parcial de la fecha que ves (si hay), si no el trimestre
  }
  const p = periodoActivo();
  return p ? p.id : ctx.trimestre;
}
// tri = 'Trimestre N' | id de un parcial | 'CICLO' (todo el ciclo). Sin tri: el que corresponde a la pantalla.
function contarAsistencia(alumnoId, grupoId, tri) {
  tri = tri || triParaAsistencia();
  const rango = rangoAsistencia(tri);
  const conRango = !!rango;
  const cache = grupoId && resumenAsistenciaCache[grupoId];
  if (cache && cache[alumnoId]) {
    const r = cache[alumnoId];
    if (!conRango || !r.tri) return { Presente: r.Presente, Ausente: r.Ausente, Retardo: r.Retardo, Justificado: r.Justificado };
    // Los números por trimestre solo valen si se calcularon con el calendario ACTUAL
    const rk = resumenAsistenciaRangos[grupoId];
    const vigente = rk === undefined || rk === JSON.stringify(rangosParaServidor());
    if (vigente && r.tri[tri]) { const t = r.tri[tri]; return { Presente: t.Presente, Ausente: t.Ausente, Retardo: t.Retardo, Justificado: t.Justificado }; }
    // el calendario cambió y el resumen aún se está actualizando: mientras, se usa lo local
  }
  // Respaldo mientras llega el resumen del servidor: solo ve la ventana reciente local.
  const counts = { Presente: 0, Ausente: 0, Retardo: 0, Justificado: 0 };
  Store.merged('Asistencia').forEach(r => {
    if (r.alumnoId !== alumnoId || counts[r.estatus] === undefined) return;
    if (conRango && !fechaEnRango(r.fecha, rango)) return;
    counts[r.estatus]++;
  });
  return counts;
}
let resumenAsistenciaCache = {};
let resumenAsistenciaVersion = {};   // 2 = el servidor ya cuenta por trimestre
let resumenAsistenciaRangos = {};    // calendario con el que se pidió el resumen (si cambia, se vuelve a pedir)
let resumenAsistenciaCargando = {};
let resumenAsistenciaUltimoIntento = {};
let _renderDebounceTimer = null;
function renderCurrentViewDebounced() {
  renderCurrentViewSafe();
}
function ensureResumenAsistencia(grupoId) {
  if (!grupoId || resumenAsistenciaCargando[grupoId]) return;
  const rangosKey = JSON.stringify(rangosParaServidor());
  if (resumenAsistenciaCache[grupoId] && resumenAsistenciaRangos[grupoId] === rangosKey) return;
  const ahora = Date.now();
  // Si el último intento falló hace menos de un minuto, no reintentes todavía
  // (evita el bucle de reintentos infinitos cuando no hay internet).
  if (resumenAsistenciaUltimoIntento[grupoId] && (ahora - resumenAsistenciaUltimoIntento[grupoId]) < 60000) return;
  resumenAsistenciaUltimoIntento[grupoId] = ahora;
  resumenAsistenciaCargando[grupoId] = true;
  jsonp('getResumenAsistencia', { grupoId, rangos: rangosKey })
    .then(res => {
      resumenAsistenciaCargando[grupoId] = false;
      if (res && res.ok) { resumenAsistenciaCache[grupoId] = res.data; resumenAsistenciaVersion[grupoId] = res.v || 1; resumenAsistenciaRangos[grupoId] = rangosKey; renderCurrentViewDebounced(); }
      // si no vino ok, no repintamos — nada nuevo que mostrar, y evita el bucle
    })
    .catch(() => { resumenAsistenciaCargando[grupoId] = false; /* sin repintar */ });
}
function rachaFaltasConsecutivas(alumnoId, grupoId) {
  const cache = resumenAsistenciaCache[grupoId];
  if (cache && cache[alumnoId] && typeof cache[alumnoId].racha === 'number') return cache[alumnoId].racha;
  // Respaldo local (ventana reciente) mientras llega el resumen del servidor.
  const regs = Store.merged('Asistencia')
    .filter(r => r.alumnoId === alumnoId && r.grupoId === grupoId)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  let racha = 0;
  for (let i = regs.length - 1; i >= 0; i--) {
    if (regs[i].estatus === 'Ausente') racha++; else break;
  }
  return racha;
}
function alumnosEnRiesgo(grupoId) {
  return Store.alumnosDeGrupo(grupoId)
    .map(a => ({ alumno: a, racha: rachaFaltasConsecutivas(a.id, grupoId) }))
    .filter(x => x.racha >= 3)
    .sort((a, b) => b.racha - a.racha);
}
function rosterRow(a, registro) {
  const c = contarAsistencia(a.id, ctx.grupoId);
  const estatusActual = registro ? registro.estatus : null;
  const racha = rachaFaltasConsecutivas(a.id, ctx.grupoId);
  return `<div class="roster-item" data-alumno="${a.id}" data-registro="${registro ? registro.id : ''}">
    <div class="roster-name">${esc(a.nombre)}${puntoNota(a.id)}${racha >= 3 ? ` <span title="${racha} faltas seguidas" style="color:var(--danger);">⚠</span>` : ''}<br>
      <span class="muted" style="font-size:.72rem; font-weight:400;">P:${c.Presente} · A:${c.Ausente} · R:${c.Retardo} · J:${c.Justificado}</span>
    </div>
    <div class="status-btns">
      ${ESTATUS_ASISTENCIA.map(s => `<button class="stat ${estatusActual === s ? 'on' : ''}" data-s="${s}" onclick="setEstatus('${a.id}','${s}',this)">${s[0]}</button>`).join('')}
    </div>
  </div>`;
}
function verResumenAsistencia(clave) {
  const key = clave || triParaAsistencia();
  const t = TRIMESTRES.includes(key) ? key : (TRIMESTRES.find(x => parcialesDe(x).some(p => p.id === key)) || trimestreDeFecha(ctx.fecha) || ctx.trimestre);
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const rows = alumnos.map(a => {
    const c = contarAsistencia(a.id, ctx.grupoId, key);
    const total = c.Presente + c.Ausente + c.Retardo + c.Justificado;
    const pct = total ? Math.round((c.Presente / total) * 100) : 0;
    return { nombre: a.nombre, ...c, total, pct };
  });
  const opciones = [[t, 'Todo el trimestre']].concat(parcialesDe(t).map(p => [p.id, p.nombre])).concat([['CICLO', 'Todo el ciclo']]);
  const r = rangoAsistencia(key);
  const nombre = key === 'CICLO' ? 'Todo el ciclo' : (TRIMESTRES.includes(key) ? key : ((parcialesDe(t).find(p => p.id === key) || {}).nombre || key));
  openModal(`
    <h2>Resumen de asistencia</h2>
    <div class="field"><select onchange="verResumenAsistencia(this.value)">
      ${opciones.map(([v, n]) => `<option value="${esc(v)}" ${v === key ? 'selected' : ''}>${esc(v === t ? t + ' (completo)' : n)}</option>`).join('')}
    </select></div>
    <p class="muted">${esc(nombre)}${r ? ` · del ${fmtFechaCorta(r.inicio)} al ${fmtFechaCorta(r.finAsistencia)}` : ' · todas las fechas registradas'}</p>
    <table>
      <thead><tr><th>Alumno</th><th>P</th><th>A</th><th>R</th><th>J</th><th>%</th></tr></thead>
      <tbody>
        ${rows.map(r => `<tr><td>${esc(r.nombre)}</td><td>${r.Presente}</td><td>${r.Ausente}</td><td>${r.Retardo}</td><td>${r.Justificado}</td><td>${r.total ? r.pct + '%' : '—'}</td></tr>`).join('')}
      </tbody>
    </table>
  `);
}
function setEstatus(alumnoId, estatus, btn) {
  btn.parentElement.querySelectorAll('.stat').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  const item = btn.closest('.roster-item');
  guardarUnaAsistencia(alumnoId, estatus, item);
}
function marcarTodosPresente() {
  document.querySelectorAll('#rosterList .roster-item').forEach(item => {
    const btn = item.querySelector('.stat[data-s="Presente"]');
    item.querySelectorAll('.stat').forEach(b => b.classList.remove('on'));
    btn.classList.add('on');
    guardarUnaAsistencia(item.dataset.alumno, 'Presente', item);
  });
  toast('Asistencia guardada');
}
function guardarUnaAsistencia(alumnoId, estatus, item) {
  const registroId = item ? item.dataset.registro : '';
  const row = {
    id: registroId || uid(), alumnoId, grupoId: ctx.grupoId,
    fecha: ctx.fecha, estatus, observacion: ''
  };
  Store.upsertLocal('Asistencia', row);
  Store.enqueue('Asistencia', row);
  Store.persist();
  scheduleSyncPending();
  if (item) item.dataset.registro = row.id; // para que la siguiente edición actualice, no duplique
}

/* ================================================================
   CALIFICACIONES
   ================================================================ */
let califVista = 'grid';
function abrevRubro(rubro) { return (rubro || '').trim().slice(0, 2).toUpperCase(); }
function actividadVigente(x) { return x.activo !== false && x.activo !== 'FALSE'; }
function actividadesVigentesDe(grupo, trimestre, periodo) {
  return Store.merged('Actividades')
    .filter(x => x.grupoId === grupo.id && x.asignatura === grupo.asignatura && x.trimestre === trimestre && actividadVigente(x)
      && (!periodo || (x.fecha && x.fecha >= periodo.inicio && x.fecha <= periodo.fin)))   // periodo = un parcial: solo sus fechas
    .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
}
function actividadesDe(grupo) { return actividadesVigentesDe(grupo, ctx.trimestre, periodoActivo()); }

/* ---------------- Qué calificaciones cuentan en el promedio ----------------
   SOLO cuentan las que están en la cuadrícula: ligadas a una actividad que existe en ese grupo y
   trimestre, con un valor de 0 a 10, y una por celda (si una celda quedó repetida, la última, que es
   la que se ve). Lo demás (capturas de la vista "Por alumno" que ya no existe, de actividades borradas,
   repetidas, vacías o dañadas) NO entra en ningún promedio, aunque siga guardado en el Sheet.
   El rubro es el de la actividad. Esta es la ÚNICA regla: cuadrícula, Panorama, Perfil y gráficas la usan. */
function calificacionesVigentes(grupoId, trimestre, periodo) {
  const grupo = Store.data.Grupos.find(g => g.id === grupoId);
  if (!grupo) return [];
  const acts = new Map(actividadesVigentesDe(grupo, trimestre, periodo).map(x => [x.id, x]));
  const porCelda = new Map();
  Store.merged('Calificaciones').forEach(c => {
    if (c.grupoId !== grupoId || c.trimestre !== trimestre) return;
    const act = acts.get(c.actividadId);
    if (!act) return;                                                   // sin actividad, o la actividad ya no existe
    const v = Number(c.valor);
    if (c.valor === '' || c.valor === null || c.valor === undefined || !isFinite(v) || v < 0 || v > 10) return;   // vacío, texto o fuera de 0 a 10
    porCelda.set(c.alumnoId + '|' + c.actividadId, { id: c.id, alumnoId: c.alumnoId, actividadId: c.actividadId, rubro: act.rubro, valor: v });
  });
  return [...porCelda.values()];
}
// Filas de este grupo y trimestre que NO cuentan (para avisarlo; no se borran)
function calificacionesNoContadas(grupoId, trimestre) {
  const contadas = new Set(calificacionesVigentes(grupoId, trimestre).map(c => c.id));
  return Store.merged('Calificaciones').filter(c => c.grupoId === grupoId && c.trimestre === trimestre && !contadas.has(c.id));
}

/* ---------------- Informe de trimestre por grupo ----------------
   UNA sola función calcula el informe (informeGrupo); la pantalla y el PDF (y más adelante el Excel)
   salen de ella, así nunca pueden darte números distintos. Usa las mismas reglas de calificación
   (calificacionesVigentes / acumuladoAlumno) que la cuadrícula, el Panorama y el Perfil. */
let informeAbierto = false;
function informeGrupo(grupoId, trimestre, periodo) {
  const grupo = Store.data.Grupos.find(g => g.id === grupoId);
  if (!grupo) return null;
  const rango = periodo ? { inicio: periodo.inicio, fin: periodo.fin, finAsistencia: periodo.fin } : rangoTrimestre(trimestre);
  const rubros = Store.encuadre(grupo.asignatura, trimestre);
  const actividades = actividadesVigentesDe(grupo, trimestre, periodo);
  const vigentes = calificacionesVigentes(grupoId, trimestre, periodo);
  const celdas = new Set(vigentes.map(c => c.alumnoId + '|' + c.actividadId));
  const incidencias = Store.merged('Incidencias');
  const alumnos = Store.alumnosDeGrupo(grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));

  const filas = alumnos.map(a => {
    const acum = acumuladoAlumno(a.id, rubros, vigentes);
    const asis = contarAsistencia(a.id, grupoId, periodo ? periodo.id : trimestre);
    const totalAsis = asis.Presente + asis.Ausente + asis.Retardo + asis.Justificado;
    const final = acum.tieneCalif ? notaRedondeada(acum.final) : null;
    return {
      id: a.id, nombre: a.nombre, detalle: acum.detalle.map(d => ({ ...d, total: actividades.filter(x => x.rubro === d.rubro).length })), finalCrudo: acum.final, final, tieneCalif: acum.tieneCalif,
      calificadas: vigentes.filter(c => c.alumnoId === a.id).length, totalActividades: actividades.length,
      asis, totalAsis, pctAsis: totalAsis ? Math.round((asis.Presente / totalAsis) * 100) : null,
      incidencias: incidencias.filter(i => i.alumnoId === a.id && (!(rango && rango.inicio && rango.finAsistencia) || fechaEnRango(i.fecha, rango))).length,
      incList: incidencias.filter(i => i.alumnoId === a.id && (!(rango && rango.inicio && rango.finAsistencia) || fechaEnRango(i.fecha, rango))).sort((x, y) => String(x.fecha).localeCompare(String(y.fecha))),
      faltan: actividades.filter(act => !celdas.has(a.id + '|' + act.id)),
      racha: rachaFaltasConsecutivas(a.id, grupoId),
      estado: final === null ? 'Sin calificar' : (final >= 6 ? 'Aprobado' : 'Reprobado')
    };
  });

  const conCalif = filas.filter(f => f.tieneCalif);
  const sumP = filas.reduce((t, f) => t + f.asis.Presente, 0), sumT = filas.reduce((t, f) => t + f.totalAsis, 0);
  const dist = { '9 a 10': 0, '8 a 8.9': 0, '7 a 7.9': 0, '6 a 6.9': 0, 'Menos de 6': 0 };
  conCalif.forEach(f => { const n = f.final; if (n >= 9) dist['9 a 10']++; else if (n >= 8) dist['8 a 8.9']++; else if (n >= 7) dist['7 a 7.9']++; else if (n >= 6) dist['6 a 6.9']++; else dist['Menos de 6']++; });
  return {
    grupo, trimestre, periodo: periodo || null, rango, rubros, actividades, filas,
    resumen: {
      alumnos: filas.length, conCalif: conCalif.length,
      promedioGrupo: conCalif.length ? conCalif.reduce((t, f) => t + f.finalCrudo, 0) / conCalif.length : null,
      aprobados: filas.filter(f => f.estado === 'Aprobado').length, reprobados: filas.filter(f => f.estado === 'Reprobado').length,
      sinCalificar: filas.filter(f => f.estado === 'Sin calificar').length,
      pctAsistencia: sumT ? Math.round((sumP / sumT) * 100) : null, distribucion: dist,
      enRiesgo: filas.filter(f => f.racha >= 3).map(f => ({ nombre: f.nombre, racha: f.racha }))
    },
    pendientes: filas.filter(f => f.faltan.length).map(f => ({ nombre: f.nombre, faltan: f.faltan })),
    celdasVacias: filas.reduce((t, f) => t + f.faltan.length, 0)
  };
}

function viewInforme() {
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  if (!grupo) return '';
  ensureResumenAsistencia(ctx.grupoId);
  const periodo = periodoActivo();
  const inf = informeGrupo(ctx.grupoId, ctx.trimestre, periodo);
  const r = inf.resumen, rango = inf.rango;
  const etq = (e) => (periodo ? ({ Aprobado: '6 o más', Reprobado: 'Menos de 6' }[e] || e) : e);   // en un parcial no se habla de aprobar o reprobar
  const asisCargada = !!resumenAsistenciaCache[ctx.grupoId];
  const asisPorTri = (resumenAsistenciaVersion[ctx.grupoId] || 1) >= 2;
  const avisos = [];
  if (!rango || !rango.inicio) avisos.push('Este trimestre no tiene fechas (Admin › Trimestres): la asistencia no se puede separar por trimestre.');
  if (!asisCargada) avisos.push('Aún no llega la asistencia del servidor. Si no tienes internet, la asistencia saldrá incompleta (solo se guardan unos 90 días en este aparato): conéctate y vuelve a abrir el informe antes de imprimirlo.');
  else if (!asisPorTri) avisos.push('Tu servidor aún no cuenta la asistencia por trimestre (falta actualizar Apps Script): la asistencia que se muestra es la de todo el ciclo.');
  if (!inf.rubros.length) avisos.push('Este grupo no tiene encuadre configurado para este trimestre (Admin › Encuadres).');
  if (!inf.actividades.length) avisos.push(periodo ? `Aún no hay actividades en ${periodo.nombre} (del ${fmtFechaCorta(periodo.inicio)} al ${fmtFechaCorta(periodo.fin)}).` : 'Aún no hay actividades en este trimestre.');

  const rubroTh = inf.rubros.map(x => `<th>${esc(x.rubro)}<br><span class="muted" style="font-weight:400;">${esc(String(x.porcentaje))}%</span></th>`).join('');
  const filasHtml = inf.filas.map(f => `<tr>
      <td>${esc(f.nombre)}${f.racha >= 3 ? ' <span title="3 o más faltas seguidas" style="color:var(--danger);">⚠</span>' : ''}</td>
      ${f.detalle.map(d => `<td>${d.n ? fmtNota(d.promedio) : '—'}</td>`).join('')}
      <td><strong>${f.final === null ? '—' : f.final.toFixed(1)}</strong></td>
      <td>${f.calificadas}/${f.totalActividades}</td>
      <td>${f.pctAsis === null ? '—' : f.pctAsis + '%'}</td>
      <td>${f.asis.Ausente}</td>
      <td>${f.incidencias}</td>
      <td class="${f.estado === 'Aprobado' ? 'estado-aprobado' : f.estado === 'Reprobado' ? 'estado-reprobado' : 'estado-sin'}">${etq(f.estado)}</td>
    </tr>`).join('');
  const dist = Object.entries(r.distribucion).map(([k, v]) => `${k}: <strong>${v}</strong>`).join(' · ');

  return `
    <div class="informe">
      <div class="row between no-print" style="margin-bottom:8px;">
        <button class="btn small ghost" onclick="informeAbierto=false; renderCurrentView();">← Panorama</button>
        <button class="btn small" onclick="window.print()">Imprimir / PDF</button>
      </div>
      <div class="card-flat no-print" style="margin-bottom:8px;">
        <div class="row" style="gap:10px; flex-wrap:wrap; align-items:center;">
          <label>Al imprimir:
            <select onchange="fichasModo=this.value; renderCurrentView();">
              <option value="no" ${fichasModo === 'no' ? 'selected' : ''}>Solo informe del grupo</option>
              <option value="con" ${fichasModo === 'con' ? 'selected' : ''}>Informe + fichas por alumno</option>
              <option value="solo" ${fichasModo === 'solo' ? 'selected' : ''}>Solo fichas por alumno</option>
            </select></label>
          ${fichasModo !== 'no' ? `<label>Incidencias:
            <select onchange="fichasIncDetalle=this.value; renderCurrentView();">
              <option value="desc" ${fichasIncDetalle === 'desc' ? 'selected' : ''}>Tipo, fecha y descripción</option>
              <option value="tipo" ${fichasIncDetalle === 'tipo' ? 'selected' : ''}>Solo tipo y fecha (para familias)</option>
            </select></label>
            <label><input type="checkbox" ${fichasFrase ? 'checked' : ''} onchange="fichasFrase=this.checked; renderCurrentView();"> Frase de situación</label>` : ''}
        </div>
      </div>
      <div class="${fichasModo === 'solo' ? 'no-print' : ''}">
      <div class="informe-cabecera">
        <h2 style="margin:0;">Informe de ${periodo ? 'parcial' : 'trimestre'}</h2>
        <p style="margin:2px 0;"><strong>${esc(grupo.escuela)} · ${esc(grupo.grado)}${esc(grupo.grupo)} · ${esc(grupo.asignatura)}</strong></p>
        <p class="muted" style="margin:2px 0;">${esc(ctx.trimestre)}${periodo ? ` · ${esc(periodo.nombre)}` : ''}${rango && rango.inicio ? ` · del ${fmtFechaCorta(rango.inicio)} al ${fmtFechaCorta(rango.fin)}${rango.finAsistencia !== rango.fin ? ` (asistencia hasta el ${fmtFechaCorta(rango.finAsistencia)})` : ''}` : ''} · Ciclo ${esc(CONFIG.CICLO)}</p>
        <p class="muted" style="margin:2px 0; font-size:.78rem;">Generado el ${fmtFechaCorta(todayISO())}</p>
      </div>
      ${avisos.map(t => `<div class="card-flat no-print" style="border-color:var(--warn); margin-top:8px;">ℹ️ ${esc(t)}</div>`).join('')}
      <div class="informe-resumen">
        <div class="dato"><span class="muted">Alumnos</span><b>${r.alumnos}</b></div>
        <div class="dato"><span class="muted">Promedio del grupo</span><b>${r.promedioGrupo === null ? '—' : fmtNota(r.promedioGrupo)}</b></div>
        <div class="dato"><span class="muted">${periodo ? 'Acum. 6 o más' : 'Aprobados'}</span><b>${r.aprobados}</b></div>
        <div class="dato"><span class="muted">${periodo ? 'Acum. menor de 6' : 'Reprobados'}</span><b>${r.reprobados}</b></div>
        <div class="dato"><span class="muted">Sin calificar</span><b>${r.sinCalificar}</b></div>
        <div class="dato"><span class="muted">Asistencia del grupo</span><b>${r.pctAsistencia === null ? '—' : r.pctAsistencia + '%'}</b></div>
      </div>
      <p class="muted" style="margin:4px 0 8px;">Distribución de calificaciones: ${dist}</p>
      ${r.enRiesgo.length ? `<p style="margin:4px 0 8px;">⚠ Con 3 o más faltas seguidas: ${r.enRiesgo.map(x => `${esc(x.nombre)} (${x.racha})`).join(', ')}</p>` : ''}
      <div class="informe-tabla">
        <table>
          <thead><tr><th>Alumno</th>${rubroTh}<th>${periodo ? 'Acumulado' : 'Final'}</th><th>Calif.</th><th>Asist.</th><th>Faltas</th><th>Incid.</th><th>Estado</th></tr></thead>
          <tbody>${filasHtml || '<tr><td colspan="9" class="muted">Este grupo no tiene alumnos.</td></tr>'}</tbody>
        </table>
      </div>
      <p class="muted" style="font-size:.74rem; margin:6px 0 0;">${periodo ? `Acumulado del parcial: lo calificado en sus fechas, ponderado con el encuadre del trimestre (las celdas vacías no cuentan); es normal que sea bajo si aún faltan rubros por calificar. Calif.: actividades calificadas / actividades del parcial. El resultado del trimestre se calcula con todas sus actividades.` : 'Final: acumulado ponderado según el encuadre, con las calificaciones capturadas en la cuadrícula (las celdas vacías no cuentan). Calif.: actividades calificadas / actividades del trimestre. Aprobado desde 6.0.'}</p>
      <div class="card no-print" style="margin-top:12px;">
        <h3 style="margin-top:0;">${inf.celdasVacias ? `⚠ Antes de cerrar: ${inf.celdasVacias} celda(s) vacía(s) en ${inf.pendientes.length} alumno(s)` : '✓ Antes de cerrar: no hay celdas vacías'}</h3>
        <p class="muted" style="margin-top:0;">Una celda vacía no cuenta en el promedio. Revísalas por si falta capturar algo; si no aplican (por ejemplo, un alumno que entró después), déjalas vacías.</p>
        ${inf.pendientes.map(p => `<details style="margin-top:6px;"><summary><strong>${esc(p.nombre)}</strong> · faltan ${p.faltan.length}</summary>
          <ul style="margin:4px 0 4px 18px;">${p.faltan.map(a => `<li>${esc(a.nombre)} <span class="muted">(${esc(a.rubro)} · ${fmtFechaCorta(a.fecha)})</span></li>`).join('')}</ul></details>`).join('')}
      </div>
      </div>
      ${fichasModo !== 'no' ? htmlFichas(inf) : ''}
    </div>`;
}

/* ---------- Fichas por alumno (5 por hoja carta vertical) ---------- */
let fichasModo = 'no', fichasIncDetalle = 'desc', fichasFrase = true;
function fraseSituacion(f, periodo) {
  if (f.final === null) return 'Sin calificaciones capturadas en este periodo.';
  const p = [];
  const acum = fmtNota(f.finalCrudo);
  p.push(periodo ? `Acumulado de ${acum}` : (f.estado === 'Aprobado' ? `Aprobado con ${acum}` : `Reprobado con ${acum}`));
  p.push(`${f.calificadas} de ${f.totalActividades} actividades calificadas`);
  if (f.pctAsis !== null) p.push(`asistencia del ${f.pctAsis}%`);
  if (f.racha >= 3) p.push(`${f.racha} faltas seguidas`);
  if (f.incidencias) p.push(f.incidencias === 1 ? '1 incidencia' : `${f.incidencias} incidencias`);
  const bajos = f.detalle.filter(d => d.n && d.promedio < 6).map(d => d.rubro);
  let t = p.join(', ') + '.';
  if (bajos.length) t += ` Por atender: ${bajos.join(', ')}.`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function htmlFicha(f, inf) {
  const periodo = inf.periodo, g = inf.grupo;
  const rub = f.detalle.map(d => `<div class="fi-rub"><span class="fi-rn">${esc(d.rubro)} <em>${esc(String(d.porcentaje))}%</em></span><b>${d.n ? fmtNota(d.promedio) : '—'}</b><span class="fi-ent">${d.n}/${d.total}</span></div>`).join('');
  const maxInc = fichasIncDetalle === 'desc' ? 2 : 3;
  const incs = f.incList.slice(0, maxInc).map(i => `<li><b>${esc(i.tipo)}</b> · ${fmtFechaCorta(i.fecha)}${fichasIncDetalle === 'desc' ? ` — ${esc(String(i.descripcion || '').slice(0, 30))}${String(i.descripcion || '').length > 30 ? '…' : ''}` : ''}</li>`).join('');
  const mas = f.incList.length > maxInc ? `<li>+${f.incList.length - maxInc} más</li>` : '';
  const a = f.asis;
  return `<section class="ficha">
    <div class="fi-cab"><div><strong>${esc(f.nombre)}</strong><span class="fi-sub">${esc(g.grado)}${esc(g.grupo)} · ${esc(g.asignatura)} · ${esc(inf.trimestre)}${periodo ? ' · ' + esc(periodo.nombre) : ''}</span></div>
      <div class="fi-final ${f.estado === 'Reprobado' && !periodo ? 'bad' : ''}"><small>${periodo ? 'Acumulado' : 'Final'}</small>${f.final === null ? '—' : f.final.toFixed(1)}</div></div>
    <div class="fi-cuerpo">
      <div class="fi-col"><div class="fi-tit">Por rubro <span>calif. · entregas</span></div>${rub || '<div class="muted">Sin encuadre</div>'}</div>
      <div class="fi-col"><div class="fi-tit">Asistencia ${f.pctAsis === null ? '' : `<span>${f.pctAsis}%</span>`}</div>
        <div class="fi-asis">Presente ${a.Presente} · Faltas ${a.Ausente} · Retardos ${a.Retardo} · Justif. ${a.Justificado}</div>
        <div class="fi-tit" style="margin-top:4px;">Incidencias <span>${f.incidencias}</span></div>
        ${incs || mas ? `<ul class="fi-inc">${incs}${mas}</ul>` : '<div class="fi-asis">Sin incidencias en el periodo.</div>'}</div>
    </div>
    ${fichasFrase ? `<div class="fi-frase">${esc(fraseSituacion(f, periodo))}</div>` : ''}
  </section>`;
}
function htmlFichas(inf) {
  return `<div class="fichas-bloque ${fichasModo === 'solo' ? 'solo' : ''}">
    <h3 class="no-print" style="margin:14px 0 6px;">Fichas por alumno (vista previa)</h3>
    <div class="fichas-grid">${inf.filas.map(f => htmlFicha(f, inf)).join('') || '<p class="muted">Sin alumnos.</p>'}</div>
  </div>`;
}

// Un solo redondeo para MOSTRAR y para decidir aprobado/reprobado (antes 5.96 se mostraba 6.0 pero contaba como reprobado)
function notaRedondeada(f) { return Math.round(f * 10) / 10; }
function fmtNota(f) { return notaRedondeada(f).toFixed(1); }
function acumuladoAlumno(alumnoId, rubros, vigentes) {
  let final = 0;
  const detalle = rubros.map(r => {
    const vals = vigentes.filter(c => c.alumnoId === alumnoId && c.rubro === r.rubro).map(c => c.valor);
    const promedio = vals.length ? vals.reduce((t, v) => t + v, 0) / vals.length : null;
    if (promedio !== null) final += promedio * (Number(r.porcentaje) / 100);
    return { rubro: r.rubro, porcentaje: Number(r.porcentaje), n: vals.length, promedio };
  });
  return { final, detalle, tieneCalif: detalle.some(d => d.n > 0) };
}
function viewCalificaciones() {
  if (!ctx.grupoId) return `<div class="empty"><p class="muted">Selecciona un grupo arriba.</p></div>`;
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  if (!grupo) return '';
  const rubros = Store.encuadre(grupo.asignatura, ctx.trimestre);
  if (califVista === 'alumno') califVista = 'grid';   // la vista "Por alumno" ya no existe
  const chips = `
    <div class="chip-list">
      <span class="chip ${califVista === 'grid' ? 'active' : ''}" onclick="califVista='grid'; renderCurrentView();">Cuadrícula</span>
      <span class="chip ${califVista === 'proyectos' ? 'active' : ''}" onclick="califVista='proyectos'; renderCurrentView();">Proyectos</span>
    </div>`;
  // Proyectos no depende del encuadre: se muestra aunque aún no esté configurado
  if (califVista === 'proyectos') return chips + califVistaProyectos(grupo);
  if (rubros.length === 0) {
    return chips + `<div class="empty"><p class="muted">No hay encuadre configurado para <strong>${esc(grupo.asignatura)}</strong> en ${esc(ctx.trimestre)}.</p>
      <button class="btn" onclick="goTo('admin')">Configurar encuadre</button></div>`;
  }
  return `
    <div class="card-flat muted">Encuadre de <strong>${esc(grupo.asignatura)}</strong>: ${rubros.map(r => `${esc(r.rubro)} (${r.porcentaje}%)`).join(' · ')}</div>
    ${chips}
    ${califVistaGrid(grupo, rubros)}
  `;
}
function califVistaGrid(grupo, rubros) {
  const alumnos = Store.alumnosDeGrupo(ctx.grupoId).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const actividades = actividadesDe(grupo);
  const calRows = Store.merged('Calificaciones').filter(c => c.grupoId === ctx.grupoId && c.trimestre === ctx.trimestre);
  const periodoSel = periodoActivo();
  const vigentes = calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoSel);
  const noContadas = calificacionesNoContadas(ctx.grupoId, ctx.trimestre).length;
  const avisoPeriodo = periodoSel ? `<p class="muted small" style="margin:6px 2px;">📅 Mostrando solo las actividades de <strong>${esc(periodoSel.nombre)}</strong> (del ${fmtFechaCorta(periodoSel.inicio)} al ${fmtFechaCorta(periodoSel.fin)}). El promedio es lo calificado en estas fechas; el trimestre se calcula con todas.</p>` : '';
  const avisoNoContadas = noContadas
    ? `<p class="muted small" style="margin:6px 2px;">ℹ️ Hay ${noContadas} calificación(es) antigua(s) o inválida(s) en este grupo y trimestre (sin actividad, repetidas o fuera de 0–10) que <strong>no cuentan</strong> en el promedio.</p>` : '';

  const formNueva = `
    <div class="card">
      <h3>Nueva actividad</h3>
      <div class="row">
        <select id="actRubro" style="flex:1; padding:9px; border:1px solid var(--line); border-radius:8px;">
          ${rubros.map(r => `<option value="${esc(r.rubro)}">${esc(r.rubro)} (${abrevRubro(r.rubro)})</option>`).join('')}
        </select>
        <input id="actNombre" placeholder="Nombre (ej. Examen unidad 2)" style="flex:2; padding:9px; border:1px solid var(--line); border-radius:8px;">
      </div>
      <div class="row" style="margin-top:8px;">
        <input id="actFecha" type="date" value="${todayISO()}" style="flex:1; padding:9px; border:1px solid var(--line); border-radius:8px;">
        <button class="btn small" onclick="crearActividad()">+ Agregar</button>
      </div>
    </div>`;

  if (actividades.length === 0) {
    return formNueva + avisoPeriodo + (periodoSel ? `<p class="muted" style="text-align:center;">Aún no hay actividades en ${esc(periodoSel.nombre)}. Las nuevas con fecha en este parcial aparecerán aquí.</p>` : '<p class="muted" style="text-align:center;">Agrega tu primera actividad para empezar a capturar en cuadrícula.</p>');
  }

  const finalPorAlumno = {};
  alumnos.forEach(a => { finalPorAlumno[a.id] = acumuladoAlumno(a.id, rubros, vigentes).final; });

  return formNueva + avisoPeriodo + avisoNoContadas + `
    <div class="tabla-fija" style="overflow-x:auto; margin-top:10px;">
    <table style="min-width:${360 + actividades.length * 84}px;">
      <thead><tr>
        <th style="position:sticky; left:0; background:var(--paper); min-width:140px;">Alumno</th>
        ${actividades.map(act => `<th style="min-width:78px; cursor:pointer;" title="Toca para editar · ${esc(act.rubro)} · ${esc(act.fecha)}" onclick="editarActividad('${act.id}')">${abrevRubro(act.rubro)} ✎<br><span style="font-weight:400; font-size:.68rem;">${esc((act.nombre || '').slice(0, 14))}</span></th>`).join('')}
        <th style="min-width:56px;">Prom.</th>
      </tr></thead>
      <tbody>
        ${alumnos.map(a => `<tr>
          <td style="position:sticky; left:0; background:var(--paper-raised); font-weight:500;">${esc(a.nombre)}${puntoNota(a.id)}</td>
          ${actividades.map(act => {
            const rows = calRows.filter(c => c.alumnoId === a.id && c.actividadId === act.id);
            const ultimo = rows[rows.length - 1];
            return `<td style="text-align:center;"><input type="number" min="0" max="10" step="0.1" value="${ultimo ? ultimo.valor : ''}"
              data-alumno="${a.id}" data-actividad="${act.id}" data-reg="${ultimo ? ultimo.id : ''}" data-rubro="${esc(act.rubro)}"
              style="width:52px; padding:6px; border:1px solid var(--line); border-radius:6px; text-align:center;"
              onchange="guardarCeldaCalificacion(this)"></td>`;
          }).join('')}
          <td style="text-align:center;"><strong data-promedio="${a.id}">${fmtNota(finalPorAlumno[a.id])}</strong></td>
        </tr>`).join('')}
      </tbody>
    </table>
    </div>
  `;
}
function crearActividad() {
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  const rubro = document.getElementById('actRubro').value;
  const nombre = document.getElementById('actNombre').value.trim();
  const fecha = document.getElementById('actFecha').value || todayISO();
  if (!nombre) { toast('Ponle un nombre a la actividad'); return; }
  const row = { id: uid(), grupoId: ctx.grupoId, asignatura: grupo.asignatura, trimestre: ctx.trimestre, rubro, nombre, fecha, activo: true };
  Store.upsertLocal('Actividades', row);
  Store.enqueue('Actividades', row);
  Store.persist();
  toast('Actividad agregada' + (avisoFueraDeParcial(fecha) ? '. ' + avisoFueraDeParcial(fecha) : ''));
  scheduleSyncPending();
  renderCurrentView();
}
function editarActividad(id) {
  const act = Store.merged('Actividades').find(x => x.id === id);
  if (!act) return;
  const grupo = Store.data.Grupos.find(g => g.id === act.grupoId);
  const rubros = grupo ? Store.encuadre(act.asignatura, act.trimestre) : [];
  openModal(`
    <h2>Editar actividad</h2>
    <div class="field"><label>Rubro</label>
      <select id="actEditRubro" style="width:100%; padding:9px; border:1px solid var(--line); border-radius:8px;">
        ${rubros.map(r => `<option value="${esc(r.rubro)}" ${r.rubro === act.rubro ? 'selected' : ''}>${esc(r.rubro)} (${abrevRubro(r.rubro)})</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>Nombre</label><input id="actEditNombre" value="${esc(act.nombre)}"></div>
    <div class="field"><label>Fecha</label><input id="actEditFecha" type="date" value="${act.fecha}"></div>
    <button class="btn block" onclick="guardarEdicionActividad('${id}')">Guardar cambios</button>
    <button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="confirmarEliminarActividad('${id}')">Eliminar actividad</button>
  `);
}
function guardarEdicionActividad(id) {
  const act = Store.merged('Actividades').find(x => x.id === id);
  if (!act) return;
  const nombre = document.getElementById('actEditNombre').value.trim();
  if (!nombre) { toast('Ponle un nombre a la actividad'); return; }
  const row = Object.assign({}, act, {
    rubro: document.getElementById('actEditRubro').value,
    nombre,
    fecha: document.getElementById('actEditFecha').value
  });
  Store.upsertLocal('Actividades', row);
  Store.enqueue('Actividades', row);

  // Arrastra el rubro/nombre/fecha nuevos a las calificaciones ya capturadas de esta actividad,
  // para que el cálculo del promedio siempre refleje el rubro actual, no el que tenía al capturarse.
  const relacionadas = Store.merged('Calificaciones').filter(c => c.actividadId === id);
  relacionadas.forEach(c => {
    const actualizado = Object.assign({}, c, { rubro: row.rubro, evidencia: row.nombre, fecha: row.fecha });
    Store.upsertLocal('Calificaciones', actualizado);
    Store.enqueue('Calificaciones', actualizado);
  });

  Store.persist();
  closeModal();
  toast('Actividad actualizada' + (relacionadas.length ? ` (${relacionadas.length} calificación(es) recalculada(s))` : '') + (avisoFueraDeParcial(row.fecha) ? '. ' + avisoFueraDeParcial(row.fecha) : ''));
  scheduleSyncPending();
  renderCurrentView();
}
function confirmarEliminarActividad(id) {
  const act = Store.merged('Actividades').find(x => x.id === id);
  const relacionadas = Store.merged('Calificaciones').filter(c => c.actividadId === id);
  openModal(`
    <h2>Eliminar actividad</h2>
    <p>¿Eliminar <strong>${esc(act ? act.nombre : '')}</strong>?</p>
    ${relacionadas.length ? `<p class="muted">Esto también borrará las ${relacionadas.length} calificación(es) ya capturadas para esta actividad.</p>` : ''}
    <div class="row">
      <button class="btn secondary block" onclick="closeModal()">Cancelar</button>
      <button class="btn block" style="background:var(--danger); border-color:var(--danger);" onclick="eliminarActividad('${id}')">Eliminar</button>
    </div>
  `);
}
async function eliminarActividad(id) {
  const relacionadas = Store.merged('Calificaciones').filter(c => c.actividadId === id);
  relacionadas.forEach(c => {
    Store.data.Calificaciones = Store.data.Calificaciones.filter(x => x.id !== c.id);
    Store.queue.Calificaciones = Store.queue.Calificaciones.filter(x => x.id !== c.id);
  });
  Store.data.Actividades = Store.data.Actividades.filter(x => x.id !== id);
  Store.queue.Actividades = Store.queue.Actividades.filter(x => x.id !== id);
  Store.persist();
  closeModal();
  toast('Actividad eliminada');
  relacionadas.forEach(c => borrarConReintento('Calificaciones', c.id));
  borrarConReintento('Actividades', id);
  renderCurrentView();
}
function guardarCeldaCalificacion(input) {
  const alumnoId = input.dataset.alumno, actividadId = input.dataset.actividad, rubro = input.dataset.rubro;
  const regId = input.dataset.reg;
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  const act = Store.merged('Actividades').find(x => x.id === actividadId);

  if (input.value === '') {
    if (regId) {
      Store.data.Calificaciones = Store.data.Calificaciones.filter(c => c.id !== regId);
      Store.queue.Calificaciones = Store.queue.Calificaciones.filter(c => c.id !== regId);
      Store.persist();
      borrarConReintento('Calificaciones', regId);
      input.dataset.reg = '';
      actualizarPromedioAlumno(alumnoId, grupo);
    }
    return;
  }
  const valor = parseFloat(input.value);
  if (isNaN(valor) || valor < 0 || valor > 10) {
    toast('Calificación inválida (0–10)');
    input.value = regId ? (Store.merged('Calificaciones').find(c => c.id === regId) || {}).valor || '' : '';
    return;
  }
  const row = {
    id: regId || uid(), alumnoId, grupoId: ctx.grupoId, asignatura: grupo.asignatura, trimestre: ctx.trimestre,
    rubro, valor, evidencia: act ? act.nombre : '', fecha: act ? act.fecha : todayISO(), actividadId
  };
  Store.upsertLocal('Calificaciones', row);
  Store.enqueue('Calificaciones', row);
  Store.persist();
  scheduleSyncPending();
  input.dataset.reg = row.id; // para que la siguiente edición actualice, no duplique
  actualizarPromedioAlumno(alumnoId, grupo);
}
function actualizarPromedioAlumno(alumnoId, grupo) {
  const el = document.querySelector(`[data-promedio="${alumnoId}"]`);
  if (!el || !grupo) return;
  const rubros = Store.encuadre(grupo.asignatura, ctx.trimestre);
  el.textContent = fmtNota(acumuladoAlumno(alumnoId, rubros, calificacionesVigentes(ctx.grupoId, ctx.trimestre, periodoActivo())).final);
}

/* ================================================================
   PROYECTOS — seguimiento formativo por equipo y por sesión
   (vive como tercera vista dentro de Calificaciones)
   ================================================================ */
let proyectoSelId = null;      // proyecto seleccionado
let proyEquipoCerrado = {};    // { equipoId: true } → equipos con sus integrantes plegados

function proyOk(x) { return x.activo !== false && x.activo !== 'FALSE'; }
function proyectosDeGrupo() {
  return Store.merged('Proyectos')
    .filter(p => p.grupoId === ctx.grupoId && p.trimestre === ctx.trimestre && proyOk(p))
    .sort((a, b) => String(a.creado || '').localeCompare(String(b.creado || '')));
}
function porOrden(a, b) { return Number(a.orden || 0) - Number(b.orden || 0); }
function equiposDe(proyectoId) { return Store.merged('ProyectoEquipos').filter(e => e.proyectoId === proyectoId).sort(porOrden); }
function sesionesDe(proyectoId) { return Store.merged('ProyectoSesiones').filter(s => s.proyectoId === proyectoId).sort(porOrden); }
function notasDeProyecto(proyectoId) { return Store.merged('ProyectoNotas').filter(n => n.proyectoId === proyectoId); }
function integrantesDe(equipo) {
  try { const a = JSON.parse(equipo.integrantes || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function nombreAlumno(id) {
  const a = Store.data.Alumnos.find(x => x.id === id);
  if (!a) return 'Alumno (no encontrado)';
  return a.nombre + ((a.activo === false || a.activo === 'FALSE') ? ' (baja)' : '');
}
// Alumnos del grupo que todavía no están en ningún equipo de este proyecto
function alumnosSinEquipo(proyectoId) {
  const usados = new Set();
  equiposDe(proyectoId).forEach(e => integrantesDe(e).forEach(id => usados.add(id)));
  return Store.alumnosDeGrupo(ctx.grupoId).filter(a => !usados.has(a.id)).sort((a, b) => a.nombre.localeCompare(b.nombre));
}
function previewNota(t) {
  const x = String(t || '').replace(/\s+/g, ' ').trim();
  return x.length > 70 ? x.slice(0, 70) + '…' : x;
}
function guardarFilaProyecto(hoja, row) {
  Store.upsertLocal(hoja, row);
  Store.enqueue(hoja, row);
  Store.persist();
  scheduleSyncPending();
}
function quitarLocal(hoja, pred) {
  Store.data[hoja] = (Store.data[hoja] || []).filter(r => !pred(r));
  Store.queue[hoja] = (Store.queue[hoja] || []).filter(r => !pred(r));
}
async function borrarRemoto(accion, ids) {
  for (const id of ids) { try { await jsonp(accion, { id }); } catch (e) { /* se puede reintentar luego */ } }
}

function califVistaProyectos(grupo) {
  const proyectos = proyectosDeGrupo();
  if (!proyectoSelId || !proyectos.find(p => p.id === proyectoSelId)) proyectoSelId = proyectos.length ? proyectos[0].id : null;
  const selStyle = 'flex:1; padding:9px; border:1px solid var(--line); border-radius:8px; background:var(--paper-raised);';
  const barra = `
    <div class="row" style="margin-bottom:10px;">
      ${proyectos.length ? `
        <select style="${selStyle}" onchange="proyectoSelId=this.value; renderCurrentView();">
          ${proyectos.map(p => `<option value="${p.id}" ${p.id === proyectoSelId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
        </select>
        <button class="btn small ghost" title="Renombrar o eliminar" onclick="modalProyecto('${proyectoSelId}')">✎</button>` : ''}
      <button class="btn small secondary" onclick="modalProyecto()">+ Nuevo proyecto</button>
    </div>`;
  if (!proyectoSelId) {
    return barra + `<div class="empty"><p class="muted">Aún no hay proyectos para este grupo en ${esc(ctx.trimestre)}.<br>Crea el primero con “+ Nuevo proyecto”.</p></div>`;
  }
  const p = proyectos.find(x => x.id === proyectoSelId);
  const equipos = equiposDe(p.id);
  const sesiones = sesionesDe(p.id);
  const notas = notasDeProyecto(p.id);
  const sinEquipo = alumnosSinEquipo(p.id);
  const notaDe = (eId, sId) => notas.find(n => n.equipoId === eId && n.sesionId === sId);

  const resumenSin = sinEquipo.length === 0
    ? `<div class="card-flat muted" style="margin-bottom:10px;">Todos los alumnos del grupo ya tienen equipo ✓</div>`
    : `<details class="card-flat" style="margin-bottom:10px;">
         <summary class="muted" style="cursor:pointer;">Alumnos sin equipo: <strong>${sinEquipo.length}</strong></summary>
         <div class="muted" style="font-size:.8rem; margin-top:6px;">${sinEquipo.map(a => esc(a.nombre)).join(' · ')}</div>
       </details>`;

  const filasEquipo = equipos.map(e => {
    const cerrado = !!proyEquipoCerrado[e.id];
    const ints = integrantesDe(e);
    return `<tr>
      <td style="position:sticky; left:0; background:var(--paper-raised); vertical-align:top; min-width:170px; max-width:210px;">
        <div class="row" style="gap:4px;">
          <button class="btn small ghost" style="padding:2px 8px;" title="Plegar / desplegar integrantes" onclick="toggleEquipo('${e.id}')">${cerrado ? '▸' : '▾'}</button>
          <strong style="cursor:pointer;" onclick="modalEquipo('${e.id}')">${esc(e.nombre)} ✎</strong>
        </div>
        <div class="muted" style="font-size:.72rem;">${ints.length} integrante(s)</div>
        <button class="btn small ghost" style="margin-top:4px; padding:3px 8px; font-size:.72rem;" onclick="abrirRubricaEquipo('${e.id}')">📋 Rúbrica${promedioRubrica(e.id) !== null ? ` · ${promedioRubrica(e.id).toFixed(1)}` : ''}</button>
        ${cerrado ? '' : `
          <div style="margin-top:6px; font-size:.8rem;">
            ${ints.map(id => `<div class="row between" style="gap:6px; padding:2px 0;">
              <span>${esc(nombreAlumno(id))}</span>
              <span style="cursor:pointer; color:var(--danger);" title="Quitar del equipo" onclick="quitarIntegrante('${e.id}','${id}')">✕</span>
            </div>`).join('')}
            <button class="btn small secondary" style="margin-top:4px;" onclick="modalIntegrantes('${e.id}')">+ Integrantes</button>
          </div>`}
      </td>
      ${sesiones.map(s => {
        const n = notaDe(e.id, s.id);
        return `<td style="vertical-align:top; cursor:pointer; font-size:.8rem; ${n ? '' : 'color:var(--ink-soft);'}" onclick="modalNota('${e.id}','${s.id}')">${n ? esc(previewNota(n.texto)) : '＋ nota'}</td>`;
      }).join('')}
      <td></td>
    </tr>`;
  }).join('');

  return barra + resumenSin + `
    <div style="overflow-x:auto;">
    <table style="min-width:${190 + sesiones.length * 150 + 120}px;">
      <thead><tr>
        <th style="position:sticky; left:0; background:var(--paper); min-width:170px;">Equipo</th>
        ${sesiones.map(s => `<th style="min-width:140px; cursor:pointer;" title="Editar sesión" onclick="modalSesion('${p.id}','${s.id}')">${esc(s.nombre)} ✎<br><span style="font-weight:400; font-size:.68rem;">${esc(s.fecha || '')}</span></th>`).join('')}
        <th style="min-width:110px;"><button class="btn small secondary" onclick="modalSesion('${p.id}')">+ Sesión</button></th>
      </tr></thead>
      <tbody>
        ${filasEquipo}
        <tr><td colspan="${sesiones.length + 2}"><button class="btn small secondary" onclick="agregarEquipo('${p.id}')">+ Agregar equipo</button></td></tr>
      </tbody>
    </table>
    </div>
    ${equipos.length === 0 ? '<p class="muted" style="text-align:center; margin-top:10px;">Agrega el primer equipo, y las sesiones que necesites.</p>' : ''}
  `;
}

function toggleEquipo(id) { proyEquipoCerrado[id] = !proyEquipoCerrado[id]; renderCurrentView(); }

/* ---------- Proyecto: crear / renombrar / eliminar ---------- */
function modalProyecto(id) {
  const p = id ? Store.merged('Proyectos').find(x => x.id === id) : null;
  const sugerido = 'Proyecto ' + (proyectosDeGrupo().length + 1);
  openModal(`
    <h2>${p ? 'Editar proyecto' : 'Nuevo proyecto'}</h2>
    <p class="muted">${esc(ctx.trimestre)}</p>
    <div class="field"><label>Nombre</label><input id="proyNombre" value="${esc(p ? p.nombre : sugerido)}"></div>
    <button class="btn block" onclick="guardarProyecto(${p ? `'${p.id}'` : 'null'})">Guardar</button>
    ${p ? `<button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="confirmarEliminarProyecto('${p.id}')">Eliminar proyecto</button>` : ''}
  `);
}
function guardarProyecto(id) {
  const nombre = document.getElementById('proyNombre').value.trim();
  if (!nombre) { toast('Ponle un nombre al proyecto'); return; }
  const existente = id ? Store.merged('Proyectos').find(x => x.id === id) : null;
  const row = existente
    ? Object.assign({}, existente, { nombre })
    : { id: uid(), grupoId: ctx.grupoId, trimestre: ctx.trimestre, nombre, creado: new Date().toISOString(), activo: true };
  guardarFilaProyecto('Proyectos', row);
  proyectoSelId = row.id;
  closeModal();
  toast('Proyecto guardado');
  renderCurrentView();
}
function confirmarEliminarProyecto(id) {
  const p = Store.merged('Proyectos').find(x => x.id === id);
  const nEq = equiposDe(id).length, nSes = sesionesDe(id).length, nNotas = notasDeProyecto(id).length;
  openModal(`
    <h2>Eliminar proyecto</h2>
    <p>¿Eliminar <strong>${esc(p ? p.nombre : '')}</strong>?</p>
    <p class="muted">Se borrarán también sus ${nEq} equipo(s), ${nSes} sesión(es) y ${nNotas} nota(s). No se puede deshacer.</p>
    <div class="row">
      <button class="btn secondary block" onclick="closeModal()">Cancelar</button>
      <button class="btn block" style="background:var(--danger); border-color:var(--danger);" onclick="eliminarProyecto('${id}')">Eliminar</button>
    </div>
  `);
}
async function eliminarProyecto(id) {
  const notasIds = notasDeProyecto(id).map(n => n.id);
  const sesIds = sesionesDe(id).map(s => s.id);
  const eqIds = equiposDe(id).map(e => e.id);
  quitarLocal('ProyectoNotas', r => r.proyectoId === id);
  quitarLocal('ProyectoSesiones', r => r.proyectoId === id);
  quitarLocal('ProyectoEquipos', r => r.proyectoId === id);
  quitarLocal('Proyectos', r => r.id === id);
  Store.persist();
  proyectoSelId = null;
  closeModal();
  toast('Proyecto eliminado');
  renderCurrentView();
  await borrarRemoto('deleteProyectoNota', notasIds);
  await borrarRemoto('deleteProyectoSesion', sesIds);
  await borrarRemoto('deleteProyectoEquipo', eqIds);
  await borrarRemoto('deleteProyecto', [id]);
}

/* ---------- Equipos ---------- */
function agregarEquipo(proyectoId) {
  const equipos = equiposDe(proyectoId);
  const orden = equipos.reduce((m, e) => Math.max(m, Number(e.orden || 0)), 0) + 1;
  guardarFilaProyecto('ProyectoEquipos', { id: uid(), proyectoId, nombre: 'Equipo ' + (equipos.length + 1), orden, integrantes: '[]' });
  renderCurrentView();
}
function modalEquipo(id) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === id);
  if (!e) return;
  openModal(`
    <h2>Editar equipo</h2>
    <div class="field"><label>Nombre</label><input id="equipoNombre" value="${esc(e.nombre)}"></div>
    <button class="btn block" onclick="guardarEquipo('${id}')">Guardar</button>
    <button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="confirmarEliminarEquipo('${id}')">Eliminar equipo</button>
  `);
}
function guardarEquipo(id) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === id);
  const nombre = document.getElementById('equipoNombre').value.trim();
  if (!e || !nombre) { toast('Ponle un nombre al equipo'); return; }
  guardarFilaProyecto('ProyectoEquipos', Object.assign({}, e, { nombre }));
  closeModal();
  renderCurrentView();
}
function confirmarEliminarEquipo(id) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === id);
  const nNotas = Store.merged('ProyectoNotas').filter(n => n.equipoId === id).length;
  openModal(`
    <h2>Eliminar equipo</h2>
    <p>¿Eliminar <strong>${esc(e ? e.nombre : '')}</strong>?</p>
    <p class="muted">Sus integrantes vuelven a quedar disponibles y se borrarán sus ${nNotas} nota(s).</p>
    <div class="row">
      <button class="btn secondary block" onclick="closeModal()">Cancelar</button>
      <button class="btn block" style="background:var(--danger); border-color:var(--danger);" onclick="eliminarEquipo('${id}')">Eliminar</button>
    </div>
  `);
}
async function eliminarEquipo(id) {
  const notasIds = Store.merged('ProyectoNotas').filter(n => n.equipoId === id).map(n => n.id);
  quitarLocal('ProyectoNotas', r => r.equipoId === id);
  quitarLocal('ProyectoEquipos', r => r.id === id);
  Store.persist();
  closeModal();
  toast('Equipo eliminado');
  renderCurrentView();
  await borrarRemoto('deleteProyectoNota', notasIds);
  await borrarRemoto('deleteProyectoEquipo', [id]);
}

/* ---------- Integrantes ---------- */
function modalIntegrantes(equipoId) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === equipoId);
  if (!e) return;
  const libres = alumnosSinEquipo(e.proyectoId);
  openModal(`
    <h2>Integrantes · ${esc(e.nombre)}</h2>
    <p class="muted" id="integrantesInfo">${libres.length ? `${libres.length} alumno(s) sin equipo — toca un nombre para agregarlo` : 'Todos los alumnos ya tienen equipo.'}</p>
    <div id="integrantesLista" style="max-height:52vh; overflow-y:auto; margin-bottom:10px;">
      ${libres.map(a => `<div class="card-flat" style="cursor:pointer;" onclick="agregarIntegrante('${equipoId}','${a.id}', this)">${esc(a.nombre)}</div>`).join('')}
    </div>
    <button class="btn block" onclick="closeModal()">Listo</button>
  `);
}
function agregarIntegrante(equipoId, alumnoId, el) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === equipoId);
  if (!e) return;
  const ints = integrantesDe(e);
  if (ints.includes(alumnoId)) return;
  ints.push(alumnoId);
  guardarFilaProyecto('ProyectoEquipos', Object.assign({}, e, { integrantes: JSON.stringify(ints) }));
  if (el) el.remove();   // ya seleccionado: desaparece de la lista
  const quedan = document.querySelectorAll('#integrantesLista .card-flat').length;
  const info = document.getElementById('integrantesInfo');
  if (info) info.textContent = quedan ? `${quedan} alumno(s) sin equipo — toca un nombre para agregarlo` : 'Todos los alumnos ya tienen equipo.';
  renderCurrentView();   // actualiza la tabla que está detrás del cuadro
}
function quitarIntegrante(equipoId, alumnoId) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === equipoId);
  if (!e) return;
  const ints = integrantesDe(e).filter(id => id !== alumnoId);
  guardarFilaProyecto('ProyectoEquipos', Object.assign({}, e, { integrantes: JSON.stringify(ints) }));
  renderCurrentView();
}

/* ---------- Sesiones ---------- */
function modalSesion(proyectoId, id) {
  const s = id ? Store.merged('ProyectoSesiones').find(x => x.id === id) : null;
  const sugerido = 'Sesión ' + (sesionesDe(proyectoId).length + 1);
  openModal(`
    <h2>${s ? 'Editar sesión' : 'Nueva sesión'}</h2>
    <div class="field"><label>Nombre</label><input id="sesNombre" value="${esc(s ? s.nombre : sugerido)}"></div>
    <div class="field"><label>Fecha</label><input id="sesFecha" type="date" value="${esc(s ? s.fecha : todayISO())}"></div>
    <button class="btn block" onclick="guardarSesion('${proyectoId}', ${s ? `'${s.id}'` : 'null'})">Guardar</button>
    ${s ? `<button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="confirmarEliminarSesion('${s.id}')">Eliminar sesión</button>` : ''}
  `);
}
function guardarSesion(proyectoId, id) {
  const nombre = document.getElementById('sesNombre').value.trim();
  const fecha = document.getElementById('sesFecha').value || todayISO();
  if (!nombre) { toast('Ponle un nombre a la sesión'); return; }
  const existente = id ? Store.merged('ProyectoSesiones').find(x => x.id === id) : null;
  let row;
  if (existente) row = Object.assign({}, existente, { nombre, fecha });
  else {
    const orden = sesionesDe(proyectoId).reduce((m, x) => Math.max(m, Number(x.orden || 0)), 0) + 1;
    row = { id: uid(), proyectoId, nombre, orden, fecha };
  }
  guardarFilaProyecto('ProyectoSesiones', row);
  closeModal();
  renderCurrentView();
}
function confirmarEliminarSesion(id) {
  const s = Store.merged('ProyectoSesiones').find(x => x.id === id);
  const nNotas = Store.merged('ProyectoNotas').filter(n => n.sesionId === id).length;
  openModal(`
    <h2>Eliminar sesión</h2>
    <p>¿Eliminar <strong>${esc(s ? s.nombre : '')}</strong>?</p>
    <p class="muted">Se borrarán también sus ${nNotas} nota(s) de todos los equipos.</p>
    <div class="row">
      <button class="btn secondary block" onclick="closeModal()">Cancelar</button>
      <button class="btn block" style="background:var(--danger); border-color:var(--danger);" onclick="eliminarSesion('${id}')">Eliminar</button>
    </div>
  `);
}
async function eliminarSesion(id) {
  const notasIds = Store.merged('ProyectoNotas').filter(n => n.sesionId === id).map(n => n.id);
  quitarLocal('ProyectoNotas', r => r.sesionId === id);
  quitarLocal('ProyectoSesiones', r => r.id === id);
  Store.persist();
  closeModal();
  toast('Sesión eliminada');
  renderCurrentView();
  await borrarRemoto('deleteProyectoNota', notasIds);
  await borrarRemoto('deleteProyectoSesion', [id]);
}

/* ---------- Notas (equipo × sesión) ---------- */
function modalNota(equipoId, sesionId) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === equipoId);
  const s = Store.merged('ProyectoSesiones').find(x => x.id === sesionId);
  if (!e || !s) return;
  const n = Store.merged('ProyectoNotas').find(x => x.equipoId === equipoId && x.sesionId === sesionId);
  openModal(`
    <h2>${esc(e.nombre)} · ${esc(s.nombre)}</h2>
    <p class="muted">${esc(s.fecha || '')}</p>
    <div class="field"><label>Notas de seguimiento (máx. 1200 caracteres)</label>
      <textarea id="notaTexto" maxlength="1200" style="min-height:140px;" placeholder="Avances, acuerdos, dificultades, qué falta…">${esc(n ? n.texto : '')}</textarea>
    </div>
    <button class="btn block" onclick="guardarNota('${equipoId}','${sesionId}')">Guardar</button>
    ${n ? `<button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="borrarNota('${n.id}')">Borrar nota</button>` : ''}
  `);
}
function guardarNota(equipoId, sesionId) {
  const e = Store.merged('ProyectoEquipos').find(x => x.id === equipoId);
  if (!e) return;
  const texto = document.getElementById('notaTexto').value.trim();
  const existente = Store.merged('ProyectoNotas').find(x => x.equipoId === equipoId && x.sesionId === sesionId);
  if (!texto) {
    if (existente) { borrarNota(existente.id); return; }
    closeModal(); return;
  }
  guardarFilaProyecto('ProyectoNotas', { id: existente ? existente.id : uid(), proyectoId: e.proyectoId, equipoId, sesionId, texto });
  closeModal();
  toast('Nota guardada');
  renderCurrentView();
}
async function borrarNota(id) {
  quitarLocal('ProyectoNotas', r => r.id === id);
  Store.persist();
  closeModal();
  toast('Nota borrada');
  renderCurrentView();
  await borrarRemoto('deleteProyectoNota', [id]);
}

/* ================================================================
   DIARIO DOCENTE
   ================================================================ */
function viewDiario() {
  if (!ctx.grupoId) return `<div class="empty"><p class="muted">Selecciona un grupo arriba.</p></div>`;
  const entradas = Store.merged('Diario')
    .filter(d => d.grupoId === ctx.grupoId)
    .sort((a, b) => (b.fecha + (b.timestamp || '')).localeCompare(a.fecha + (a.timestamp || '')));

  return `
    <button class="btn small secondary no-print" style="margin-bottom:10px;" onclick="verPlaneaciones()">📎 Ver planeaciones</button>
    <div class="card">
      <div class="field"><label>Tipo</label>
        <div class="chip-list" id="diarioTipoChips">
          ${TIPOS_DIARIO.map((t, i) => `<span class="chip ${i === 0 ? 'active' : ''}" data-t="${t.id}" onclick="selectChip(this)">${t.label}</span>`).join('')}
        </div>
      </div>
      <div class="field"><label>Nota</label><textarea id="diarioTexto" placeholder="¿Qué pasó en esta sesión?"></textarea></div>
      <button class="btn block" onclick="guardarDiario()">Agregar al diario</button>
    </div>
    <h3>Historial del grupo</h3>
    ${entradas.length === 0 ? '<p class="muted">Sin entradas todavía.</p>' :
      entradas.map(e => `<div class="diary-entry">
        <div class="row between">
          <div class="diary-type">${esc(e.tipo)} · ${esc(e.fecha)}</div>
          <button class="btn small ghost" onclick="editarDiario('${e.id}')">Editar</button>
        </div>
        <div>${esc(e.texto)}</div>
      </div>`).join('')}
  `;
}
function editarDiario(id) {
  const entry = Store.merged('Diario').find(x => x.id === id);
  if (!entry) return;
  openModal(`
    <h2>Editar entrada del diario</h2>
    <div class="field"><label>Tipo</label>
      <div class="chip-list" id="diarioEditTipoChips">
        ${TIPOS_DIARIO.map(t => `<span class="chip ${t.id === entry.tipo ? 'active' : ''}" data-t="${t.id}" onclick="selectChip(this)">${t.label}</span>`).join('')}
      </div>
    </div>
    <div class="field"><label>Fecha</label><input id="diarioEditFecha" type="date" value="${entry.fecha}"></div>
    <div class="field"><label>Nota</label><textarea id="diarioEditTexto">${esc(entry.texto)}</textarea></div>
    <button class="btn block" onclick="guardarEdicionDiario('${id}')">Guardar cambios</button>
    <button class="btn block ghost" style="margin-top:8px; color:var(--danger); border-color:var(--danger);" onclick="confirmarEliminarDiario('${id}')">Eliminar entrada</button>
  `);
}
function guardarEdicionDiario(id) {
  const entry = Store.merged('Diario').find(x => x.id === id);
  if (!entry) return;
  const texto = document.getElementById('diarioEditTexto').value.trim();
  if (!texto) { toast('Escribe algo primero'); return; }
  const tipo = document.querySelector('#diarioEditTipoChips .chip.active').dataset.t;
  const row = Object.assign({}, entry, { tipo, texto, fecha: document.getElementById('diarioEditFecha').value });
  Store.upsertLocal('Diario', row);
  Store.enqueue('Diario', row);
  Store.persist();
  closeModal();
  toast('Entrada actualizada');
  scheduleSyncPending();
  renderCurrentView();
}
function confirmarEliminarDiario(id) {
  openModal(`
    <h2>Eliminar entrada</h2>
    <p>¿Seguro que quieres eliminar esta entrada del diario?</p>
    <div class="row">
      <button class="btn secondary block" onclick="closeModal()">Cancelar</button>
      <button class="btn block" style="background:var(--danger); border-color:var(--danger);" onclick="eliminarDiario('${id}')">Eliminar</button>
    </div>
  `);
}
async function eliminarDiario(id) {
  Store.data.Diario = Store.data.Diario.filter(x => x.id !== id);
  Store.queue.Diario = Store.queue.Diario.filter(x => x.id !== id);
  Store.persist();
  closeModal();
  toast('Entrada eliminada');
  borrarConReintento('Diario', id);
  renderCurrentView();
}

/* ---------------- Planeaciones (carpeta de Drive de la materia) ---------------- */
// Se consulta a Drive en vivo cada vez (no se guarda copia local ni se sincroniza offline).
function formatoTamano(bytes) {
  if (!bytes) return '';
  const kb = bytes / 1024;
  return kb < 1024 ? Math.round(kb) + ' KB' : (kb / 1024).toFixed(1) + ' MB';
}
function verPlaneaciones() {
  const grupo = Store.data.Grupos.find(g => g.id === ctx.grupoId);
  if (!grupo) { toast('Selecciona un grupo primero'); return; }
  abrirModalPlaneaciones(grupo, 'cargando');
  jsonp('listPlaneaciones', { asignatura: grupo.asignatura })
    .then(res => {
      if (!res || !res.ok) abrirModalPlaneaciones(grupo, 'error', (res && res.error) || 'No se pudo consultar Drive.');
      else if (!res.data.folderId) abrirModalPlaneaciones(grupo, 'sin-carpeta');
      else abrirModalPlaneaciones(grupo, 'lista', null, res.data.archivos);
    })
    .catch(() => abrirModalPlaneaciones(grupo, 'error', 'No se pudo conectar. Revisa tu internet.'));
}
function abrirModalPlaneaciones(grupo, estado, error, archivos) {
  let cuerpo;
  if (estado === 'cargando') {
    cuerpo = '<p class="muted">Consultando Drive…</p>';
  } else if (estado === 'sin-carpeta') {
    cuerpo = `<p class="muted">Aún no hay carpeta de Drive configurada para <strong>${esc(grupo.asignatura)}</strong>.</p>
      <button class="btn small secondary" onclick="closeModal(); goTo('admin'); adminTab='planeaciones'; renderCurrentView();">Configurarla en Admin</button>`;
  } else if (estado === 'error') {
    cuerpo = `<p class="muted">⚠ ${esc(error)}</p><button class="btn small secondary" onclick="verPlaneaciones()">Reintentar</button>`;
  } else if (!archivos.length) {
    cuerpo = '<p class="muted">Esa carpeta de Drive está vacía por ahora.</p>';
  } else {
    cuerpo = archivos.map(a => `
      <div class="card-flat row between">
        <div><strong>${esc(a.nombre)}</strong><br><span class="muted small">${esc(a.actualizado)}${a.tamano ? ' · ' + formatoTamano(a.tamano) : ''}</span></div>
        <div class="row">
          <a class="btn small secondary" href="${esc(a.url)}" target="_blank" rel="noopener">Abrir</a>
          ${a.nativoGoogle ? '' : `<a class="btn small ghost" href="https://drive.google.com/uc?export=download&id=${esc(a.id)}" target="_blank" rel="noopener">Descargar</a>`}
        </div>
      </div>`).join('');
  }
  openModal(`<h2>Planeaciones · ${esc(grupo.asignatura)}</h2>${cuerpo}`);
}
/* ---------------- Rúbrica de equipos (heteroevaluación) ----------------
   Vive dentro de cada equipo en Proyectos. Por ahora el promedio es solo
   de referencia — NO alimenta la calificación de Proyectos todavía, porque
   faltan los elementos de autoevaluación y coevaluación para que la nota
   final esté completa (se puede ligar más adelante, cuando existan). */
const NIVELES_RUBRICA = [
  { nombre: 'Muy Bien', min: 10, max: 10 },
  { nombre: 'Bien', min: 8, max: 9 },
  { nombre: 'Suficiente', min: 6, max: 7 },
  { nombre: 'Insuficiente', min: 5, max: 5 }
];
function criteriosRubricaDefault() {
  const datos = [
    ['Calidad de Información', ['Información completa, veraz y con fuentes claras.', 'Información correcta, aunque falta profundizar.', 'Información básica y algo superficial.', 'Información errónea o incompleta.']],
    ['Explicación', ['Dominio total. Explica con sus propias palabras.', 'Explica bien, pero depende de leer notas.', 'Muestra inseguridad en conceptos clave.', 'Se limita a leer material de apoyo.']],
    ['Organización', ['Estructura lógica: inicio, desarrollo y cierre.', 'Estructura clara pero transiciones bruscas.', 'Presentación algo desordenada.', 'Sin orden ni coherencia.']],
    ['Exposición Oral', ['Excelente volumen, dicción y contacto visual.', 'Buen volumen, contacto visual intermitente.', 'Voz baja. Lee mucho y no mira al grupo.', 'No se escucha o evita contacto visual.']],
    ['Letra e Imágenes', ['Letra legible. Imágenes claras y útiles.', 'Letra legible, imágenes con poca nitidez.', 'Letra difícil de leer o imágenes poco relacionadas.', 'Letra muy pequeña o sin imágenes.']],
    ['Trabajo Terminado', ['Trabajo completo, entregado a tiempo y con todos los elementos solicitados.', 'Trabajo completo, pero con detalles menores sin terminar o con poco retraso.', 'Trabajo incompleto: faltan elementos importantes.', 'No se entregó o está muy incompleto.']]
  ];
  return datos.map(([nombre, descs]) => ({
    nombre,
    niveles: NIVELES_RUBRICA.map((n, i) => ({ nombre: n.nombre, min: n.min, max: n.max, desc: descs[i] }))
  }));
}
function criteriosRubricaActivos() {
  return Store.merged('RubricaCriterios').filter(c => c.activo !== false && c.activo !== 'FALSE')
    .sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0));
}
// Solo cuentan los valores de criterios ACTIVOS (un criterio eliminado deja de contar; sus valores no se borran).
function valoresRubricaDe(equipoId) {
  const activos = new Set(criteriosRubricaActivos().map(c => c.id));
  return Store.merged('RubricaValores').filter(v => v.equipoId === equipoId && activos.has(v.criterioId));
}
function promedioRubrica(equipoId) {
  const vals = valoresRubricaDe(equipoId).map(v => Number(v.valor));
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
function rangoPuntos(min, max) { const out = []; for (let v = Number(min); v <= Number(max); v++) out.push(v); return out; }
function textoPromedioRubrica(valores, totalCriterios) {
  if (!valores.length) return `— · 0 de ${totalCriterios} evaluados`;
  const prom = valores.reduce((s, v) => s + Number(v.valor), 0) / valores.length;
  return `${prom.toFixed(1)} · ${valores.length} de ${totalCriterios} evaluados`;
}
function abrirRubricaEquipo(equipoId) {
  const equipo = Store.merged('ProyectoEquipos').find(e => e.id === equipoId);
  if (!equipo) return;
  const criterios = criteriosRubricaActivos();
  if (!criterios.length) {
    openModal(`<h2>Rúbrica</h2><p class="muted">Aún no hay criterios configurados.</p>
      <button class="btn small secondary" onclick="closeModal(); goTo('admin'); adminTab='rubrica'; renderCurrentView();">Configurar en Admin</button>`);
    return;
  }
  const valores = valoresRubricaDe(equipoId);
  const valorDe = (critId) => { const v = valores.find(x => x.criterioId === critId); return v ? Number(v.valor) : null; };
  openModal(`
    <h2>Rúbrica · ${esc(equipo.nombre)}</h2>
    <div id="rubricaCuerpo">${criterios.map(c => filaCriterioRubrica(c, equipoId, valorDe(c.id))).join('')}</div>
    <div class="card-flat row between" style="margin-top:10px;"><strong>Promedio</strong><span id="rubricaPromedio" class="tag">${textoPromedioRubrica(valores, criterios.length)}</span></div>
    <div class="field" style="margin-top:10px;"><label>Notas y observaciones</label>
      <textarea id="rubricaNotas" placeholder="Comentarios adicionales…">${esc(equipo.notasRubrica || '')}</textarea>
    </div>
    <button class="btn block" onclick="guardarNotasRubrica('${equipoId}')">Guardar y cerrar</button>
  `);
}
function filaCriterioRubrica(criterio, equipoId, valorActual) {
  let niveles = [];
  try { niveles = JSON.parse(criterio.niveles || '[]'); } catch (e) {}
  return `<div class="card-flat" data-criterio="${criterio.id}">
    <strong>${esc(criterio.nombre)}</strong>
    ${niveles.map(n => `<div class="row between" style="margin-top:6px; gap:8px; align-items:flex-start;">
        <span class="muted small" style="flex:1;"><strong>${esc(n.nombre)} (${n.min === n.max ? n.min : n.min + '–' + n.max}):</strong> ${esc(n.desc || '')}</span>
        <div class="row" style="gap:4px; flex-shrink:0;">
          ${rangoPuntos(n.min, n.max).map(v => `<button class="btn small ${valorActual === v ? '' : 'ghost'}" style="min-width:34px; padding:6px 4px;" onclick="guardarValorRubrica('${equipoId}','${criterio.id}',${v},this)">${v}</button>`).join('')}
        </div>
      </div>`).join('')}
  </div>`;
}
function guardarValorRubrica(equipoId, criterioId, valor, btn) {
  const existente = Store.merged('RubricaValores').find(v => v.equipoId === equipoId && v.criterioId === criterioId);
  const row = { id: existente ? existente.id : uid(), equipoId, criterioId, valor };
  Store.upsertLocal('RubricaValores', row);
  Store.enqueue('RubricaValores', row);
  Store.persist();
  scheduleSyncPending();
  // Refresca solo lo necesario dentro del modal abierto (sin repintar toda la pantalla de atrás)
  const fila = btn.closest('[data-criterio]');
  if (fila) fila.querySelectorAll('button').forEach(b => b.classList.add('ghost'));
  btn.classList.remove('ghost');
  const criterios = criteriosRubricaActivos();
  const valores = valoresRubricaDe(equipoId);
  const prom = document.getElementById('rubricaPromedio');
  if (prom) prom.textContent = textoPromedioRubrica(valores, criterios.length);
}
function guardarNotasRubrica(equipoId) {
  const equipo = Store.merged('ProyectoEquipos').find(e => e.id === equipoId);
  if (!equipo) { closeModal(); return; }
  const campo = document.getElementById('rubricaNotas');
  const row = Object.assign({}, equipo, { notasRubrica: campo ? campo.value : (equipo.notasRubrica || '') });
  Store.upsertLocal('ProyectoEquipos', row);
  Store.enqueue('ProyectoEquipos', row);
  Store.persist();
  scheduleSyncPending();
  closeModal();
  toast('Rúbrica guardada');
  renderCurrentView();
}

function selectChip(el) {
  el.parentElement.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
}
function guardarDiario() {
  const texto = document.getElementById('diarioTexto').value.trim();
  if (!texto) { toast('Escribe algo primero'); return; }
  const tipo = document.querySelector('#diarioTipoChips .chip.active').dataset.t;
  const row = { id: uid(), grupoId: ctx.grupoId, fecha: ctx.fecha, tipo, texto };
  Store.upsertLocal('Diario', row);
  Store.enqueue('Diario', row);
  Store.persist();
  toast('Guardado en el diario');
  scheduleSyncPending();
  renderCurrentView();
}

/* ================================================================
   INCIDENCIAS (registro rápido, accesible desde Admin/alumno)
   ================================================================ */
function abrirNuevaIncidencia(alumnoId, alumnoNombre, grupoId) {
  openModal(`
    <h2>Nueva incidencia</h2>
    <p class="muted">${esc(alumnoNombre)}</p>
    <div class="field"><label>Tipo</label>
      <select id="incTipo"><option>Conducta</option><option>Material/tareas</option><option>Convivencia</option><option>Salud</option><option>Otro</option></select>
    </div>
    <div class="field"><label>Descripción</label><textarea id="incDesc" placeholder="Describe brevemente lo ocurrido"></textarea></div>
    <p class="muted" style="font-size:.75rem;">No afecta la calificación — queda como bitácora para seguimiento.</p>
    <button class="btn block" onclick="guardarIncidencia('${alumnoId}','${grupoId}')">Guardar</button>
  `);
}
function guardarIncidencia(alumnoId, grupoId) {
  const desc = document.getElementById('incDesc').value.trim();
  if (!desc) { toast('Describe la incidencia'); return; }
  const row = { id: uid(), alumnoId, grupoId, fecha: todayISO(), tipo: document.getElementById('incTipo').value, descripcion: desc };
  Store.upsertLocal('Incidencias', row);
  Store.enqueue('Incidencias', row);
  Store.persist();
  closeModal();
  toast('Incidencia registrada');
  scheduleSyncPending();
}

/* ================================================================
   ADMIN — cargado desde admin.js (grupos, alumnos, encuadres, import/OCR)
   ================================================================ */

/* ---------------------------------------------------------------
   (el arranque real se movió al final de classroom.js, para
   garantizar que los tres archivos ya estén cargados antes de
   pintar la primera pantalla — ver nota ahí)
   --------------------------------------------------------------- */
