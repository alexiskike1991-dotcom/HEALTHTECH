const API = `${String(API_BASE_URL).trim().replace(/\/+$/, '')}/api/v1`;
const $ = id => document.getElementById(id);
let accessToken = localStorage.getItem('taco_access') || null;
let refreshToken = localStorage.getItem('taco_refresh') || null;
let idUsuario = localStorage.getItem('taco_id') || null;
let listaMedicamentosActual = [];
let fichaCarga = { med: false, inr: false, totalINR: 0 };
const COLOR_ESTADO = { verde: '#16a34a', amarillo: '#f59e0b', rojo: '#dc2626' };
let medicamentoEnAlerta = null;
let intervaloAlertas = null;
let sesion = 0;
let staffDatos = [];
let staffRol = 'medico';
let fichaEnviada = '';
let temporizadorFicha = null;
let mesCalendario = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const vistaAuth = $('vistaAuth');
const vistaPanel = $('vistaPanel');
const formLogin = $('formLogin');
const formRegistro = $('formRegistro');
const DIAS_SEMANA = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];

async function fetchAPI(path, options = {}, _reintentando) {
  return window.__fetchAPIHook ? window.__fetchAPIHook(fetchAPIBase, path, options, _reintentando) : fetchAPIBase(path, options, _reintentando);
}
async function fetchAPIBase(path, options = {}, _reintentando) {
  const headers = Object.assign({}, options.headers || {});
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(`${API}${path}`, { ...options, headers });
  } catch (error) {
    throw new Error('No se pudo conectar con el servidor. Revisa tu conexión a internet.');
  }
  const texto = await res.text();
  let datos = {};
  try { datos = texto ? JSON.parse(texto) : {}; } catch { datos = {}; }

  if (res.status === 401 && !_reintentando && refreshToken) {
    const renovado = await renovarToken();
    if (renovado) return fetchAPI(path, options, true);
  }

  if (datos && typeof datos.ok !== 'undefined') {
    if (!datos.ok) {
      const error = new Error(mensajeDeError(datos.error, 'Ocurrió un error con el servidor.'));
      error.status = datos.status;
      error.details = datos.error?.details;
      throw error;
    }
    return datos;
  }
  if (!res.ok) throw new Error(`Error del servidor (HTTP ${res.status}).`);
  return { ok: true, status: res.status, data: datos };
}

function mensajeDeError(error, predeterminado) {
  if (!error) return predeterminado;
  if (error.details && typeof error.details === 'object') {
    const valores = Object.values(error.details).flat().filter(Boolean);
    if (valores.length) return String(valores[0]);
  }
  return error.message || predeterminado;
}

async function renovarToken() {
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API}/auth/refresh/`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: refreshToken })
    });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok || !datos.ok || !datos.data?.access) return false;
    accessToken = datos.data.access;
    localStorage.setItem('taco_access', accessToken);
    if (datos.data.refresh) {
      refreshToken = datos.data.refresh;
      localStorage.setItem('taco_refresh', refreshToken);
    }
    return true;
  } catch {
    return false;
  }
}

function nombreEnPantalla(nombre) {
  const texto = String(nombre || '').trim() || 'Paciente';
  if ($('nombrePaciente')) $('nombrePaciente').textContent = texto;
  if ($('nombreUsuarioPanel')) $('nombreUsuarioPanel').textContent = texto;
  if ($('nombrePacienteInicio')) $('nombrePacienteInicio').textContent = texto;
}

function dosisANumero(txt) {
  if (txt === null || txt === undefined) return 0;
  const t = String(txt).trim().replace(',', '.');
  if (!t) return 0;
  return t.split('+').reduce((suma, parte) => {
    const f = parte.trim().match(/^(\d+)\/(\d+)$/);
    const n = f ? Number(f[1]) / Number(f[2]) : Number(parte);
    return suma + (Number.isFinite(n) ? n : 0);
  }, 0);
}
function pintarBarrasPlan() {
  const cont = $('planBarras'); if (!cont) return;
  const etiquetas = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  const totales = DIAS_SEMANA.map(dia => listaMedicamentosActual.reduce((s, m) => s + dosisANumero(m.horarioSemanal && m.horarioSemanal[dia]), 0));
  const max = Math.max(...totales, 0);
  const hoy = (new Date().getDay() + 6) % 7;
  cont.replaceChildren();
  if (!max) { cont.style.height = 'auto'; cont.textContent = 'Sin dosis registradas.'; if ($('planResumen')) $('planResumen').textContent = ''; return; }
  cont.style.height = '240px';
  totales.forEach((t, i) => {
    const b = document.createElement('div'); b.className = 'barra' + (i === hoy ? ' hoy' : '');
    const v = document.createElement('b'); v.textContent = String(Math.round(t * 100) / 100);
    const barra = document.createElement('i'); barra.style.height = `${Math.max(6, t / max * 170)}px`;
    const e = document.createElement('span'); e.textContent = etiquetas[i];
    b.append(v, barra, e); cont.append(b);
  });
  const semanal = totales.reduce((s, t) => s + t, 0);
  if ($('planResumen')) $('planResumen').textContent = `Comprimidos por día (hoy resaltado). Total semanal: ${Math.round(semanal * 100) / 100}.`;
}
function pintarBarrasINR(registros) {
  const cont = $('barrasINR'); if (!cont) return;
  const lecturas = registros.filter(r => numeroSeguro(r.valorINR) !== null).slice(0, 7).reverse();
  cont.replaceChildren();
  if (!lecturas.length) { cont.style.height = 'auto'; cont.textContent = 'Aún no hay lecturas de INR.'; return; }
  cont.style.height = '240px';
  const max = Math.max(...lecturas.map(r => numeroSeguro(r.valorINR)), 0.1);
  lecturas.forEach(r => {
    const v = numeroSeguro(r.valorINR);
    const b = document.createElement('div'); b.className = 'barra';
    const t = document.createElement('b'); t.textContent = String(v); t.style.color = COLOR_ESTADO[clasificarLectura(r)] || '#16a34a';
    const barra = document.createElement('i'); barra.style.height = `${Math.max(6, v / max * 170)}px`; barra.style.background = COLOR_ESTADO[clasificarLectura(r)] || '#16a34a';
    const e = document.createElement('span'); e.textContent = fechaLegible(r.fechaLectura).slice(0, 5);
    b.append(t, barra, e); cont.append(b);
  });
}

function limpiarMedico(texto) {
  if (!texto) return '';
  let t = String(texto).replace(/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, '').replace(/\s{2,}/g, ' ').replace(/\s+,/g, ',').trim().replace(/^,|,$/g, '').trim();
  if (t.includes(',')) { const [ap, ...no] = t.split(','); t = `${no.join(' ').trim()} ${ap.trim()}`.trim(); }
  return t.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, s, c) => s + c.toUpperCase());
}
function pastillasSVG(n) {
  const entero = Math.floor(n + 1e-9), frac = n - entero;
  const R = 15, c = 17, base = `<circle cx="${c}" cy="${c}" r="${R}" fill="#fff" stroke="#0C8F68" stroke-width="2.5"/>`;
  let out = '';
  for (let i = 0; i < entero; i++) out += `<svg width="38" height="38" viewBox="0 0 34 34" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${R}" fill="#00CC9F" stroke="#0C8F68" stroke-width="2.5"/><line x1="4" y1="${c}" x2="30" y2="${c}" stroke="#0C8F68" stroke-width="1.5"/></svg>`;
  if (frac > 0.05) {
    const ang = -Math.PI / 2 + 2 * Math.PI * frac;
    const x = c + R * Math.cos(ang), y = c + R * Math.sin(ang), grande = frac > 0.5 ? 1 : 0;
    out += `<svg width="38" height="38" viewBox="0 0 34 34" aria-hidden="true">${base}<path d="M${c},${c} L${c},${c - R} A${R},${R} 0 ${grande} 1 ${x.toFixed(2)},${y.toFixed(2)} Z" fill="#00CC9F"/></svg>`;
  }
  return out;
}

function limpiarFicha() {
  ['taco_medico', 'taco_ultimo_control', 'taco_diagnosticos'].forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  pintarFicha();
}
function verificarFicha() {
  if (fichaCarga.med && fichaCarga.inr && !listaMedicamentosActual.length && fichaCarga.totalINR === 0) limpiarFicha();
}
function pintarFicha() {
  if (!$('fichaMedica')) return;
  const medico = limpiarMedico(localStorage.getItem('taco_medico'));
  $('fichaMedico').textContent = medico || 'No registrado';
  const ult = localStorage.getItem('taco_ultimo_control');
  $('fichaUltimoControl').textContent = ult ? formatearFechaISO(ult) : 'No registrado';
  const proximos = [...controlesPorDia().keys()].filter(f => f >= fechaLocalISO(new Date())).sort();
  $('fichaProximoControl').textContent = proximos.length ? formatearFechaISO(proximos[0]) : 'No registrado';
  const diag = leerDiagnosticosGuardados();
  const ul = $('fichaDiagnosticos'); ul.replaceChildren();
  (diag.length ? diag : ['No registrados']).forEach(d => { const li = document.createElement('li'); li.textContent = String(d).replace(/[.,;\s]+$/, ''); ul.append(li); });
  programarSyncFicha();
}
function confirmadaRealHoy(m) {
  if (!m || !m.confirmadaHoy) return false;
  if (m.fechaUltimaConfirmacion) return String(m.fechaUltimaConfirmacion).slice(0, 10) === fechaLocalISO(new Date());
  return true;
}
function textoFechaHoy() {
  const t = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
let tomasRecientes = [];
async function cargarTomasRecientes() {
  try {
    const r = await fetchAPI('/tomas/?page_size=100');
    tomasRecientes = Array.isArray(r.data?.results) ? r.data.results : [];
  } catch (e) { /* sin internet: se usa solo la ultima confirmacion */ }
}
// Devuelve true (te la tomaste), false (no te la tomaste) o null (ayer no te correspondia / no hay datos).
function estadoDeAyer(m) {
  const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
  const dia = DIAS_SEMANA[(ayer.getDay() + 6) % 7];
  const dosis = (m.horarioSemanal || {})[dia];
  if (!dosis || dosis === '0') return null;
  const iso = fechaLocalISO(ayer);
  const hoyISO = fechaLocalISO(new Date());
  if (m.fechaUltimaConfirmacion && String(m.fechaUltimaConfirmacion).slice(0, 10) === iso) return true;
  const propias = tomasRecientes.filter(t => t.medicamento === m.id && t.estado === 'tomada');
  if (propias.some(t => fechaLocalISO(new Date(t.fechaHora)) === iso)) return true;
  // Solo se dice "no te la tomaste" si el medicamento ya tenia tomas registradas antes de hoy.
  const yaEnUso = propias.some(t => fechaLocalISO(new Date(t.fechaHora)) < iso) || (m.fechaUltimaConfirmacion && String(m.fechaUltimaConfirmacion).slice(0, 10) < iso);
  return yaEnUso ? false : null;
}
function horaPasada(m) {
  const [h, min] = String(m.horaProgramada || '17:00').split(':').map(Number);
  const ahora = new Date();
  return ahora.getHours() * 60 + ahora.getMinutes() >= (h || 0) * 60 + (min || 0);
}
function pintarHoy() {
  const cont = $('contenidoHoy'); if (!cont) return;
  cont.replaceChildren();
  const fechaHoy = document.createElement('p'); fechaHoy.className = 'hoy-fecha'; fechaHoy.style.cssText = 'font-weight:700;margin:0 0 8px'; fechaHoy.textContent = `Hoy · ${textoFechaHoy()}`;
  cont.append(fechaHoy);
  const tomas = listaMedicamentosActual.filter(m => { const d = dosisDeHoy(m.horarioSemanal); return d && d !== '0'; });
  if (!listaMedicamentosActual.length) { cont.innerHTML = '<p class="ficha-vacio">Aún no tienes medicamentos. Sube la foto de tu hoja más abajo, en "Escáner de recetas".</p>'; return; }
  if (!tomas.length) { cont.innerHTML = '<p class="ficha-vacio">Hoy no te corresponde tomar ningún medicamento.</p>'; return; }
  tomas.forEach(m => {
    const dosis = dosisDeHoy(m.horarioSemanal);
    const fila = document.createElement('div'); fila.className = 'hoy-item';
    const datos = document.createElement('div'); datos.className = 'hoy-datos';
    const nombre = document.createElement('strong'); nombre.textContent = m.nombre || 'Medicamento';
    const detalle = document.createElement('span');
    detalle.textContent = `Dosis: ${dosis} comprimido(s) · Hora: ${String(m.horaProgramada || '').slice(0, 5) || '—'}`;
    datos.append(nombre, detalle);
    const pil = document.createElement('div'); pil.className = 'hoy-pastillas'; pil.innerHTML = pastillasSVG(dosisANumero(dosis));
    fila.append(datos, pil);
    const hora = String(m.horaProgramada || '').slice(0, 5) || '—';
    const ayer = estadoDeAyer(m);
    if (confirmadaRealHoy(m) && !horaPasada(m) && ayer !== null) {
      // Ya la registro hoy, pero todavia no es la hora: el titular sigue siendo el de AYER (cambia a las 17:00).
      fila.classList.add(ayer ? 'hoy-estado-ok' : 'hoy-estado-no');
      const caja = document.createElement('div'); caja.className = 'hoy-accion';
      const t = document.createElement('span'); t.className = ayer ? 'hoy-hecho' : 'hoy-no'; t.textContent = ayer ? '✓ Ayer te la tomaste' : '✗ Ayer no te la tomaste';
      const peq = document.createElement('small'); peq.className = 'hoy-peq'; peq.textContent = `Hoy ya la anotaste ✓ · a las ${hora} aquí dirá "Hoy ya te la tomaste"`;
      caja.append(t, peq); fila.append(caja);
    } else if (confirmadaRealHoy(m)) {
      fila.classList.add('hoy-estado-ok');
      const ok = document.createElement('span'); ok.className = 'hoy-hecho'; ok.textContent = '✓ Hoy ya te la tomaste'; fila.append(ok);
    } else {
      const vencida = horaPasada(m);
      const caja = document.createElement('div'); caja.className = 'hoy-accion';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-primary'; b.dataset.confirmarHoy = ''; b.dataset.id = m.id;
      if (!vencida && ayer !== null) {
        // De 00:00 hasta la hora de la toma: el mensaje principal es el de AYER.
        fila.classList.add(ayer ? 'hoy-estado-ok' : 'hoy-estado-no');
        const t = document.createElement('span'); t.className = ayer ? 'hoy-hecho' : 'hoy-no'; t.textContent = ayer ? '✓ Ayer te la tomaste' : '✗ Ayer no te la tomaste';
        const peq = document.createElement('small'); peq.className = 'hoy-peq'; peq.textContent = `Hoy te toca a las ${hora}`;
        b.textContent = 'Ya lo tomé hoy';
        caja.append(t, peq, b);
      } else if (vencida) {
        fila.classList.add('hoy-estado-no');
        const t = document.createElement('span'); t.className = 'hoy-no'; t.textContent = `✗ Hoy no te la tomaste (era a las ${hora})`;
        b.textContent = 'Ya la tomé (atrasada)';
        caja.append(t, b);
      } else {
        fila.classList.add('hoy-estado-pend');
        const t = document.createElement('span'); t.className = 'hoy-pendiente'; t.textContent = `Pendiente · hoy a las ${hora}`;
        b.textContent = 'Ya lo tomé';
        caja.append(t, b);
      }
      fila.append(caja);
    }
    cont.append(fila);
  });
}
let diaPintadoHoy = fechaLocalISO(new Date()), minutoPintadoHoy = '';
setInterval(() => {
  const ahora = new Date(), marca = `${fechaLocalISO(ahora)} ${ahora.getHours()}:${ahora.getMinutes()}`;
  if (marca === minutoPintadoHoy) return;
  const cambioDia = fechaLocalISO(ahora) !== diaPintadoHoy;
  minutoPintadoHoy = marca;
  if (cambioDia) { diaPintadoHoy = fechaLocalISO(ahora); if (accessToken && typeof cargarMedicamentos === 'function') { cargarMedicamentos(); return; } }
  if (listaMedicamentosActual.length) pintarHoy();
}, 20000);
$('tarjetaHoy')?.addEventListener('click', async e => {
  const b = e.target.closest('[data-confirmar-hoy]'); if (!b) return;
  b.disabled = true; b.textContent = 'Guardando…';
  try { await fetchAPI(`/medicamentos/${b.dataset.id}/confirmar/`, { method: 'POST' }); await cargarMedicamentos(); }
  catch (error) { alert(error.message || 'No se pudo conectar con el servidor.'); b.disabled = false; b.textContent = 'Ya lo tomé'; }
});
(function () {
  let activo = false;
  try { activo = localStorage.getItem('taco_texto_grande') === '1'; } catch (e) {}
  const btn = $('btnTextoGrande');
  function aplicar() { document.body.classList.toggle('texto-grande', activo); if (btn) { btn.setAttribute('aria-pressed', String(activo)); btn.textContent = activo ? 'A− Letra normal' : 'A+ Letra grande'; } }
  aplicar();
  btn?.addEventListener('click', () => { activo = !activo; try { localStorage.setItem('taco_texto_grande', activo ? '1' : '0'); } catch (e) {} aplicar(); });
})();
function nombreParecido(a, b) {
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z]+/);
  const x = (norm(a) || [''])[0], y = (norm(b) || [''])[0];
  if (!x || !y) return false;
  const d = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return d[x.length][y.length] <= 2;
}

function contadorMedicamentos() {
  const cantidad = listaMedicamentosActual.length;
  if ($('totalMedicamentos')) $('totalMedicamentos').textContent = String(cantidad);
  if ($('totalMedicamentosResumen')) $('totalMedicamentosResumen').textContent = String(cantidad);
  pintarBarrasPlan();
  pintarTratamientoHistorial();
}
function pintarTratamientoHistorial() {
  const cont = $('tratamientoHistorial'); if (!cont) return;
  cont.replaceChildren();
  const meds = listaMedicamentosActual || [];
  const t = document.createElement('h3'); t.textContent = 'Tratamiento actual'; cont.append(t);
  if (!meds.length) { const p = document.createElement('p'); p.textContent = 'Aún no hay tratamiento registrado.'; cont.append(p); return; }
  meds.forEach(m => {
    const d = document.createElement('div'); d.className = 'th-med';
    const n = document.createElement('strong'); n.textContent = m.nombre; d.append(n);
    [`Hora de toma: ${String(m.horaProgramada || '').slice(0, 5) || '—'}`, `Dosis por día: ${diasSemanaResumen(m.horarioSemanal)}`].forEach(x => { const p = document.createElement('p'); p.textContent = x; d.append(p); });
    cont.append(d);
  });
}
function reiniciarResumen() {
  listaMedicamentosActual = [];
  fichaCarga = { med: false, inr: false, totalINR: 0 };
  contadorMedicamentos();
  if ($('listaMedicamentos')) $('listaMedicamentos').innerHTML = '<li>Cargando medicamentos...</li>';
  if ($('listaHistorial')) $('listaHistorial').innerHTML = '<li>Cargando historial...</li>';
  if ($('indicadorAdherenciaValor')) $('indicadorAdherenciaValor').textContent = '—';
  pintarReporte([]);
  pintarEstadisticas([]);
  dibujarCalendario();
}
async function mostrarPanel() {
  if (!localStorage.getItem('taco_rol') && accessToken) {
    try { const p = await fetchAPI('/auth/perfil/'); localStorage.setItem('taco_rol', (p.data && p.data.rol) || 'paciente'); } catch (e) { /* si falla, se trata como paciente */ }
  }
  const rol = localStorage.getItem('taco_rol') || 'paciente';
  sesion++;
  vistaAuth?.classList.add('hidden');
  if (rol === 'admin' || rol === 'medico') {
    vistaPanel?.classList.add('hidden');
    document.body.classList.remove('rol-paciente');
    $('vistaStaff')?.classList.remove('hidden');
    iniciarStaff(rol);
    return;
  }
  $('vistaStaff')?.classList.add('hidden');
  document.body.classList.add('rol-paciente');
  vistaPanel?.classList.remove('hidden');
  nombreEnPantalla(localStorage.getItem('taco_nombre'));
  reiniciarResumen();
  cargarHistorial();
  cargarMedicamentos();
  restaurarFichaDelServidor();
  pedirRutSiFalta();
  cargarClimaCiudad();
  pedirPermisoNotificaciones();
  iniciarRevisionDeAlertas();
  limpiarQR();
  mostrarQRCuidador(false, true).then(() => { if (!$('qrcode-container')?.hasChildNodes()) setTimeout(() => mostrarQRCuidador(false, true), 8000); });
}
function mostrarAuth() {
  sesion++;
  vistaPanel?.classList.add('hidden');
  $('vistaStaff')?.classList.add('hidden');
  document.body.classList.remove('rol-paciente');
  vistaAuth?.classList.remove('hidden');
  $('alertaPastilla')?.classList.add('hidden');
  medicamentoEnAlerta = null;
  detenerAlarma();
  if (intervaloAlertas) { clearInterval(intervaloAlertas); intervaloAlertas = null; }
  dibujarCalendario();
}
function numeroSeguro(valor) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  const texto = String(valor).trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(texto)) return null;
  const numero = Number(texto);
  return Number.isFinite(numero) && numero > 0 && numero < 20 ? numero : null;
}
function fechaDesdeTexto(valor) {
  // "2026-12-31" (solo fecha) se interpreta como día local; si no, se usa Date normal (evita el error de un día menos)
  const m = String(valor).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(valor);
}
function fechaLegible(valor) {
  if (!valor) return 'No registrado';
  const fecha = fechaDesdeTexto(valor);
  return Number.isNaN(fecha.getTime()) ? 'No registrado' : fecha.toLocaleDateString('es-CL');
}
function diasRestantesHasta(valor) {
  if (!valor) return null;
  const objetivo = fechaDesdeTexto(valor);
  if (Number.isNaN(objetivo.getTime())) return null;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const destino = new Date(objetivo.getFullYear(), objetivo.getMonth(), objetivo.getDate());
  return Math.round((destino - hoy) / 86400000);
}
function textoDiasRestantes(valor) {
  const dias = diasRestantesHasta(valor);
  if (dias === null) return '—';
  if (dias < 0) return 'Vencido';
  if (dias === 0) return 'Hoy';
  return `${dias} d.`;
}
function dosisDeHoy(horarioSemanal) {
  const hoy = DIAS_SEMANA[(new Date().getDay() + 6) % 7];
  return (horarioSemanal || {})[hoy] ?? '';
}
function colorAdherenciaMed(m) {
  const corresponde = dosisDeHoy(m.horarioSemanal) && dosisDeHoy(m.horarioSemanal) !== '0';
  if (!corresponde) return 'verde';
  if (confirmadaRealHoy(m)) return 'verde';
  const [h, min] = String(m.horaProgramada || '00:00').split(':').map(Number);
  const ahora = new Date();
  const yaPaso = ahora.getHours() > h || (ahora.getHours() === h && ahora.getMinutes() > (min ?? 0) + 30);
  return yaPaso ? 'rojo' : 'amarillo';
}
function calcularAdherenciaGeneral() {
  if (!listaMedicamentosActual.length) return '—';
  const colores = listaMedicamentosActual.map(colorAdherenciaMed);
  if (colores.includes('rojo')) return 'Baja';
  if (colores.includes('amarillo')) return 'Regular';
  return 'Buena';
}
function proximoControlGeneral() {
  const fechas = listaMedicamentosActual
    .map(m => m.proximoControl)
    .filter(Boolean)
    .sort();
  const hoyISO = fechaLocalISO(new Date());
  return fechas.find(f => f >= hoyISO) || fechas[0] || null;
}
function diasSemanaResumen(horarioSemanal) {
  if (!horarioSemanal) return 'No registrada';
  const dias = [
    ['lunes', 'Lun'], ['martes', 'Mar'], ['miercoles', 'Mié'],
    ['jueves', 'Jue'], ['viernes', 'Vie'], ['sabado', 'Sáb'], ['domingo', 'Dom']
  ];
  return dias.map(([clave, etiqueta]) => `${etiqueta}: ${horarioSemanal[clave] || '—'}`).join(' · ');
}
function pintarReporte(registros) {
  pintarBarrasINR(registros);
  const ultimo = registros[0];
  const valor = ultimo ? numeroSeguro(ultimo.valorINR) : null;
  if ($('ultimoINRPanel')) $('ultimoINRPanel').textContent = valor === null ? '—' : String(ultimo.valorINR);
  if ($('ultimoRangoPanel')) $('ultimoRangoPanel').textContent = ultimo ? `${ultimo.rangoTerapeuticoMin ?? '—'} a ${ultimo.rangoTerapeuticoMax ?? '—'}` : '—';
  if ($('estadoRangoPanel')) {
    const el = $('estadoRangoPanel');
    let txt = 'SIN DATOS', col = '#94a3b8';
    if (ultimo && valor !== null) {
      const mn0 = numeroSeguro(ultimo.rangoTerapeuticoMin), mx0 = numeroSeguro(ultimo.rangoTerapeuticoMax);
      if (mn0 !== null && valor < mn0) { txt = 'BAJO'; col = COLOR_ESTADO[clasificarLectura(ultimo)] || '#f59e0b'; }
      else if (mx0 !== null && valor > mx0) { txt = 'ALTO'; col = COLOR_ESTADO[clasificarLectura(ultimo)] || '#dc2626'; }
      else { txt = 'EN RANGO'; col = COLOR_ESTADO.verde || '#16a34a'; }
    }
    el.textContent = txt; el.style.background = col;
  }
  if ($('cuentaRangoPanel')) {
    const dentro = registros.filter(r => { const v = numeroSeguro(r.valorINR), a = numeroSeguro(r.rangoTerapeuticoMin), b = numeroSeguro(r.rangoTerapeuticoMax); return v !== null && (a === null || v >= a) && (b === null || v <= b); }).length;
    $('cuentaRangoPanel').textContent = registros.length ? `${dentro} de ${registros.length} lecturas dentro del rango` : '';
  }
  if ($('medicoTratante')) $('medicoTratante').textContent = `Médico tratante: ${localStorage.getItem('taco_medico') || 'No registrado'}`;
  dibujarCalendario();

  if ($('indicadorINRValor')) $('indicadorINRValor').textContent = valor === null ? '—' : String(ultimo.valorINR);
  if ($('indicadorProximoValor')) $('indicadorProximoValor').textContent = textoDiasRestantes(proximoControlGeneral());

  const colorEstado = ultimo ? clasificarLectura(ultimo) : null;
  const ultimoCritico = colorEstado === 'rojo';

  const tarjetaReporte = $('seccionReporte');
  if (tarjetaReporte) {
    tarjetaReporte.style.borderLeft = ultimoCritico ? '5px solid #dc2626' : '5px solid transparent';
  }
  const tarjetaHero = $('tarjetaIndicadorINR');
  if (tarjetaHero) {
    tarjetaHero.classList.remove('inr-verde', 'inr-amarillo', 'inr-rojo');
    if (colorEstado) tarjetaHero.classList.add(`inr-${colorEstado}`);
  }

  const circuloGauge = $('gaugeINRCirculo');
  if (circuloGauge) {
    const CIRCUNFERENCIA = 2 * Math.PI * 52;
    const minRango = ultimo ? numeroSeguro(ultimo.rangoTerapeuticoMin) : null;
    const maxRango = ultimo ? numeroSeguro(ultimo.rangoTerapeuticoMax) : null;
    let porcentaje = 0;
    if (valor !== null && minRango !== null && maxRango !== null && maxRango > minRango) {
      porcentaje = Math.max(0.04, Math.min(1, (valor - minRango) / (maxRango - minRango)));
    } else if (valor !== null) {
      porcentaje = 0.5;
    }
    circuloGauge.style.strokeDasharray = `${(porcentaje * CIRCUNFERENCIA).toFixed(1)} ${CIRCUNFERENCIA.toFixed(1)}`;
  }

  const resumen = $('reporteResumen');
  if (resumen) {
    resumen.replaceChildren();
    if (!registros.length) {
      resumen.textContent = 'Aún no tienes lecturas INR guardadas.';
    } else {
      const v = numeroSeguro(ultimo.valorINR), mn = numeroSeguro(ultimo.rangoTerapeuticoMin), mx = numeroSeguro(ultimo.rangoTerapeuticoMax);
      const estado = clasificarLectura(ultimo) || 'verde';
      const caja = document.createElement('div'); caja.className = `alerta-inr ${estado}`;
      let msg;
      if (mn !== null && v < mn) msg = `Tu INR (${v}) está BAJO el rango (${mn} a ${mx}). Llama hoy a tu médico o a tu policlínico.`;
      else if (mx !== null && v > mx) msg = `Tu INR (${v}) está ALTO sobre el rango (${mn} a ${mx}). Llama hoy a tu médico o a tu policlínico.`;
      else msg = `Tu INR (${v}) está dentro de tu rango (${mn} a ${mx}).`;
      caja.textContent = msg;
      const pie = document.createElement('div'); pie.className = 'muted';
      pie.textContent = `${registros.length} lectura(s) guardada(s). Última: ${fechaLegible(ultimo.fechaLectura)}.`;
      resumen.append(caja, pie);
    }
  }

  const svg = $('graficoINR'), vacio = $('graficoINRVacio'), fechas = $('graficoINRFechas');
  const lecturas = registros.filter(r => numeroSeguro(r.valorINR) !== null).slice(0, 6).reverse();

  const miniTendencia = $('miniTendenciaINR');
  if (miniTendencia) {
    if (lecturas.length >= 2) {
      const valoresMini = lecturas.map(r => numeroSeguro(r.valorINR));
      const infMini = Math.min(...valoresMini), supMini = Math.max(...valoresMini);
      const rangoMini = Math.max(supMini - infMini, 0.1);
      const puntosMini = valoresMini.map((v, i) => {
        const x = i * 100 / (valoresMini.length - 1);
        const y = 36 - ((v - infMini) / rangoMini) * 30;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      miniTendencia.setAttribute('points', puntosMini);
    } else {
      miniTendencia.setAttribute('points', '');
    }
  }

  if (!lecturas.length) {
    svg?.classList.add('hidden'); vacio?.classList.remove('hidden');
    if (fechas) fechas.replaceChildren();
    return;
  }
  svg?.classList.remove('hidden'); vacio?.classList.add('hidden');
  const valores = lecturas.map(r => numeroSeguro(r.valorINR));
  const inferior = Math.max(0, Math.min(...valores) - 0.5);
  const superior = Math.max(...valores) + 0.5;
  const rango = Math.max(superior - inferior, 0.1);
  const puntos = valores.map((v, i) => ({ x: lecturas.length === 1 ? 300 : 30 + i * 540 / (lecturas.length - 1), y: 155 - ((v - inferior) / rango) * 125 }));
  const coordenadas = puntos.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `M${puntos[0].x.toFixed(1)},155 L${puntos.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L')} L${puntos[puntos.length - 1].x.toFixed(1)},155 Z`;
  const hayAlgunaCritica = lecturas.some(r => clasificarLectura(r) === 'rojo');
  if ($('graficoINRArea')) $('graficoINRArea').setAttribute('d', area);
  if ($('graficoINRLinea')) {
    $('graficoINRLinea').setAttribute('points', coordenadas);
    $('graficoINRLinea').setAttribute('stroke', COLOR_ESTADO[clasificarLectura(lecturas[lecturas.length - 1])] || '#16a34a');
  }
  const grupo = $('graficoINRPuntos');
  if (grupo) {
    grupo.replaceChildren();
    puntos.forEach((p, i) => {
      const esCritico = clasificarLectura(lecturas[i]) === 'rojo';
      const circulo = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circulo.setAttribute('cx', p.x.toFixed(1)); circulo.setAttribute('cy', p.y.toFixed(1));
      circulo.setAttribute('r', '5'); circulo.setAttribute('class', 'inr-punto');
      circulo.setAttribute('fill', COLOR_ESTADO[clasificarLectura(lecturas[i])] || '#16a34a');
      const titulo = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titulo.textContent = `${fechaLegible(lecturas[i].fechaLectura)}: INR ${lecturas[i].valorINR}${esCritico ? ' (fuera de rango)' : ''}`;
      circulo.append(titulo); grupo.append(circulo);
    });
  }
  if (fechas) {
    fechas.replaceChildren();
    lecturas.forEach(r => { const span = document.createElement('span'); span.textContent = fechaLegible(r.fechaLectura); fechas.append(span); });
  }
}
function clasificarLectura(r) {
  const valor = numeroSeguro(r.valorINR);
  const min = numeroSeguro(r.rangoTerapeuticoMin);
  const max = numeroSeguro(r.rangoTerapeuticoMax);
  if (valor === null) return null;
  if (min === null || max === null) return 'verde';
  if (valor >= min && valor <= max) return 'verde';
  const margen = Math.max((max - min) * 0.2, 0.3);
  if (valor >= min - margen && valor <= max + margen) return 'amarillo';
  return 'rojo';
}
function pintarEstadisticas(registros) {
  const vacio = $('estadisticasVacio'), contenido = $('estadisticasContenido');
  const clasificadas = registros.map(clasificarLectura).filter(Boolean);
  if (!vacio || !contenido) return;
  if (!clasificadas.length) { vacio.classList.remove('hidden'); contenido.classList.add('hidden'); return; }
  vacio.classList.add('hidden'); contenido.classList.remove('hidden');
  const total = clasificadas.length;
  const conteo = { verde: 0, amarillo: 0, rojo: 0 };
  clasificadas.forEach(c => conteo[c]++);
  const pct = clave => Math.round((conteo[clave] / total) * 100);
  const pctVerde = pct('verde'), pctAmarillo = pct('amarillo'), pctRojo = 100 - pctVerde - pctAmarillo;
  if ($('donutVerde')) { $('donutVerde').setAttribute('stroke-dasharray', `${pctVerde} 100`); $('donutVerde').setAttribute('stroke-dashoffset', '25'); }
  if ($('donutAmarillo')) { $('donutAmarillo').setAttribute('stroke-dasharray', `${pctAmarillo} 100`); $('donutAmarillo').setAttribute('stroke-dashoffset', String(25 - pctVerde)); }
  if ($('donutRojo')) { $('donutRojo').setAttribute('stroke-dasharray', `${pctRojo} 100`); $('donutRojo').setAttribute('stroke-dashoffset', String(25 - pctVerde - pctAmarillo)); }
  if ($('donutTexto')) $('donutTexto').textContent = `${pctVerde}%`;
  const leyenda = $('leyendaEstadisticas');
  if (leyenda) {
    leyenda.innerHTML = `
      <div><span class="punto-leyenda" style="background:#00CC9F"></span>${pctVerde}% En rango (verde)</div>
      <div><span class="punto-leyenda" style="background:#F2B705"></span>${pctAmarillo}% En el límite (amarillo)</div>
      <div><span class="punto-leyenda" style="background:#DC2626"></span>${pctRojo}% Fuera de rango (rojo)</div>
    `;
  }
}
function fechaLocalISO(fecha) {
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
}
function fechaControlISO(valor) {
  if (!valor) return null;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fechaLocalISO(fecha);
}
function formatearFechaISO(clave) {
  const [anio, mes, dia] = clave.split('-').map(Number);
  return new Intl.DateTimeFormat('es-CL', { dateStyle: 'long' }).format(new Date(anio, mes - 1, dia));
}
function controlesPorDia() {
  const controles = new Map();
  for (const med of listaMedicamentosActual) {
    const clave = fechaControlISO(med.proximoControl);
    if (!clave) continue;
    if (!controles.has(clave)) controles.set(clave, []);
    controles.get(clave).push(med.nombre || 'Tratamiento');
  }
  return controles;
}
function dibujarCalendario() {
  const contenedor = $('calendarioPanel');
  if (!contenedor) return;
  const titulo = $('tituloMesCalendario');
  const descripcion = $('detalleProximoControl');
  const anio = mesCalendario.getFullYear();
  const mes = mesCalendario.getMonth();
  if (titulo) titulo.textContent = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric' }).format(mesCalendario);
  contenedor.replaceChildren();
  const controles = controlesPorDia();
  const fechaHoy = fechaLocalISO(new Date());
  const semana = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  for (const nombre of semana) {
    const elemento = document.createElement('span');
    elemento.className = 'calendario-semana';
    elemento.textContent = nombre;
    contenedor.append(elemento);
  }
  const primerDia = new Date(anio, mes, 1);
  const desplazamiento = (primerDia.getDay() + 6) % 7;
  for (let i = 0; i < desplazamiento; i++) {
    const hueco = document.createElement('span');
    hueco.className = 'calendario-hueco';
    hueco.setAttribute('aria-hidden', 'true');
    contenedor.append(hueco);
  }
  const totalDias = new Date(anio, mes + 1, 0).getDate();
  for (let dia = 1; dia <= totalDias; dia++) {
    const fecha = fechaLocalISO(new Date(anio, mes, dia));
    const celda = document.createElement('span');
    celda.className = 'calendario-dia';
    celda.textContent = String(dia);
    const textoFecha = formatearFechaISO(fecha);
    const nombres = controles.get(fecha);
    if (fecha === fechaHoy) celda.classList.add('calendario-hoy');
    if (nombres) {
      celda.classList.add('calendario-control');
      celda.title = `Control guardado: ${nombres.join(', ')}`;
    }
    celda.setAttribute('aria-label', `${textoFecha}. ${nombres ? `Control guardado: ${nombres.join(', ')}` : 'Sin control guardado'}`);
    contenedor.append(celda);
  }
  if (descripcion) {
    const proximos = [...controles.keys()].filter(fecha => fecha >= fechaHoy).sort();
    const siguiente = proximos[0];
    const textoControl = siguiente
      ? `Próximo control: ${formatearFechaISO(siguiente)} (${controles.get(siguiente).join(', ')})`
      : 'No hay fechas de próximo control guardadas.';
    descripcion.replaceChildren();
    const fila = document.createElement('div');
    fila.className = 'cita-fila';
    const cuerpo = document.createElement('div');
    const linea1 = document.createElement('strong');
    linea1.id = 'proximaConsultaTexto';
    linea1.style.fontSize = '17px';
    linea1.textContent = textoControl;
    cuerpo.append(linea1);
    fila.append(cuerpo);
    descripcion.append(fila);
  }
  pintarFicha();
  pintarHoy();
}
$('mesAnterior')?.addEventListener('click', () => {
  mesCalendario = new Date(mesCalendario.getFullYear(), mesCalendario.getMonth() - 1, 1);
  dibujarCalendario();
});
$('mesSiguiente')?.addEventListener('click', () => {
  mesCalendario = new Date(mesCalendario.getFullYear(), mesCalendario.getMonth() + 1, 1);
  dibujarCalendario();
});
$('formControl')?.addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('mensajeControl'), valor = ($('inputControl')?.value || '').trim();
  const pon = (t, ok) => { if (msg) { msg.textContent = t; msg.style.color = ok ? '#0C8F68' : '#DC2626'; } };
  if (!valor) { pon('Elige primero la fecha de tu control.', false); return; }
  if (valor < fechaLocalISO(new Date())) { pon('La fecha no puede ser anterior a hoy.', false); return; }
  if (!listaMedicamentosActual.length) { pon('Primero guarda tu medicamento (escanea tu receta o escríbela). El control se guarda junto al tratamiento.', false); return; }
  const boton = e.submitter || e.target.querySelector('button'); if (boton) boton.disabled = true;
  pon('Guardando…', true);
  try {
    for (const m of listaMedicamentosActual) await fetchAPI(`/medicamentos/${m.id}/`, { method: 'PATCH', body: JSON.stringify({ proximoControl: valor }) });
    await cargarMedicamentos();
    const [an, me] = valor.split('-').map(Number); mesCalendario = new Date(an, me - 1, 1); dibujarCalendario();
    pon(`✓ Control guardado para el ${formatearFechaISO(valor)}.`, true);
    $('inputControl').value = '';
  } catch (err) { pon(err.message || 'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.', false); }
  finally { if (boton) boton.disabled = false; }
});
if ($('inputControl')) $('inputControl').min = fechaLocalISO(new Date());
dibujarCalendario();
if (accessToken && idUsuario) mostrarPanel();
if ($('btnGuardarINR')) $('btnGuardarINR').style.display = 'none';
if ($('mensajeGuardarINR')) $('mensajeGuardarINR').style.display = 'none';

function obtenerUbicacionActual() {
  return new Promise((resolve, reject) => {
    const pluginNativo = window.Capacitor?.Plugins?.Geolocation;
    if (pluginNativo?.getCurrentPosition) {
      pluginNativo.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 })
        .then(posicion => resolve({ latitude: posicion.coords.latitude, longitude: posicion.coords.longitude }))
        .catch(reject);
      return;
    }
    if (!('geolocation' in navigator)) { reject(new Error('Geolocalización no disponible')); return; }
    navigator.geolocation.getCurrentPosition(
      posicion => resolve({ latitude: posicion.coords.latitude, longitude: posicion.coords.longitude }),
      reject, { timeout: 8000 }
    );
  });
}

function textoClima(codigo) {
  if ([0].includes(codigo)) return 'Despejado';
  if ([1].includes(codigo)) return 'Mayormente despejado';
  if ([2].includes(codigo)) return 'Parcialmente nublado';
  if ([3].includes(codigo)) return 'Nublado';
  if ([45, 48].includes(codigo)) return 'Con neblina';
  if ([51, 53, 55, 56, 57].includes(codigo)) return 'Llovizna';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(codigo)) return 'Con lluvia';
  if ([71, 73, 75, 77, 85, 86].includes(codigo)) return 'Con nieve';
  if ([95, 96, 99].includes(codigo)) return 'Tormenta eléctrica';
  return 'Clima actual';
}

function iconoClima(codigo) {
  const sol = (cx, r, rayo) => `<circle cx="${cx}" cy="12" r="${r}" fill="url(#gradSol)"/><ellipse cx="${cx - r * 0.3}" cy="${12 - r * 0.35}" rx="${r * 0.4}" ry="${r * 0.25}" fill="#fff" opacity=".35"/>` +
    [0, 45, 90, 135, 180, 225, 270, 315].map(a => {
      const rad = a * Math.PI / 180, x1 = cx + Math.cos(rad) * (r + 2), y1 = 12 + Math.sin(rad) * (r + 2), x2 = cx + Math.cos(rad) * (r + rayo), y2 = 12 + Math.sin(rad) * (r + rayo);
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="url(#gradSol)" stroke-width="2.4" stroke-linecap="round"/>`;
    }).join('');
  const nube = (grad, cy) => `<path d="M6 ${cy + 3.5}a4 4 0 0 1 .4-7.98 5 5 0 0 1 9.6-1.3A4.2 4.2 0 0 1 17 ${cy + 3.5}H6Z" fill="url(#${grad})"/><ellipse cx="9" cy="${cy - 2.5}" rx="3" ry="1.7" fill="#fff" opacity=".4"/>`;

  if ([0, 1].includes(codigo)) {
    return `<svg viewBox="0 0 24 24">${sol(12, 5.4, 3)}</svg>`;
  }
  if (codigo === 2) {
    return `<svg viewBox="0 0 24 24">${sol(7.5, 3.6, 2.2)}${nube('gradNubeClara', 13.5)}</svg>`;
  }
  if (codigo === 3) {
    return `<svg viewBox="0 0 24 24">${nube('gradNubeGris', 12.5)}</svg>`;
  }
  if ([45, 48].includes(codigo)) {
    return `<svg viewBox="0 0 24 24">${nube('gradNubeGris', 10)}<rect x="4" y="16" width="16" height="2" rx="1" fill="url(#gradNubeGris)" opacity=".9"/><rect x="6" y="19.5" width="12" height="2" rx="1" fill="url(#gradNubeGris)" opacity=".7"/></svg>`;
  }
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(codigo)) {
    return `<svg viewBox="0 0 24 24">${nube('gradNubeLluvia', 11.5)}<path d="M8 18c0 1 .8 1.8 1.8 1.8S11.6 19 11.6 18c0-1-1.8-3.2-1.8-3.2S8 17 8 18Z" fill="url(#gradGota)"/><path d="M13.2 19.3c0 .85.68 1.5 1.5 1.5s1.5-.65 1.5-1.5c0-.85-1.5-2.7-1.5-2.7s-1.5 1.85-1.5 2.7Z" fill="url(#gradGota)"/></svg>`;
  }
  if ([71, 73, 75, 77, 85, 86].includes(codigo)) {
    return `<svg viewBox="0 0 24 24">${nube('gradNubeLluvia', 11.5)}<circle cx="9" cy="18.3" r="1.5" fill="url(#gradCopo)"/><circle cx="14" cy="19.6" r="1.5" fill="url(#gradCopo)"/><circle cx="17.5" cy="16.8" r="1.3" fill="url(#gradCopo)"/></svg>`;
  }
  if ([95, 96, 99].includes(codigo)) {
    return `<svg viewBox="0 0 24 24">${nube('gradNubeTormenta', 11.5)}<path d="M12.5 14.5l-3 5h2.6l-1.6 4.5 4.3-6h-2.6l1.8-3.5Z" fill="url(#gradRayo)"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24">${nube('gradNubeClara', 12.5)}</svg>`;
}

async function cargarClimaCiudad() {
  const contenedor = $('climaContenido'), nombreCiudad = $('climaCiudadNombre');
  if (!contenedor) return;
  try {
    const { latitude, longitude } = await obtenerUbicacionActual();
    try {
      const [resClima, resCiudad] = await Promise.all([
        fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true&daily=weathercode,temperature_2m_max,temperature_2m_min&timezone=auto`),
        fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=es`)
      ]);
      const datosClima = await resClima.json();
      const datosCiudad = await resCiudad.json();
      const actual = datosClima.current_weather;
      if (nombreCiudad) nombreCiudad.textContent = datosCiudad.city || datosCiudad.locality || 'Tu ubicación';

      const diario = datosClima.daily;
      let filaPronostico = '';
      if (diario?.time?.length) {
        filaPronostico = diario.time.slice(0, 6).map((fecha, i) => {
          const esHoy = i === 0;
          const etiqueta = esHoy ? 'Hoy' : new Date(fecha + 'T00:00:00').toLocaleDateString('es-CL', { weekday: 'short' }).replace('.', '');
          return `<div class="clima-dia"><span>${etiqueta}</span>${iconoClima(diario.weathercode[i])}<strong>${Math.round(diario.temperature_2m_max[i])}°</strong><small>${Math.round(diario.temperature_2m_min[i])}°</small></div>`;
        }).join('');
      }

      contenedor.innerHTML = `
        <div class="clima-actual">
          <div class="clima-icono-grande">${iconoClima(actual?.weathercode ?? 0)}</div>
          <div><p class="clima-temp-grande">${actual?.temperature ?? '—'}°</p><p class="clima-sub">${textoClima(actual?.weathercode ?? 0)}</p></div>
        </div>
        ${filaPronostico ? `<div class="clima-pronostico">${filaPronostico}</div>` : ''}`;
    } catch (error) {
      console.error('Error obteniendo clima:', error);
      contenedor.innerHTML = '<p class="reporte-resumen">No se pudo cargar el clima.</p>';
    }
  } catch (error) {
    contenedor.innerHTML = '<p class="reporte-resumen">Activa la ubicación del celular para ver el clima.</p>';
  }
}

async function compartirUbicacion(automatico) {
  const mensaje = $('mensajeUbicacion');
  if (mensaje) mensaje.textContent = 'Obteniendo tu ubicación...';
  let latitude, longitude;
  try {
    ({ latitude, longitude } = await obtenerUbicacionActual());
  } catch (error) {
    if (mensaje) mensaje.textContent = 'Activa la ubicación del celular para poder compartirla.';
    return;
  }
  const link = `https://maps.google.com/?q=${latitude},${longitude}`;
  const nombre = localStorage.getItem('taco_nombre') || 'Paciente';
  const texto = automatico
    ? `Alerta de HealthTech TACO: ${nombre} no ha confirmado su medicamento. Esta es su ubicación: ${link}`
    : `Mi ubicación en este momento: ${link}`;
  try {
    const pluginNativo = window.Capacitor?.Plugins?.Share;
    if (pluginNativo?.share) {
      await pluginNativo.share({ title: 'Mi ubicación - HealthTech TACO', text: texto });
      if (mensaje) mensaje.textContent = 'Listo, elige con quién compartirla.';
    } else if (navigator.share) {
      await navigator.share({ title: 'Mi ubicación - HealthTech TACO', text: texto });
      if (mensaje) mensaje.textContent = 'Listo, elige con quién compartirla.';
    } else {
      await navigator.clipboard.writeText(texto);
      if (mensaje) mensaje.textContent = 'Copiado. Pégalo en WhatsApp o mensajes para enviarlo.';
    }
  } catch (error) {
    if (mensaje) mensaje.textContent = 'No se pudo abrir para compartir.';
  }
}
$('btnCompartirUbicacion')?.addEventListener('click', () => compartirUbicacion(false));
$('btnProbarAlarma')?.addEventListener('click', () => {
  mostrarAlertaPastilla({ nombre: 'Medicamento de prueba', dosisHoy: '1 comprimido' });
});

formLogin?.addEventListener('submit', async e => {
  e.preventDefault();
  const mensaje = $('mensajeAuth');
  if (mensaje) mensaje.textContent = '';
  const falloLogin = errorCorreo($('loginEmail').value) || (!$('loginPassword').value ? 'Escribe tu contraseña.' : '');
  if (falloLogin) { if (mensaje) mensaje.textContent = falloLogin; return; }
  try {
    const datos = await fetchAPI('/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ email: $('loginEmail').value.trim(), password: $('loginPassword').value })
    });
    const info = datos.data || {};
    if (!info.access || !info.usuario?.id) {
      if (mensaje) mensaje.textContent = 'El servidor no devolvió los datos esperados.';
      return;
    }
    accessToken = info.access; refreshToken = info.refresh; idUsuario = info.usuario.id;
    localStorage.setItem('taco_access', accessToken);
    localStorage.setItem('taco_refresh', refreshToken || '');
    localStorage.setItem('taco_id', String(idUsuario));
    localStorage.setItem('taco_nombre', info.usuario.nombre ?? 'Paciente');
    localStorage.setItem('taco_rol', info.usuario.rol || 'paciente');
    reproducirIntro(function () { mostrarPanel(); });
  } catch (error) {
    console.error('Error al iniciar sesión:', error);
    if (mensaje) mensaje.textContent = error.message || 'No se puede conectar con el servidor. Revisa que esté encendido.';
  }
});
// ---- RUT chileno: dar formato y validar el dígito verificador ----
function normalizarRutCliente(t) {
  const l = String(t || '').replace(/[^0-9kK]/g, '').toUpperCase();
  if (l.length < 8 || l.length > 9) return null;
  const cuerpo = l.slice(0, -1), dv = l.slice(-1);
  if (!/^\d+$/.test(cuerpo)) return null;
  let suma = 0, f = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { suma += Number(cuerpo[i]) * f; f = f === 7 ? 2 : f + 1; }
  const r = 11 - (suma % 11), esperado = r === 11 ? '0' : r === 10 ? 'K' : String(r);
  return esperado === dv ? `${Number(cuerpo)}-${dv}` : null;
}
function formatearRutMientrasEscribe(input) {
  const l = input.value.replace(/[^0-9kK]/g, '').toUpperCase().slice(0, 9);
  if (l.length <= 1) { input.value = l; return; }
  const cuerpo = l.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  input.value = `${cuerpo}-${l.slice(-1)}`;
}
$('regRut')?.addEventListener('input', e => formatearRutMientrasEscribe(e.target));
// Cuentas creadas antes de pedir el RUT: se pide una sola vez al entrar.
async function pedirRutSiFalta() {
  try {
    if ((localStorage.getItem('taco_rol') || 'paciente') !== 'paciente') return;
    const p = await fetchAPI('/auth/perfil/');
    if (!p.data || p.data.rut || document.getElementById('dialogoRut')) return;
    const d = document.createElement('div'); d.id = 'dialogoRut'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    d.innerHTML = '<div class="caja"><h2>Registra tu RUT</h2><p>Lo necesitamos una sola vez, para comprobar que las recetas que escaneas son tuyas.</p><input id="dialogoRutInput" type="text" placeholder="12.345.678-5" maxlength="12" autocomplete="off" aria-label="RUT"><p id="dialogoRutMsg" role="alert"></p><div class="acciones"><button type="button" id="dialogoRutGuardar" class="btn-primary">Guardar RUT</button></div></div>';
    document.body.append(d);
    const inp = d.querySelector('#dialogoRutInput'), msg = d.querySelector('#dialogoRutMsg');
    inp.addEventListener('input', () => formatearRutMientrasEscribe(inp)); inp.focus();
    d.querySelector('#dialogoRutGuardar').addEventListener('click', async () => {
      const rut = normalizarRutCliente(inp.value);
      if (!rut) { msg.textContent = 'El RUT no es válido. Revisa el número y el dígito verificador.'; return; }
      try { await fetchAPI('/auth/rut/', { method: 'POST', body: JSON.stringify({ rut }) }); d.remove(); }
      catch (e) { msg.textContent = e.message || 'No se pudo guardar el RUT. Inténtalo de nuevo.'; }
    });
  } catch (e) { /* sin internet: se pedirá en la próxima entrada */ }
}
// ---- Validaciones del formulario (el servidor las repite: nunca se confía solo en el navegador) ----
function errorNombre(n) {
  const t = String(n || '').trim().replace(/\s+/g, ' ');
  if (!t) return 'Escribe tu nombre y apellido.';
  if (/[^\p{L} '.\-]/u.test(t)) return 'El nombre solo puede tener letras (sin números ni símbolos).';
  const palabras = t.split(' ').filter(p => (p.match(/\p{L}/gu) || []).length >= 2);
  if (palabras.length < 2) return 'Escribe tu nombre y apellido (por ejemplo: Ana Pérez).';
  if (t.length > 100) return 'El nombre es demasiado largo.';
  return '';
}
function errorCorreo(c) {
  const t = String(c || '').trim();
  if (!t) return 'Escribe tu correo.';
  if (t.length > 150 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(t)) return 'Escribe un correo completo, por ejemplo nombre@dominio.cl.';
  return '';
}
function errorClave(clave, repetida, nombre, correo) {
  if (clave.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (/^\d+$/.test(clave)) return 'La contraseña no puede ser solo números.';
  if (clave !== repetida) return 'Las contraseñas no coinciden.';
  const bajo = clave.toLowerCase();
  if ([correo.split('@')[0], ...nombre.split(' ')].some(p => p.length >= 4 && bajo.includes(p.toLowerCase()))) return 'La contraseña no puede parecerse a tu nombre o correo.';
  return '';
}
formRegistro?.addEventListener('submit', async e => {
  e.preventDefault();
  const mensaje = $('mensajeRegistro');
  if (mensaje) mensaje.textContent = '';
  const nombreReg = $('regNombre').value.trim().replace(/\s+/g, ' '), correoReg = $('regEmail').value.trim();
  const rutRegistro = normalizarRutCliente($('regRut')?.value);
  const fallo = errorNombre(nombreReg) || errorCorreo(correoReg)
    || (!rutRegistro ? 'El RUT no es válido. Revisa el número y el dígito verificador (ej. 12.345.678-5).' : '')
    || errorClave($('regPassword').value, $('regConfirmPassword').value, nombreReg, correoReg);
  if (fallo) { if (mensaje) mensaje.textContent = fallo; return; }
  try {
    await fetchAPI('/auth/registro/', {
      method: 'POST',
      body: JSON.stringify({
        nombre: nombreReg,
        email: correoReg,
        rut: rutRegistro,
        password: $('regPassword').value
      })
    });
    formRegistro.reset(); $('tabLogin')?.click();
    setTimeout(() => { if ($('mensajeAuth')) $('mensajeAuth').textContent = 'Cuenta creada. Ahora inicia sesión.'; }, 850);
  } catch (error) {
    console.error('Error en registro:', error);
    if (mensaje) mensaje.textContent = error.message || 'No se puede conectar con el servidor. Revisa que esté encendido.';
  }
});
async function cerrarSesion() {
  try {
    if (refreshToken) await fetchAPI('/auth/logout/', { method: 'POST', body: JSON.stringify({ refresh: refreshToken }) });
  } catch { /* no bloquea el cierre de sesión local */ }
  localStorage.removeItem('taco_access'); localStorage.removeItem('taco_refresh');
  localStorage.removeItem('taco_id'); localStorage.removeItem('taco_nombre'); localStorage.removeItem('taco_rol');
  accessToken = null; refreshToken = null; idUsuario = null; listaMedicamentosActual = [];
  fichaCarga = { med: false, inr: false, totalINR: 0 }; limpiarFicha();
  limpiarQR(); contadorMedicamentos(); nombreEnPantalla('Paciente'); pintarReporte([]); mostrarAuth();
}
$('btnSalir')?.addEventListener('click', cerrarSesion);
$('btnSalirStaff')?.addEventListener('click', cerrarSesion);

function crearPopupReceta() {
  if ($('popupReceta')) return $('popupReceta');
  const overlay = document.createElement('div');
  overlay.id = 'popupReceta';
  overlay.style.cssText = 'display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);align-items:center;justify-content:center;z-index:9999;padding:16px;overflow-y:auto;';
  overlay.innerHTML = `
    <div style="background:#fff;border-radius:12px;padding:24px;max-width:460px;width:100%;max-height:85vh;overflow-y:auto;color:#111;">
      <h3 style="margin-top:0">Revisa los datos antes de guardar</h3>
      <div id="popupRecetaContenido" style="font-size:14px;line-height:1.6"></div>
      <p style="font-size:12px;color:#555;margin-top:12px">Compara estos datos con la hoja original antes de aceptar. Los datos se guardan tal como están en la hoja. La hora de toma no la lee la IA: compruébala.</p>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button id="popupRecetaCancelar" type="button" style="flex:1;padding:10px;border-radius:8px;border:1px solid #ccc;background:#fff;cursor:pointer;font-size:14px">Cancelar</button>
        <button id="popupRecetaAceptar" type="button" style="flex:1;padding:10px;border-radius:8px;border:none;background:#16a34a;color:#fff;cursor:pointer;font-size:14px">Aceptar y guardar</button>
      </div>
    </div>
  `;
  document.body.append(overlay);
  return overlay;
}
function diasSemanaTexto(dosisDiaria) {
  const dias = [
    ['lunes', 'Lunes'], ['martes', 'Martes'], ['miercoles', 'Miércoles'],
    ['jueves', 'Jueves'], ['viernes', 'Viernes'], ['sabado', 'Sábado'], ['domingo', 'Domingo']
  ];
  if (!dosisDiaria) return '<li>No se detectó un calendario de dosis.</li>';
  return dias.map(([clave, etiqueta]) => `<li>${etiqueta}: ${seguroHTML(dosisDiaria[clave] ?? '—')}</li>`).join('');
}
function parsearRangoTerapeutico(texto) {
  if (!texto) return { min: null, max: null };
  const numeros = String(texto).replace(',', '.').match(/\d+(?:\.\d+)?/g);
  if (!numeros || numeros.length < 2) return { min: null, max: null };
  return { min: Number(numeros[0]), max: Number(numeros[1]) };
}
function seguroHTML(valor) {
  return String(valor).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}


function fechaControlISO(valor) {
  if (!valor) return null;
  const t = String(valor).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return null;
}
function fechaControlValida(valor) {
  const iso = fechaControlISO(valor);
  return iso && iso >= fechaLocalISO(new Date()) ? iso : null;
}
function historialINRValido(datos) {
  const h = datos && Array.isArray(datos.historial_inr) ? datos.historial_inr : [];
  const hoy = fechaLocalISO(new Date());
  return h.map(x => ({ fecha: fechaControlISO(x && x.fecha), inr: Number(String((x && x.inr) ?? '').replace(',', '.')) }))
    .filter(x => x.fecha && x.fecha <= hoy && Number.isFinite(x.inr) && x.inr > 0 && x.inr < 15)
    .map(x => ({ fecha: x.fecha, inr: String(x.inr) }));
}
function diagnosticosLista(datos) {
  const d = datos && datos.diagnosticos;
  if (Array.isArray(d)) return d.map(x => String(x).trim()).filter(Boolean);
  if (typeof d === 'string' && d.trim()) return [d.trim()];
  return [];
}
function leerDiagnosticosGuardados() {
  try { const v = JSON.parse(localStorage.getItem('taco_diagnosticos') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

function unidadDesdeNombre(nombre) {
  const m = String(nombre || '').match(/\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ml)\b/i);
  return m ? m[0].replace(/\s+/g, '') : 'No indicada';
}
function mostrarPopupReceta(datosExtraidos) {
  return new Promise(resolve => {
    const overlay = crearPopupReceta();
    const contenido = $('popupRecetaContenido');
    const { min, max } = parsearRangoTerapeutico(datosExtraidos.rango_terapeutico);
    const inr = datosExtraidos.inr_actual ? Number(String(datosExtraidos.inr_actual).replace(',', '.')) : null;
    const medicamentos = Array.isArray(datosExtraidos.medicamentos) ? datosExtraidos.medicamentos : [];

    contenido.innerHTML = `
      <p><strong>INR:</strong> ${seguroHTML(datosExtraidos.inr_actual ?? 'No legible')}</p>
      <p><strong>Rango terapéutico:</strong> ${seguroHTML(datosExtraidos.rango_terapeutico ?? '—')}</p>
      <p><strong>Médico:</strong> ${seguroHTML(datosExtraidos.medico ?? 'No indicado')}</p>
      <p><strong>Último control:</strong> ${seguroHTML(datosExtraidos.fecha_ultimo_control ?? 'No indicado')}</p>
      <p><strong>Próximo control:</strong> ${seguroHTML(datosExtraidos.fecha_control ?? 'No indicado')}</p>
      <p><strong>Diagnóstico(s):</strong> ${seguroHTML(diagnosticosLista(datosExtraidos).join(', ') || 'No indicado')}</p>
      ${historialINRValido(datosExtraidos).length ? `<p><strong>Historial INR de la hoja:</strong></p><ul style="margin:4px 0 0 18px;padding:0">${historialINRValido(datosExtraidos).map(h => `<li>${seguroHTML(formatearFechaISO(h.fecha))}: INR ${seguroHTML(h.inr)}</li>`).join('')}</ul>` : ''}
      ${medicamentos.map((med, i) => `
        <div style="border-top:1px solid #eee;margin-top:10px;padding-top:10px">
          <p><strong>Medicamento ${medicamentos.length > 1 ? i + 1 : ''}:</strong> ${seguroHTML(med.nombre ?? 'No indicado')}</p>
          <label style="display:block;font-size:13px;margin-top:6px">Hora de toma
            <input type="time" id="recetaHora-${i}" value="08:00" style="display:block;width:100%;padding:8px;border-radius:8px;border:1px solid #ccc;margin-top:3px">
          </label>
          <p style="margin-top:8px"><strong>Dosis por día detectadas:</strong></p>
          <ul style="margin:4px 0 0 18px;padding:0">${diasSemanaTexto(med.dosis_diaria)}</ul>
        </div>
      `).join('') || '<p>No se detectó ningún medicamento en la hoja.</p>'}
    `;
    overlay.style.display = 'flex';
    const limpiar = () => { overlay.style.display = 'none'; };
    $('popupRecetaCancelar').onclick = () => { limpiar(); resolve(null); };
    $('popupRecetaAceptar').onclick = () => {
      const medicamentosConfirmados = medicamentos.map((med, i) => ({
        nombre: med.nombre || 'Medicamento',
        unidadPastilla: unidadDesdeNombre(med.nombre),
        horaProgramada: $(`recetaHora-${i}`)?.value || '08:00',
        horarioSemanal: DIAS_SEMANA.reduce((acc, dia) => { acc[dia] = (med.dosis_diaria?.[dia]) || ''; return acc; }, {}),
        proximoControl: fechaControlValida(datosExtraidos.fecha_control)
      }));
      limpiar();
      resolve({ inr, min, max, medico: datosExtraidos.medico || null, ultimoControl: fechaControlISO(datosExtraidos.fecha_ultimo_control), diagnosticos: diagnosticosLista(datosExtraidos), historial: historialINRValido(datosExtraidos), medicamentos: medicamentosConfirmados });
    };
  });
}

$('formReceta')?.addEventListener('submit', async e => {
  e.preventDefault();
  const archivo = $('inputImagen')?.files?.[0];
  const mensaje = $('mensajeReceta'), resultado = $('resultadoAlerta');
  const boton = $('formReceta')?.querySelector('button[type="submit"]');
  if (!archivo) { if (mensaje) mensaje.textContent = 'Selecciona una imagen primero.'; return; }
  if (!accessToken) { if (mensaje) mensaje.textContent = 'Inicia sesión para analizar la receta.'; return; }
  const textoBoton = boton?.textContent;
  if (boton) { boton.disabled = true; boton.textContent = 'Analizando...'; }
  if (mensaje) { mensaje.textContent = 'Analizando imagen con IA...'; mensaje.style.color = ''; }
  resultado?.classList.add('hidden');
  const formData = new FormData(); formData.append('imagen', archivo);
  try {
    const datos = await fetchAPI('/recetas/analizar/', { method: 'POST', body: formData });
    const datosExtraidos = datos.data || {};

    const confirmado = await mostrarPopupReceta(datosExtraidos);
    if (!confirmado) {
      if (mensaje) mensaje.textContent = 'Escaneo cancelado. No se guardó ningún dato.';
      if ($('inputImagen')) $('inputImagen').value = '';
      document.dispatchEvent(new CustomEvent('receta-procesada', { detail: { estado: 'cancelado' } }));
      return;
    }

    if (mensaje) mensaje.textContent = 'Guardando...';
    if (window.guardarRecetaBiblioteca) await window.guardarRecetaBiblioteca(archivo, confirmado);

    if (confirmado.medico) localStorage.setItem('taco_medico', confirmado.medico);
    if (confirmado.ultimoControl) localStorage.setItem('taco_ultimo_control', confirmado.ultimoControl);
    if (confirmado.diagnosticos && confirmado.diagnosticos.length) localStorage.setItem('taco_diagnosticos', JSON.stringify(confirmado.diagnosticos));

    let registroGuardado = null;
    if (confirmado.min !== null && confirmado.max !== null) {
      if (confirmado.historial && confirmado.historial.length) {
        const previos = await fetchAPI('/registros-inr/?page_size=100');
        const existentes = new Set((previos.data?.results || []).map(r => `${fechaLocalISO(new Date(r.fechaLectura))}|${Number(r.valorINR)}`));
        for (const h of confirmado.historial) {
          if (existentes.has(`${h.fecha}|${Number(h.inr)}`)) continue;
          const res = await fetchAPI('/registros-inr/', {
            method: 'POST',
            body: JSON.stringify({ valorINR: Number(h.inr), rangoTerapeuticoMin: confirmado.min, rangoTerapeuticoMax: confirmado.max, fechaLectura: new Date(`${h.fecha}T12:00:00`).toISOString() })
          });
          if (!registroGuardado) registroGuardado = res.data;
        }
        if (!registroGuardado) registroGuardado = { valorINR: confirmado.historial[0].inr, rangoTerapeuticoMin: confirmado.min, rangoTerapeuticoMax: confirmado.max };
      } else if (confirmado.inr !== null) {
        const resRegistro = await fetchAPI('/registros-inr/', {
          method: 'POST',
          body: JSON.stringify({ valorINR: confirmado.inr, rangoTerapeuticoMin: confirmado.min, rangoTerapeuticoMax: confirmado.max })
        });
        registroGuardado = resRegistro.data;
      }
    }

    await cargarMedicamentos();
    const yaUsados = new Set();
    for (const med of confirmado.medicamentos) {
      const existente = listaMedicamentosActual.find(x => !yaUsados.has(x.id) && nombreParecido(x.nombre, med.nombre));
      if (existente) {
        yaUsados.add(existente.id);
        const cambios = { ...med };
        if (!cambios.proximoControl) delete cambios.proximoControl;
        if (cambios.unidadPastilla === 'No indicada' && existente.unidadPastilla) delete cambios.unidadPastilla;
        // Receta nueva sobre un medicamento ya guardado: se actualizan SOLO las dosis de la semana y el próximo control.
        const parche = {};
        if (cambios.proximoControl) parche.proximoControl = cambios.proximoControl;
        if (cambios.horarioSemanal && Object.values(cambios.horarioSemanal).some(v => String(v || '').trim())) parche.horarioSemanal = cambios.horarioSemanal;
        if (Object.keys(parche).length) await fetchAPI(`/medicamentos/${existente.id}/`, { method: 'PATCH', body: JSON.stringify(parche) });
      } else {
        await fetchAPI('/medicamentos/', { method: 'POST', body: JSON.stringify(med) });
      }
    }

    if (resultado) {
      const estado = resultado.querySelector('.resultado-estado'), detalle = resultado.querySelector('.resultado-detalle');
      if (estado) estado.textContent = registroGuardado ? 'Lectura de INR guardada' : 'Medicamento(s) guardado(s)';
      if (detalle) detalle.textContent = registroGuardado
        ? `INR: ${registroGuardado.valorINR} | Rango: ${registroGuardado.rangoTerapeuticoMin} - ${registroGuardado.rangoTerapeuticoMax}`
        : `Se guardaron ${confirmado.medicamentos.length} medicamento(s).`;
      resultado.classList.remove('hidden');
    }

    if (mensaje) mensaje.textContent = 'Listo. Revisa abajo en "Mis medicamentos" y confirma el tratamiento.';
    document.dispatchEvent(new CustomEvent('receta-procesada', { detail: { estado: 'ok' } }));
    if ($('inputImagen')) $('inputImagen').value = '';
    await cargarHistorial();
    await cargarMedicamentos();
    $('herramientaMedicamentos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    console.error('Error analizando receta:', error);
    if (/No se pudo conectar/i.test(error.message || '') && window.encolarReceta) {
      await window.encolarReceta(archivo);
      if ($('inputImagen')) $('inputImagen').value = '';
      if (mensaje) mensaje.textContent = 'Sin internet: guardé la foto de tu receta. Se leerá sola cuando vuelva la conexión.';
    } else if (mensaje) { mensaje.textContent = error.message || 'No se pudo conectar con el servidor. Revisa que esté encendido.'; mensaje.style.color = '#DC2626'; }
    document.dispatchEvent(new CustomEvent('receta-procesada', { detail: { estado: 'error' } }));
  } finally {
    if (boton) { boton.disabled = false; boton.textContent = textoBoton; }
  }
});

$('formMedicamento')?.addEventListener('submit', async e => {
  e.preventDefault(); if (!accessToken) return;
  const form = $('formMedicamento');
  const fechaAConfirmar = fechaControlISO($('medProximoControl')?.value);
  const payload = {
    nombre: $('medNombre')?.value.trim() || '',
    unidadPastilla: $('medUnidad')?.value.trim() || '',
    horaProgramada: $('medHora')?.value || '17:00',
    horarioSemanal: {
      lunes: $('dia-lunes')?.value || '1',
      martes: $('dia-martes')?.value || '1',
      miercoles: $('dia-miercoles')?.value || '1',
      jueves: $('dia-jueves')?.value || '1',
      viernes: $('dia-viernes')?.value || '1',
      sabado: $('dia-sabado')?.value || '1',
      domingo: $('dia-domingo')?.value || '1'
    },
    proximoControl: fechaAConfirmar
  };
  const textoConfirmacion = `Verifica con la receta original antes de guardar:\nMedicamento: ${payload.nombre}\nFecha del próximo control: ${fechaAConfirmar ? formatearFechaISO(fechaAConfirmar) : 'sin fecha'}\n\n¿Guardar tratamiento?`;
  if (!window.confirm(textoConfirmacion)) return;
  try {
    await fetchAPI('/medicamentos/', { method: 'POST', body: JSON.stringify(payload) });
    form.reset(); if ($('medHora')) $('medHora').value = '17:00';
    await cargarMedicamentos(); alert('Tratamiento guardado.');
  } catch (error) {
    console.error('Error al guardar:', error);
    alert(error.message || 'No se pudo conectar con el servidor.');
  }
});

async function cargarMedicamentos() {
  const lista = $('listaMedicamentos'); if (!lista || !accessToken) return;
  const sesionAlSolicitar = sesion, tokenAlSolicitar = accessToken;
  lista.innerHTML = '<li>Cargando medicamentos...</li>';
  try {
    const datos = await fetchAPI('/medicamentos/?page_size=100&ordering=nombre');
    if (sesionAlSolicitar !== sesion || tokenAlSolicitar !== accessToken) return;
    listaMedicamentosActual = Array.isArray(datos.data?.results) ? datos.data.results : [];
    await cargarTomasRecientes();
    fichaCarga.med = true; verificarFicha();
    contadorMedicamentos();
    dibujarCalendario();
    if ($('indicadorAdherenciaValor')) $('indicadorAdherenciaValor').textContent = calcularAdherenciaGeneral();
    if ($('indicadorProximoValor')) $('indicadorProximoValor').textContent = textoDiasRestantes(proximoControlGeneral());
    dibujarCalendario();
    if (!listaMedicamentosActual.length) { lista.innerHTML = '<li>No tienes medicamentos registrados.</li>'; return; }
    lista.innerHTML = listaMedicamentosActual.map(m => {
      const colorSemaforo = colorAdherenciaMed(m);
      const semaforo = `<span class="punto-semaforo punto-${colorSemaforo}" aria-hidden="true"></span>`;
      const dosisHoy = dosisDeHoy(m.horarioSemanal);
      const corresponde = dosisHoy && dosisHoy !== '0';
      let accion;
      if (confirmadaRealHoy(m)) accion = '<p class="muted">Ya confirmaste la toma de hoy.</p>';
      else if (corresponde) accion = `<button type="button" class="btn-primary" data-confirmar-toma data-id="${m.id}" style="margin-top:8px">Confirmar toma de hoy</button>`;
      else accion = '<p class="muted">Hoy no corresponde tomar esta pastilla.</p>';
      return `<li><article class="medicamento-item">
        <h3>${semaforo} ${seguroHTML(m.nombre || 'Medicamento')}</h3>
        <p>Unidad: ${seguroHTML(m.unidadPastilla || 'No indicada')}</p>
        <p>Hora de toma: ${seguroHTML(String(m.horaProgramada || '').slice(0, 5) || 'No indicada')}</p>
        <p>Dosis de hoy: ${seguroHTML(dosisHoy || '—')}</p>
        <p>Dosis por día: ${seguroHTML(diasSemanaResumen(m.horarioSemanal))}</p>
        <p>Próximo control: ${seguroHTML(fechaLegible(m.proximoControl))}</p>
        ${accion}
        <button type="button" class="btn-eliminar" data-eliminar-med data-id="${m.id}" data-nombre="${seguroHTML(m.nombre || '')}">Eliminar este medicamento</button>
      </article></li>`;
    }).join('');
  } catch (error) {
    if (sesionAlSolicitar !== sesion) return;
    console.error('Error cargando medicamentos:', error);
    lista.innerHTML = `<li>${seguroHTML(error.message || 'Error de conexión al cargar medicamentos.')}</li>`;
  }
}
$('listaMedicamentos')?.addEventListener('click', async e => {
  const del = e.target.closest('[data-eliminar-med]');
  if (del) {
    if (!confirm(`¿Eliminar "${del.dataset.nombre}" de tu lista? Esta acción no se puede deshacer.`)) return;
    del.disabled = true;
    try { await fetchAPI(`/medicamentos/${del.dataset.id}/`, { method: 'DELETE' }); await cargarMedicamentos(); }
    catch (error) { alert(error.message || 'No se pudo eliminar.'); del.disabled = false; }
    return;
  }
  const boton = e.target.closest('[data-confirmar-toma]');
  if (!boton) return;
  const idMedicamento = boton.dataset.id;
  boton.disabled = true;
  try {
    await fetchAPI(`/medicamentos/${idMedicamento}/confirmar/`, { method: 'POST' });
    alert('Toma confirmada correctamente.');
    await cargarMedicamentos();
  } catch (error) {
    console.error('Error confirmando toma:', error);
    alert(error.message || 'No se pudo conectar con el servidor.');
  } finally {
    boton.disabled = false;
  }
});

$('listaHistorial')?.addEventListener('click', async e => {
  const del = e.target.closest('[data-eliminar-inr]'); if (!del) return;
  if (!confirm('¿Eliminar esta lectura de INR? Esta acción no se puede deshacer.')) return;
  del.disabled = true;
  try { await fetchAPI(`/registros-inr/${del.dataset.id}/`, { method: 'DELETE' }); await cargarHistorial(); }
  catch (error) { alert(error.message || 'No se pudo eliminar.'); del.disabled = false; }
});

async function cargarHistorial() {
  const lista = $('listaHistorial'); if (!lista || !accessToken || !idUsuario) return;
  const sesionAlSolicitar = sesion, tokenAlSolicitar = accessToken;
  lista.innerHTML = '<li>Cargando historial...</li>';
  try {
    const datos = await fetchAPI('/registros-inr/?page_size=100');
    if (sesionAlSolicitar !== sesion || tokenAlSolicitar !== accessToken) return;
    const registros = Array.isArray(datos.data?.results) ? datos.data.results : [];
    fichaCarga.inr = true; fichaCarga.totalINR = registros.length; verificarFicha();
    pintarReporte(registros);
    pintarEstadisticas(registros);
    if (!registros.length) { lista.innerHTML = '<li>No hay registros INR guardados.</li>'; return; }
    lista.innerHTML = registros.map(r => `<li><article class="historial-item"><p><strong>Fecha:</strong> ${seguroHTML(fechaLegible(r.fechaLectura))}</p><p><strong>INR:</strong> ${seguroHTML(r.valorINR ?? 'N/A')}</p><p><strong>Rango:</strong> ${seguroHTML(r.rangoTerapeuticoMin ?? 'N/A')} - ${seguroHTML(r.rangoTerapeuticoMax ?? 'N/A')}</p><p class="muted">${clasificarLectura(r) === 'rojo' ? 'Fuera del rango terapéutico' : 'Dentro del rango normal'}</p><button type="button" class="btn-eliminar" data-eliminar-inr data-id="${r.id}">Eliminar esta lectura</button></article></li>`).join('');
  } catch (error) {
    if (sesionAlSolicitar !== sesion) return;
    console.error('Error cargando historial:', error);
    lista.innerHTML = `<li>${seguroHTML(error.message || 'Error de conexión al cargar historial.')}</li>`;
    if ($('reporteResumen')) $('reporteResumen').textContent = 'No se pudo cargar el reporte INR.';
  }
}
$('btnActualizarHistorial')?.addEventListener('click', cargarHistorial);
$('btnEnviarCorreo')?.addEventListener('click', async () => {
  const boton = $('btnEnviarCorreo'), msg = $('mensajeCorreo');
  if (!accessToken || !boton) return;
  boton.disabled = true; msg.textContent = 'Enviando...';
  try {
    const r = await fetchAPI('/control/enviar-correo/', { method: 'POST' });
    msg.textContent = r.data?.mensaje || 'Listo. Revisa tu correo.';
  } catch (error) {
    msg.textContent = error.message || 'No se pudo enviar el correo.';
  }
  boton.disabled = false;
});


function urlCuidador(token) {
  const base = location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
  return `${base}cuidador.html?t=${encodeURIComponent(token)}`;
}
function limpiarQR() {
  const c = $('qrcode-container'); if (c) c.replaceChildren();
  if ($('qrAcciones')) $('qrAcciones').hidden = true;
  if ($('btnGenerarQR')) $('btnGenerarQR').hidden = false;
}
function dibujarQR(token) {
  const cont = $('qrcode-container'); if (!cont) return;
  cont.replaceChildren();
  const url = urlCuidador(token);
  if (typeof QRCode === 'undefined') { cont.textContent = 'No se pudo cargar el generador de QR. Revisa tu conexión.'; return; }
  new QRCode(cont, { text: url, width: 240, height: 240, correctLevel: QRCode.CorrectLevel.M });
  if ($('qrAcciones')) $('qrAcciones').hidden = false;
  if ($('btnGenerarQR')) $('btnGenerarQR').hidden = true;
  if ($('qrEnlaceTexto')) $('qrEnlaceTexto').textContent = url;
}
async function mostrarQRCuidador(nuevo, silencioso) {
  const btn = $('btnGenerarQR'); if (btn) btn.disabled = true;
  try {
    await sincronizarFichaCuidador(true);
    const r = await fetchAPI('/cuidador/enlace/', { method: nuevo ? 'POST' : 'GET' });
    const tk = r && r.data && r.data.token;
    if (!tk) throw new Error('No se recibió el código del QR.');
    dibujarQR(tk);
  } catch (e) { if (!silencioso) alert(e.message || 'No se pudo generar el QR.'); }
  finally { if (btn) btn.disabled = false; }
}
$('btnGenerarQR')?.addEventListener('click', () => mostrarQRCuidador(false));
$('btnNuevoQR')?.addEventListener('click', () => {
  if (!confirm('¿Seguro? El QR actual dejará de funcionar para tu cuidador.')) return;
  if (!confirm('Última confirmación: se creará un QR nuevo y tendrás que entregárselo de nuevo a quien lo use.')) return;
  mostrarQRCuidador(true);
});
$('btnDescargarQR')?.addEventListener('click', () => {
  const cont = $('qrcode-container');
  const canvas = cont && cont.querySelector('canvas');
  const img = cont && cont.querySelector('img');
  const src = canvas ? canvas.toDataURL('image/png') : (img ? img.src : null);
  if (!src) return;
  const w = window.open('', '_blank');
  if (w) { w.document.write(`<title>QR cuidador</title><body style="text-align:center;font-family:sans-serif"><h2>HealthTech TACO — QR del cuidador</h2><img src="${src}" style="width:320px"><p>Escanéalo con la cámara del celular.</p></body>`); w.document.close(); }
  const a = document.createElement('a'); a.href = src; a.download = 'qr_cuidador_healthtech.png'; document.body.append(a); a.click(); a.remove();
});
// La ficha (médico, último control, diagnósticos) se guarda también en el servidor.
// Al volver a entrar (o en otro aparato) se recupera de ahí, para que no se pierda.
async function restaurarFichaDelServidor() {
  if (!accessToken) return;
  try {
    const r = await fetchAPI('/cuidador/ficha/');
    const f = r.data || {};
    const lleno = v => typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) && v.length > 0;
    if (lleno(f.medico) && !localStorage.getItem('taco_medico')) localStorage.setItem('taco_medico', f.medico);
    if (lleno(f.ultimoControl) && !localStorage.getItem('taco_ultimo_control')) localStorage.setItem('taco_ultimo_control', f.ultimoControl);
    if (lleno(f.diagnosticos) && !leerDiagnosticosGuardados().length) localStorage.setItem('taco_diagnosticos', JSON.stringify(f.diagnosticos));
    pintarFicha();
  } catch (e) { /* sin internet: se muestra lo que haya en este aparato */ }
}
async function sincronizarFichaCuidador(forzar) {
  if (!accessToken) return;
  const proximos = [...controlesPorDia().keys()].filter(f => f >= fechaLocalISO(new Date())).sort();
  const ficha = {
    medico: limpiarMedico(localStorage.getItem('taco_medico')) || '',
    ultimoControl: localStorage.getItem('taco_ultimo_control') || '',
    proximoControl: proximos[0] || '',
    diagnosticos: leerDiagnosticosGuardados()
  };
  const vacia = !ficha.medico && !ficha.ultimoControl && !ficha.diagnosticos.length;
  const todoBorrado = fichaCarga.med && fichaCarga.inr && !listaMedicamentosActual.length && fichaCarga.totalINR === 0;
  if (vacia && !todoBorrado) return; 
  const firma = JSON.stringify(ficha);
  if (!forzar && firma === fichaEnviada) return;
  try { await fetchAPI('/cuidador/ficha/', { method: 'PUT', body: firma }); fichaEnviada = firma; } catch (e) { /* se reintenta en el próximo cambio */ }
}
function programarSyncFicha() { clearTimeout(temporizadorFicha); temporizadorFicha = setTimeout(() => sincronizarFichaCuidador(false), 2000); }


function aplicarModoIngreso(modo) {
  const ia = modo !== 'manual';
  $('herramientaReceta')?.classList.toggle('hidden', !ia);
  $('herramientaMedicamentos')?.classList.toggle('hidden', ia);
  $('btnModoIA')?.classList.toggle('activo', ia); $('btnModoIA')?.setAttribute('aria-pressed', String(ia));
  $('btnModoManual')?.classList.toggle('activo', !ia); $('btnModoManual')?.setAttribute('aria-pressed', String(!ia));
  try { localStorage.setItem('taco_modo', ia ? 'ia' : 'manual'); } catch (e) { /* opcional */ }
}
$('btnModoIA')?.addEventListener('click', () => aplicarModoIngreso('ia'));
$('btnModoManual')?.addEventListener('click', () => aplicarModoIngreso('manual'));
document.querySelector('a[href="#herramientaMedicamentos"]')?.addEventListener('click', e => {
  e.preventDefault(); aplicarModoIngreso('manual'); $('herramientaMedicamentos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
(function () { let m = 'ia'; try { m = localStorage.getItem('taco_modo') || 'ia'; } catch (e) { /* opcional */ } aplicarModoIngreso(m); })();


function elem(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }
function fechaHoraCorta(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }

async function iniciarStaff(rol) {
  staffRol = rol;
  const admin = rol === 'admin';
  if ($('staffNombre')) $('staffNombre').textContent = localStorage.getItem('taco_nombre') || 'Usuario';
  if ($('staffRolEtiqueta')) $('staffRolEtiqueta').textContent = admin ? 'Super usuario' : 'Enfermería';
  if ($('staffTitulo')) $('staffTitulo').textContent = admin ? 'Panel del super usuario' : 'Panel de enfermería';
  if ($('staffSubtitulo')) $('staffSubtitulo').textContent = admin ? 'Puedes ver y modificar todo, y asignar roles.' : 'Ves las dosis diarias y las recetas cargadas de cada paciente, y puedes cambiar la hora de toma. Eliminar lo hace el super usuario.';
  $('staffAdmin')?.classList.toggle('hidden', !admin);
  const vs = $('vistaStaff'); if (vs) { vs.classList.toggle('es-admin', admin); vs.classList.toggle('es-enfermero', !admin); }
  if ($('staffBanner')) $('staffBanner').textContent = admin ? 'PERFIL SUPER USUARIO · ADMINISTRADOR (puede modificar todo)' : 'PERFIL ENFERMERO/A · VE DOSIS Y RECETAS Y CAMBIA LA HORA DE TOMA (no elimina)';
  const link = $('linkAdminDjango'); if (link) link.href = `${String(API_BASE_URL).trim().replace(/\/+$/, '')}/admin/`;
  await cargarStaff();
  if (admin) await cargarRolesStaff();
}
async function cargarStaff() {
  const cont = $('staffLista'); if (!cont) return;
  cont.textContent = 'Cargando pacientes… (la primera vez puede tardar hasta 1 minuto)';
  try {
    const r = await fetchAPI('/staff/pacientes/');
    staffDatos = (r.data && r.data.pacientes) || [];
    pintarStaff();
  } catch (e) { cont.textContent = e.message || 'No se pudo cargar la lista de pacientes.'; }
}
function pintarStaff() {
  const cont = $('staffLista'); if (!cont) return;
  const q = ($('staffBuscar')?.value || '').trim().toLowerCase();
  const lista = staffDatos.filter(p => !q || `${p.nombre} ${p.email}`.toLowerCase().includes(q));
  cont.replaceChildren();
  if (!lista.length) { cont.append(elem('p', 'muted', staffDatos.length ? 'Ningún paciente coincide con la búsqueda.' : 'Aún no hay pacientes registrados.')); return; }
  const admin = staffRol === 'admin';
  lista.forEach(p => {
    const card = elem('article', 'staff-paciente');
    card.append(elem('h3', '', p.nombre), elem('p', 'sub', p.email || ''));
    if (p.ultimoINR) {
      const i = p.ultimoINR;
      card.append(elem('p', '', `Último INR: ${i.valor} (rango ${i.min} a ${i.max}) · ${fechaHoraCorta(i.fecha).split(',')[0]}`));
    } else card.append(elem('p', 'muted', 'Sin lecturas de INR.'));
    if (!p.medicamentos.length) card.append(elem('p', 'muted', 'Sin medicamentos registrados.'));
    const dupMed = new Set();
    p.medicamentos.forEach((m, i) => { for (let k = 0; k < i; k++) if (nombreParecido(p.medicamentos[k].nombre, m.nombre)) dupMed.add(m.id); });
    p.medicamentos.forEach(m => {
      const fila = elem('div', 'staff-med');
      const linea = elem('div', 'linea');
      const dosis = dosisDeHoy(m.horarioSemanal);
      const corresponde = dosis && dosis !== '0';
      const izq = elem('div'); const tit = elem('strong', '', `${m.nombre} ${m.unidad || ''}`.trim()); izq.append(tit); if (dupMed.has(m.id)) izq.append(elem('span', 'staff-dup', 'POSIBLE DUPLICADO')); izq.append( elem('div', 'muted', corresponde ? `Dosis de hoy: ${dosis}` : 'Hoy no le corresponde'));
      const der = elem('div'); der.append(elem('span', 'staff-hora', `${m.hora || '—'}`), document.createTextNode('  '));
      if (corresponde) der.append(elem('span', m.tomadaHoy ? 'staff-ok' : 'staff-pend', m.tomadaHoy ? '✓ Tomado hoy' : 'Pendiente hoy'));
      linea.append(izq, der); fila.append(linea);
      if (m.tomas && m.tomas.length) {
        const ul = elem('ul', 'staff-tomas');
        m.tomas.forEach(t => ul.append(elem('li', '', `${fechaHoraCorta(t.fecha)} — ${t.estado === 'tomada' ? 'tomada' : 'omitida'}${t.dosis ? ` (dosis ${t.dosis})` : ''}`)));
        fila.append(ul);
      }
      const ac = elem('div', 'staff-acciones');
      const bh = elem('button', '', 'Cambiar hora'); bh.type = 'button'; bh.dataset.staffHora = m.id; bh.dataset.actual = m.hora || ''; ac.append(bh);
      if (admin) { const be = elem('button', 'peligro', 'Eliminar medicamento'); be.type = 'button'; be.dataset.staffEliminar = m.id; be.dataset.nombre = m.nombre; ac.append(be); }
      fila.append(ac);
      card.append(fila);
    });
    const lects = p.lecturas || [];
    if (lects.length) {
      const bloque = elem('div', 'staff-lecturas');
      const rangos = new Set(lects.map(l => `${l.min} a ${l.max}`));
      const rangoUnico = rangos.size === 1 ? [...rangos][0] : '';
      bloque.append(elem('h4', '', rangoUnico ? `Lecturas de INR · rango ${rangoUnico}` : 'Lecturas de INR (recetas anteriores)'));
      const vistos = new Set();
      lects.forEach(l => {
        const clave = `${String(l.fecha).slice(0, 10)}|${l.valor}`; const dup = vistos.has(clave); vistos.add(clave);
        const f = elem('div', dup ? 'staff-lectura es-dup' : 'staff-lectura');
        const info = elem('span', '', `${fechaHoraCorta(l.fecha).split(',')[0]} · INR ${l.valor}${rangoUnico ? '' : ` (rango ${l.min} a ${l.max})`}`);
        if (dup) info.append(elem('span', 'staff-dup', 'REPETIDA'));
        f.append(info);
        if (admin) { const b = elem('button', 'peligro', 'Eliminar'); b.type = 'button'; b.dataset.staffEliminarInr = l.id; b.dataset.nombre = `INR ${l.valor} del ${fechaHoraCorta(l.fecha).split(',')[0]}`; f.append(b); }
        bloque.append(f);
      });
      card.append(bloque);
    }
    const brec = elem('div', 'staff-recetas');
    const btnRec = elem('button', '', 'Ver recetas cargadas'); btnRec.type = 'button'; btnRec.dataset.staffRecetas = p.id;
    brec.append(btnRec, elem('div', 'staff-recetas-lista'));
    card.append(brec);
    cont.append(card);
  });
}
$('staffBuscar')?.addEventListener('input', pintarStaff);
$('btnStaffActualizar')?.addEventListener('click', async () => { await cargarStaff(); if (staffRol === 'admin') await cargarRolesStaff(); });
$('staffLista')?.addEventListener('click', async e => {
  const bh = e.target.closest('[data-staff-hora]'), be = staffRol === 'admin' ? e.target.closest('[data-staff-eliminar]') : null, bi = staffRol === 'admin' ? e.target.closest('[data-staff-eliminar-inr]') : null, br = e.target.closest('[data-staff-recetas]'), bd = staffRol === 'admin' ? e.target.closest('[data-staff-receta-borrar]') : null, bv = e.target.closest('[data-staff-receta-ver]');
  try {
    if (br) {
      const lista = br.parentElement.querySelector('.staff-recetas-lista'); lista.textContent = 'Cargando recetas…';
      await pintarRecetasStaff(br.dataset.staffRecetas, lista);
    } else if (bv) {
      const res = await fetch(`${API}/recetas/${bv.dataset.staffRecetaVer}/imagen/`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw new Error('No se pudo abrir la receta.');
      const url = URL.createObjectURL(await res.blob());
      const o = document.createElement('div'); o.style.cssText = 'position:fixed;inset:0;z-index:3000;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;padding:12px';
      o.innerHTML = `<img src="${url}" alt="Receta" style="max-width:100%;max-height:100%;object-fit:contain"><button type="button" style="position:absolute;top:14px;right:14px;padding:12px 18px;border-radius:10px;border:0;font-size:18px">Cerrar</button>`;
      o.addEventListener('click', () => { o.remove(); URL.revokeObjectURL(url); }); document.body.append(o);
    } else if (bd) {
      if (!confirm('¿Eliminar esta receta? No se puede deshacer.')) return;
      await fetchAPI(`/recetas/${bd.dataset.staffRecetaBorrar}/`, { method: 'DELETE' });
      await pintarRecetasStaff(bd.dataset.paciente, bd.closest('.staff-recetas-lista'));
    } else if (bi) {
      if (!confirm(`¿Eliminar la lectura ${bi.dataset.nombre}? No se puede deshacer.`)) return;
      await fetchAPI(`/registros-inr/${bi.dataset.staffEliminarInr}/`, { method: 'DELETE' });
      await cargarStaff();
    } else if (bh) {
      const nueva = prompt('Nueva hora de toma (formato HH:MM, por ejemplo 17:00):', bh.dataset.actual);
      if (!nueva) return;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(nueva.trim())) { alert('Formato inválido. Usa HH:MM, por ejemplo 17:00.'); return; }
      await fetchAPI(`/medicamentos/${bh.dataset.staffHora}/`, { method: 'PATCH', body: JSON.stringify({ horaProgramada: nueva.trim() }) });
      await cargarStaff();
    } else if (be) {
      if (!confirm(`¿Eliminar "${be.dataset.nombre}" de este paciente? No se puede deshacer.`)) return;
      await fetchAPI(`/medicamentos/${be.dataset.staffEliminar}/`, { method: 'DELETE' });
      await cargarStaff();
    }
  } catch (err) { alert(err.message || 'No se pudo completar la acción.'); }
});
async function pintarRecetasStaff(idPaciente, lista) {
  const r = await fetchAPI(`/recetas/?usuario=${encodeURIComponent(idPaciente)}`);
  const recetas = Array.isArray(r.data) ? r.data : [];
  lista.replaceChildren();
  if (!recetas.length) { lista.append(elem('p', 'muted', 'Este paciente aún no tiene recetas cargadas.')); return; }
  recetas.forEach(rc => {
    const d = rc.datos || {};
    const fila = elem('div', 'staff-receta-fila');
    const fecha = new Date(rc.creada).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });
    const info = elem('span', '', `${fecha}${d.inr != null ? ` · INR ${d.inr}` : ''}${(d.medicamentos || []).length ? ` · ${d.medicamentos.join(', ')}` : ''}`);
    const ver = elem('button', '', 'Ver'); ver.type = 'button'; ver.dataset.staffRecetaVer = rc.id;
    fila.append(info, ver);
    if (staffRol === 'admin') { const del = elem('button', 'peligro', 'Eliminar'); del.type = 'button'; del.dataset.staffRecetaBorrar = rc.id; del.dataset.paciente = idPaciente; fila.append(del); }
    lista.append(fila);
  });
}
async function cargarRolesStaff() {
  const cont = $('staffRoles'); if (!cont) return;
  try {
    const r = await fetchAPI('/staff/usuarios/');
    cont.replaceChildren();
    (r.data || []).forEach(u => {
      const fila = elem('div', 'staff-rol-fila');
      const info = elem('div'); info.append(elem('strong', '', u.nombre), elem('div', 'muted', u.email || ''));
      fila.append(info);
      if (u.rol === 'admin') { fila.append(elem('span', 'muted', 'Super usuario')); }
      else {
        const sel = document.createElement('select'); sel.setAttribute('aria-label', `Rol de ${u.nombre}`);
        [['paciente', 'Paciente'], ['medico', 'Enfermero/a']].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; if (u.rol === v) o.selected = true; sel.append(o); });
        const b = elem('button', '', 'Guardar'); b.type = 'button';
        b.addEventListener('click', async () => {
          try { await fetchAPI(`/staff/usuarios/${u.id}/rol/`, { method: 'POST', body: JSON.stringify({ rol: sel.value }) }); b.textContent = '✓ Guardado'; await cargarStaff(); }
          catch (err) { alert(err.message || 'No se pudo cambiar el rol.'); }
        });
        const caja = elem('div'); caja.append(sel, document.createTextNode(' '), b); fila.append(caja);
      }
      cont.append(fila);
    });
  } catch (e) { cont.textContent = e.message || 'No se pudo cargar la lista de usuarios.'; }
}

function pedirPermisoNotificaciones() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
function iniciarRevisionDeAlertas() {
  if (intervaloAlertas) clearInterval(intervaloAlertas);
  revisarHoraDePastillas(); intervaloAlertas = setInterval(revisarHoraDePastillas, 30000);
}
function revisarHoraDePastillas() {
  const overlay = $('alertaPastilla'); if (!overlay || !overlay.classList.contains('hidden')) return;
  const ahora = new Date();
  const hora = `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
  const med = listaMedicamentosActual.find(item => {
    if (confirmadaRealHoy(item)) return false;
    const dosisHoy = dosisDeHoy(item.horarioSemanal);
    if (!dosisHoy || dosisHoy === '0') return false;
    return String(item.horaProgramada || '').slice(0, 5) === hora;
  });
  if (med) mostrarAlertaPastilla(med);
}
let repeticionesAlarma = 0;
let temporizadorAlarma = null;
function vibrarFuerte() {
  if ('vibrate' in navigator) navigator.vibrate([600, 300, 600, 300, 600, 300, 600]);
}

let audioCtxAlarma = null;
function obtenerAudioCtxAlarma() {
  if (!audioCtxAlarma) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtxAlarma = new Ctx();
  }
  return audioCtxAlarma;
}
['click', 'touchstart'].forEach(evento => {
  document.addEventListener(evento, () => {
    const ctx = obtenerAudioCtxAlarma();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }, { once: true });
});

function sonarAlarmaFuerte() {
  try {
    const ctx = obtenerAudioCtxAlarma();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const ahora = ctx.currentTime;
    const pitidos = 4;
    for (let i = 0; i < pitidos; i++) {
      const inicio = ahora + i * 0.5;
      const osc = ctx.createOscillator();
      const ganancia = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      ganancia.gain.setValueAtTime(0.0001, inicio);
      ganancia.gain.exponentialRampToValueAtTime(1, inicio + 0.03);
      ganancia.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.4);
      osc.connect(ganancia);
      ganancia.connect(ctx.destination);
      osc.start(inicio);
      osc.stop(inicio + 0.42);
    }
  } catch (error) { console.error('Error con el sonido de alarma:', error); }
}

function hablarAlarma(nombreMedicamento) {
  const texto = `Es hora de tomar tu medicina. ${nombreMedicamento || ''}. Es hora de tomar tu medicina.`;
  const pluginNativo = window.Capacitor?.Plugins?.TextToSpeech;
  if (pluginNativo?.speak) {
    pluginNativo.speak({ text: texto, lang: 'es-CL', rate: 0.9, pitch: 1, volume: 1, category: 'ambient' }).catch(error => {
      console.error('Error con la voz nativa de alarma:', error);
    });
    return;
  }
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const frase = new SpeechSynthesisUtterance(texto);
    frase.lang = 'es-CL';
    frase.rate = 0.95;
    frase.volume = 1;
    window.speechSynthesis.speak(frase);
  } catch (error) { console.error('Error con la voz de alarma:', error); }
}
function dispararAlarmaCompleta(med) {
  vibrarFuerte();
  sonarAlarmaFuerte();
  hablarAlarma(med.nombre);
}
function mostrarAlertaPastilla(med) {
  medicamentoEnAlerta = med;
  repeticionesAlarma = 0;
  if ($('alertaNombreMed')) $('alertaNombreMed').textContent = `Es hora de: ${med.nombre || 'tu medicamento'}`;
  if ($('alertaDosisMed')) $('alertaDosisMed').textContent = `Dosis de hoy: ${med.dosisHoy ?? dosisDeHoy(med.horarioSemanal) ?? '—'}`;
  if ($('mensajeAlerta')) $('mensajeAlerta').textContent = '';
  $('alertaPastilla')?.classList.remove('hidden');
  if ('Notification' in window && Notification.permission === 'granted') new Notification('HealthTech TACO', { body: `Es hora de tomar ${med.nombre || 'tu medicamento'}` });
  dispararAlarmaCompleta(med);
  if (temporizadorAlarma) clearInterval(temporizadorAlarma);
  temporizadorAlarma = setInterval(() => {
    if ($('alertaPastilla')?.classList.contains('hidden')) { clearInterval(temporizadorAlarma); temporizadorAlarma = null; return; }
    repeticionesAlarma++;
    if (repeticionesAlarma >= 3) { clearInterval(temporizadorAlarma); temporizadorAlarma = null; compartirUbicacion(true); return; }
    dispararAlarmaCompleta(med);
  }, 20000);
}
function detenerAlarma() {
  if (temporizadorAlarma) { clearInterval(temporizadorAlarma); temporizadorAlarma = null; }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  if ('vibrate' in navigator) navigator.vibrate(0);
}
$('inputFotoConfirmacion')?.addEventListener('change', async e => {
  const archivo = e.target.files?.[0];
  if (!archivo || !medicamentoEnAlerta) return;
  if ($('mensajeAlerta')) $('mensajeAlerta').textContent = 'Guardando confirmación...';
  try {
    await fetchAPI(`/medicamentos/${medicamentoEnAlerta.id}/confirmar/`, { method: 'POST' });
    if ($('mensajeAlerta')) $('mensajeAlerta').textContent = 'Toma confirmada.';
    detenerAlarma();
    await cargarMedicamentos();
    setTimeout(() => { $('alertaPastilla')?.classList.add('hidden'); medicamentoEnAlerta = null; e.target.value = ''; }, 1500);
  } catch (error) {
    console.error('Error confirmando toma:', error);
    if ($('mensajeAlerta')) $('mensajeAlerta').textContent = error.message || 'No se pudo conectar con el servidor.';
  }
});
function reproducirIntro(alTerminar) {
  const splash = document.getElementById('splash-screen');
  const video = document.getElementById('intro-video');
  if (!splash || !video) { if (alTerminar) alTerminar(); return; }

  let terminado = false;
  let respaldo = null;
  const terminar = function () {
    if (terminado) return;         
    terminado = true;
    clearTimeout(respaldo);
    video.removeEventListener('ended', terminar);
    video.pause();
      document.body.classList.remove('intro-activa');
    splash.classList.add('hidden');
    if (alTerminar) alTerminar();   
  };

  video.addEventListener('ended', terminar);
    document.body.classList.add('intro-activa');
  splash.classList.remove('hidden');
  video.currentTime = 0;
  video.muted = true;
  video.play().catch(function (e) {
    console.warn('No se pudo reproducir la intro:', e);
    terminar();                     
  });


  const duracion = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 8;
  respaldo = setTimeout(terminar, (duracion + 3) * 1000);
}

(function () {
  const tarjeta = $('flipCard');
  const caraLogin = $('caraLogin');
  const caraRegistro = $('caraRegistro');
  let temporizador = null;

  function mostrarCara(registro) {
    if (!tarjeta || !caraLogin || !caraRegistro) return;
    tarjeta.classList.add('is-animating');             
    tarjeta.classList.toggle('is-flipped', registro);
    caraLogin.setAttribute('aria-hidden', String(registro));
    caraRegistro.setAttribute('aria-hidden', String(!registro));
    caraLogin.inert = registro;                        
    caraRegistro.inert = !registro;
    ['mensajeAuth', 'mensajeRegistro'].forEach(id => { if ($(id)) $(id).textContent = ''; });
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      tarjeta.classList.remove('is-animating');
      const primero = $(registro ? 'regNombre' : 'loginEmail');
      if (primero) primero.focus({ preventScroll: true });
    }, 850);
  }

  $('tabRegistro')?.addEventListener('click', () => mostrarCara(true));
  $('tabLogin')?.addEventListener('click', () => mostrarCara(false));

  // Ojo: mostrar / ocultar contraseña
  document.querySelectorAll('.toggle-eye').forEach(boton => {
    boton.addEventListener('click', () => {
      const campo = $(boton.dataset.target);
      if (!campo) return;
      const mostrar = campo.type === 'password';
      campo.type = mostrar ? 'text' : 'password';
      boton.setAttribute('aria-label', mostrar ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
  });


  $('linkOlvideContrasena')?.addEventListener('click', e => {
    e.preventDefault();
    if ($('mensajeAuth')) $('mensajeAuth').textContent = 'La recuperación de contraseña aún no está disponible. Contacta al administrador.';
  });
  document.querySelectorAll('.btn-social').forEach(boton => {
    boton.addEventListener('click', () => {
      const id = boton.closest('#caraRegistro') ? 'mensajeRegistro' : 'mensajeAuth';
      if ($(id)) $(id).textContent = 'El acceso con Google o Apple estará disponible próximamente.';
    });
  });
})();
