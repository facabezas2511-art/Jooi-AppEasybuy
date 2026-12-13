/**
 * PLATAFORMA DE SELECCIÓN DE PERSONAL — Backend (Google Apps Script)
 * Fase 1: registro de candidatos, postulaciones, control de reincidencia,
 * archivo de rechazos, alertas y formulario público para candidatos.
 *
 * Instalación: ver rrhh/README.md
 */

// ───────────────────────────── Configuración ─────────────────────────────

const ZONA = 'America/Bogota';
const SESION_HORAS = 6;
const MAX_ARCHIVO_MB = 5;
const VERSION_AUTORIZACION = 'v1-2026';

const ROLES = { JEFE: 'JEFE_RRHH', ASISTENTE: 'ASISTENTE_RRHH' };
const TODOS = [ROLES.JEFE, ROLES.ASISTENTE];

// Etapas fijas (la lógica depende de ellas). Las intermedias se editan en Configuración.
const ETAPAS_INICIO = ['Postulado', 'Entrevista', 'Pruebas'];
const ETAPAS_FIN = ['Aprobado', 'Rechazado', 'Desistió', 'Histórico'];  // 'Histórico' = proceso antiguo cerrado sin resultado registrado

// Solo motivos objetivos y verificables (Ley 1581/2012 y no discriminación).
const CATEGORIAS_RECHAZO_BASE = [
  'No cumple el perfil del cargo',
  'Resultado de pruebas psicotécnicas',
  'Resultado de pruebas técnicas o de conocimiento',
  'Referencias laborales negativas',
  'Antecedentes judiciales, disciplinarios o fiscales',
  'Documentación falsa o inconsistente',
  'Conducta inapropiada durante el proceso',
  'No asistió / desistió del proceso',
  'Otro motivo objetivo'
];

const NIVELES_ALERTA = ['No volver a contactar', 'Precaución'];

// Orden de niveles de estudio, usado por la precalificación automática.
const NIVELES_ESTUDIO_BASE = ['Primaria', 'Bachiller', 'Técnico', 'Tecnólogo', 'Profesional', 'Especialización', 'Maestría o superior'];

// Valores por defecto de la Configuración (el Jefe de RR.HH. los cambia desde la app; se guardan en la hoja "Configuracion").
const CONFIG_DEFECTO = {
  nombreEmpresa: 'GELANOVA SAS',
  enviarCorreoConfirmacion: false,
  etapasIntermedias: ['Referencias', 'Antecedentes'],
  categoriasRechazo: CATEGORIAS_RECHAZO_BASE,
  nivelesEstudio: NIVELES_ESTUDIO_BASE,
  fuentes: ['Hoja de vida física', 'Correo electrónico', 'Computrabajo', 'elempleo.com', 'LinkedIn', 'Servicio Público de Empleo', 'Referido', 'Otro'],
  modalidadesEntrevista: ['Presencial', 'Videollamada', 'Telefónica'],
  areasCompetenciaExtra: [],
  mensajeWhatsApp: 'Hola {nombre}, te recordamos tu entrevista para el cargo {cargo} el {fecha}. Lugar: {lugar}. Por favor confirma tu asistencia. ¡Gracias!',
  tiposLiquidacion: ['Liquidación definitiva de contrato', 'Prima de servicios', 'Cesantías', 'Intereses sobre cesantías', 'Vacaciones', 'Bonificación', 'Otro'],
  mediosPago: ['Transferencia bancaria', 'Consignación a fondo de cesantías', 'Cheque', 'Efectivo'],
  modulos: { linkPublico: true, precalificacion: true, entrevistas: true, pruebas: true, alertas: true, liquidaciones: true, desempeno: false, nomina: false }
};

let _config = null;
/** Configuración vigente: valores por defecto + lo guardado en la hoja "Configuracion". */
function config() {
  if (_config) return _config;
  const c = JSON.parse(JSON.stringify(CONFIG_DEFECTO));
  try {
    leerTodo('Configuracion').forEach(function (r) {
      if (!(r.Clave in c)) return;
      try { const v = JSON.parse(r.Valor); c[r.Clave] = (r.Clave === 'modulos') ? Object.assign(c.modulos, v) : v; } catch (e) { /* valor dañado: usa el defecto */ }
    });
  } catch (e) { /* hoja aún no creada */ }
  _config = c;
  return c;
}
function etapas() { return ETAPAS_INICIO.concat(config().etapasIntermedias || [], ETAPAS_FIN); }
function moduloActivo(m) { return config().modulos[m] !== false; }
function exigirModulo(m, nombre) { if (!moduloActivo(m)) throw new Error('El módulo "' + nombre + '" está desactivado. Actívalo en Configuración.'); }

// Calendario de entrevistas: setup() crea "Entrevistas RRHH". Para usar otro, escribe aquí su ID.
const CALENDARIO_ID = '';
const CONCEPTOS = ['Recomendado', 'Recomendado con reservas', 'No recomendado'];

// Palabras que indican un motivo discriminatorio: se bloquea el registro.
const TERMINOS_PROHIBIDOS = [
  'embaraz', 'gestante', 'religi', 'iglesia', 'orientación sexual', 'orientacion sexual', 'homosexual', 'gay', 'lesbiana',
  'transg', 'raza', 'color de piel', 'negro', 'indígena', 'indigena', 'partido político', 'partido politico',
  'sindicat', 'discapacidad', 'vih', 'sida', 'estado civil', 'tiene hijos', 'madre soltera', 'edad avanzada', 'muy viejo', 'muy vieja'
];

const HOJAS = {
  Candidatos: ['Cedula', 'TipoDocumento', 'Nombres', 'Apellidos', 'Telefono', 'Correo', 'Ciudad', 'Direccion',
    'FechaNacimiento', 'NivelEstudios', 'Profesion', 'PrimeraPostulacion', 'UltimaPostulacion', 'TotalPostulaciones',
    'EstadoActual', 'AlertaActiva', 'AutorizacionDatos', 'VersionAutorizacion', 'CarpetaDrive', 'Actualizado', 'LoteImportacion'],
  Postulaciones: ['IdPostulacion', 'Cedula', 'Fecha', 'Vacante', 'Fuente', 'AspiracionSalarial', 'AniosExperiencia',
    'UltimaEmpresa', 'Disponibilidad', 'Etapa', 'CategoriaRechazo', 'MotivoRechazo', 'SoporteRechazoURL',
    'HojaVidaURL', 'Precalificacion', 'MarcaRevision', 'RegistradoPor', 'Notas', 'Actualizado', 'ActualizadoPor', 'LoteImportacion'],
  Pruebas: ['IdPrueba', 'IdPostulacion', 'Cedula', 'Prueba', 'Fecha', 'Puntajes', 'Interpretacion', 'Conclusion',
    'Evaluador', 'RevisadoPor', 'Actualizado'],
  Competencias: ['IdPostulacion', 'Cedula', 'Fecha', 'Detalle', 'Promedio', 'Concepto', 'Observaciones', 'Evaluador', 'RevisadoPor'],
  Entrevistas: ['IdEntrevista', 'IdPostulacion', 'Cedula', 'Inicio', 'Fin', 'Modalidad', 'Lugar', 'Entrevistadores', 'EventoId',
    'EventoURL', 'Estado', 'Observaciones', 'CreadoPor', 'Actualizado'],
  Alertas: ['IdAlerta', 'Cedula', 'Nivel', 'Categoria', 'Motivo', 'SoporteURL', 'Fecha', 'RegistradoPor', 'Activa',
    'FechaLevantamiento', 'LevantadoPor', 'MotivoLevantamiento', 'LoteImportacion'],
  Vacantes: ['IdVacante', 'Cargo', 'Area', 'Ciudad', 'Requisitos', 'ExperienciaMinima', 'EstudiosMinimos', 'Salario', 'Estado', 'FechaApertura', 'FechaCierre', 'CreadoPor'],
  Usuarios: ['Usuario', 'Nombre', 'Correo', 'Rol', 'Salt', 'Hash', 'Activo', 'DebeCambiarClave', 'UltimoIngreso'],
  Bitacora: ['Fecha', 'Usuario', 'Accion', 'Cedula', 'Detalle'],
  Configuracion: ['Clave', 'Valor', 'Actualizado', 'ActualizadoPor'],
  Liquidaciones: ['IdLiquidacion', 'Cedula', 'Nombre', 'Cargo', 'Tipo', 'Periodo', 'FechaIngreso', 'FechaRetiro', 'MotivoRetiro',
    'SalarioBase', 'Valor', 'FechaLimitePago', 'Estado', 'FechaPago', 'ValorPagado', 'MedioPago', 'SoporteURL', 'Observaciones',
    'RegistradoPor', 'Actualizado', 'ActualizadoPor']
};

// Columnas que deben guardarse como texto (evita que Sheets borre ceros o convierta números).
const COLUMNAS_TEXTO = ['Cedula', 'Telefono', 'IdPostulacion', 'IdPrueba', 'IdAlerta', 'IdEntrevista', 'EventoId', 'IdLiquidacion', 'IdVacante', 'Usuario', 'Salt', 'Hash'];

// ───────────────────────────── Instalación ─────────────────────────────

/** Ejecutar UNA vez desde el editor: crea hojas, carpeta de Drive y usuarios iniciales. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Este script debe crearse desde el Google Sheet (Extensiones → Apps Script).');
  ss.setSpreadsheetTimeZone(ZONA);

  Object.keys(HOJAS).forEach(function (nombre) {
    let sh = ss.getSheetByName(nombre);
    if (!sh) sh = ss.insertSheet(nombre);
    const enc = HOJAS[nombre];
    sh.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold').setBackground('#1f3a5f').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    enc.forEach(function (col, i) {
      if (COLUMNAS_TEXTO.indexOf(col) >= 0) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  });
  const hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0) ss.deleteSheet(hoja1);

  // Carpeta privada en Drive para hojas de vida y soportes.
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('CARPETA_RAIZ')) {
    const carpeta = DriveApp.createFolder('RRHH - Selección de Personal (privado)');
    props.setProperty('CARPETA_RAIZ', carpeta.getId());
  }

  // Calendario compartido para entrevistas.
  if (!CALENDARIO_ID && !props.getProperty('CALENDARIO_ID')) {
    const cal = CalendarApp.createCalendar('Entrevistas RRHH', { color: CalendarApp.Color.BLUE, timeZone: ZONA });
    props.setProperty('CALENDARIO_ID', cal.getId());
  }

  // Usuarios iniciales con clave temporal.
  const mensajes = [];
  if (leerTodo('Usuarios').length === 0) {
    [['jefe.rrhh', 'Jefe de Recursos Humanos', ROLES.JEFE], ['asistente.rrhh', 'Asistente de Recursos Humanos', ROLES.ASISTENTE]]
      .forEach(function (u) {
        const clave = claveTemporal();
        const salt = Utilities.getUuid();
        agregar('Usuarios', { Usuario: u[0], Nombre: u[1], Rol: u[2], Salt: salt, Hash: hashClave(clave, salt), Activo: 'SI', DebeCambiarClave: 'SI' });
        mensajes.push(u[0] + '  →  clave temporal: ' + clave);
      });
  }

  // Vacante de ejemplo para que el formulario público tenga opciones.
  if (leerTodo('Vacantes').length === 0) {
    agregar('Vacantes', { IdVacante: nuevoId('VAC'), Cargo: 'Auxiliar Administrativo (ejemplo)', Area: 'Administración', Ciudad: 'Bogotá',
      Requisitos: 'Técnico o tecnólogo, 1 año de experiencia', ExperienciaMinima: 1, EstudiosMinimos: 'Técnico', Salario: '', Estado: 'Abierta', FechaApertura: new Date(), CreadoPor: 'setup' });
  }

  const texto = mensajes.length ? 'USUARIOS CREADOS (anótalas, se pedirá cambiarlas al ingresar):\n\n' + mensajes.join('\n') : 'La estructura ya existía; no se crearon usuarios nuevos.';
  Logger.log(texto);
  try { SpreadsheetApp.getUi().alert('Instalación completa', texto, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { /* ejecutado sin interfaz */ }
  return texto;
}

/** Menú en el Google Sheet. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('RRHH')
    .addItem('Instalar / reparar estructura', 'setup')
    .addItem('Restablecer clave de un usuario', 'menuRestablecerClave')
    .addToUi();
}

function menuRestablecerClave() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Restablecer clave', 'Usuario (ej: asistente.rrhh):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const usuario = r.getResponseText().trim();
  const u = leerTodo('Usuarios').filter(function (x) { return x.Usuario === usuario; })[0];
  if (!u) { ui.alert('No existe el usuario ' + usuario); return; }
  const clave = claveTemporal();
  const salt = Utilities.getUuid();
  actualizar('Usuarios', u._fila, { Salt: salt, Hash: hashClave(clave, salt), DebeCambiarClave: 'SI', Activo: 'SI' });
  ui.alert('Nueva clave temporal para ' + usuario + ':\n\n' + clave);
}

// ───────────────────────────── Web app ─────────────────────────────

function doGet(e) {
  const pagina = (e && e.parameter && e.parameter.p) === 'postular' ? 'Postular' : 'App';
  const t = HtmlService.createTemplateFromFile(pagina);
  t.urlBase = ScriptApp.getService().getUrl();
  return t.evaluate()
    .setTitle(pagina === 'Postular' ? 'Trabaja con ' + config().nombreEmpresa : config().nombreEmpresa + ' · RRHH')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}

// ───────────────────────────── Formulario público ─────────────────────────────

function datosFormularioPublico() {
  return {
    vacantes: leerTodo('Vacantes').filter(function (v) { return v.Estado === 'Abierta'; })
      .map(function (v) { return { id: v.IdVacante, cargo: v.Cargo, ciudad: v.Ciudad, requisitos: v.Requisitos }; }),
    nivelesEstudio: config().nivelesEstudio,
    activo: moduloActivo('linkPublico'),
    empresa: config().nombreEmpresa,
    maxMb: MAX_ARCHIVO_MB
  };
}

/** Recibe la postulación del candidato desde el link público. */
function enviarPostulacionPublica(datos) {
  if (datos.sitio) return { ok: true }; // campo trampa anti-robots
  exigirModulo('linkPublico', 'Link público para candidatos');
  if (!datos.autoriza) throw new Error('Debes aceptar la autorización de tratamiento de datos personales.');
  return registrarPostulacionInterna(datos, 'Formulario público');
}

// ───────────────────────────── Sesión y usuarios ─────────────────────────────

function iniciarSesion(usuario, clave) {
  usuario = String(usuario || '').trim().toLowerCase();
  const cache = CacheService.getScriptCache();
  const intentosKey = 'intentos_' + usuario;
  const intentos = Number(cache.get(intentosKey) || 0);
  if (intentos >= 5) throw new Error('Demasiados intentos. Espera 15 minutos.');

  const u = leerTodo('Usuarios').filter(function (x) { return String(x.Usuario).toLowerCase() === usuario; })[0];
  if (!u || u.Activo !== 'SI' || hashClave(clave, u.Salt) !== u.Hash) {
    cache.put(intentosKey, String(intentos + 1), 900);
    throw new Error('Usuario o clave incorrectos.');
  }
  cache.remove(intentosKey);
  const token = Utilities.getUuid() + Utilities.getUuid();
  const sesion = { usuario: u.Usuario, nombre: u.Nombre, rol: u.Rol };
  cache.put('ses_' + token, JSON.stringify(sesion), SESION_HORAS * 3600);
  actualizar('Usuarios', u._fila, { UltimoIngreso: new Date() });
  bitacora(u.Usuario, 'Inicio de sesión', '', '');
  return { token: token, sesion: sesion, debeCambiarClave: u.DebeCambiarClave === 'SI', config: configCliente() };
}

function cerrarSesion(token) {
  CacheService.getScriptCache().remove('ses_' + token);
  return true;
}

function cambiarClave(token, actual, nueva) {
  return conSesion(token, TODOS, function (s) {
    if (!nueva || nueva.length < 8) throw new Error('La nueva clave debe tener al menos 8 caracteres.');
    const u = leerTodo('Usuarios').filter(function (x) { return x.Usuario === s.usuario; })[0];
    if (hashClave(actual, u.Salt) !== u.Hash) throw new Error('La clave actual no es correcta.');
    const salt = Utilities.getUuid();
    actualizar('Usuarios', u._fila, { Salt: salt, Hash: hashClave(nueva, salt), DebeCambiarClave: 'NO' });
    bitacora(s.usuario, 'Cambio de clave', '', '');
    return true;
  });
}

function configCliente() {
  const c = config();
  return { conceptos: CONCEPTOS, etapas: etapas(), categoriasRechazo: c.categoriasRechazo, nivelesAlerta: NIVELES_ALERTA, roles: ROLES, nivelesEstudio: c.nivelesEstudio,
    fuentes: c.fuentes, modalidades: c.modalidadesEntrevista, areasExtra: c.areasCompetenciaExtra, mensajeWhatsApp: c.mensajeWhatsApp,
    modulos: c.modulos, empresa: c.nombreEmpresa, ajustes: c, terminosProhibidos: TERMINOS_PROHIBIDOS, tiposLiquidacion: c.tiposLiquidacion, mediosPago: c.mediosPago, etapasFijas: ETAPAS_INICIO.concat(ETAPAS_FIN),
    urlPublica: ScriptApp.getService().getUrl() + '?p=postular', maxMb: MAX_ARCHIVO_MB };
}

// ───────────────────────────── Consultas internas ─────────────────────────────

function resumenInicio(token) {
  return conSesion(token, TODOS, function () {
    const posts = leerTodo('Postulaciones');
    const cands = leerTodo('Candidatos');
    const alertas = leerTodo('Alertas').filter(function (a) { return a.Activa === 'SI'; });
    const mes = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM');
    const delMes = posts.filter(function (p) { return String(p.Fecha).indexOf(mes) === 0; });
    const enProceso = posts.filter(function (p) { return ETAPAS_FIN.indexOf(p.Etapa) < 0; });
    const recurrentes = cands.filter(function (c) { return Number(c.TotalPostulaciones) > 1; });
    const porRevisar = posts.filter(function (p) { return p.MarcaRevision; });
    const nuevosCumplen = posts.filter(function (p) { return p.Etapa === 'Postulado' && p.Precalificacion === 'Cumple' && !p.MarcaRevision; });
    const motivos = {};
    posts.filter(function (p) { return p.Etapa === 'Rechazado' && p.CategoriaRechazo; })
      .forEach(function (p) { motivos[p.CategoriaRechazo] = (motivos[p.CategoriaRechazo] || 0) + 1; });

    const mapaCand = indexar(cands, 'Cedula');
    const hoyTxt = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
    const proximas = leerTodo('Entrevistas').filter(function (x) { return x.Estado === 'Programada' && String(x.Inicio).slice(0, 10) >= hoyTxt; })
      .sort(function (a, b) { return String(a.Inicio) < String(b.Inicio) ? -1 : 1; }).slice(0, 15)
      .map(function (x) { const c = mapaCand[x.Cedula]; return { cedula: x.Cedula, nombre: c ? c.Nombres + ' ' + c.Apellidos : '', inicio: x.Inicio,
        modalidad: x.Modalidad, lugar: x.Lugar, telefono: c ? c.Telefono : '', url: x.EventoURL }; });
    const recientes = posts.slice(-12).reverse().map(function (p) { return resumirPostulacion(p, mapaCand[p.Cedula]); });
    return {
      kpis: {
        postulacionesMes: delMes.length,
        enProceso: enProceso.length,
        aprobadosMes: delMes.filter(function (p) { return p.Etapa === 'Aprobado'; }).length,
        rechazadosMes: delMes.filter(function (p) { return p.Etapa === 'Rechazado'; }).length,
        candidatos: cands.length,
        recurrentes: recurrentes.length,
        alertasActivas: alertas.length,
        porRevisar: porRevisar.length,
        nuevosCumplen: nuevosCumplen.length
      },
      motivosRechazo: motivos,
      liquidaciones: moduloActivo('liquidaciones') ? (function () {
        const l = leerTodo('Liquidaciones').map(enriquecerLiquidacion).filter(function (x) { return x.estadoCalc !== 'Pagada'; });
        return { pendientes: l.length, vencidas: l.filter(function (x) { return x.estadoCalc === 'Vencida'; }).length, saldo: l.reduce(function (t, x) { return t + x.saldo; }, 0) };
      })() : null,
      proximasEntrevistas: proximas,
      recientes: recientes,
      nuevosCumplen: nuevosCumplen.slice(-30).reverse().map(function (p) { return resumirPostulacion(p, mapaCand[p.Cedula]); }),
      porRevisar: porRevisar.slice(-20).reverse().map(function (p) { return resumirPostulacion(p, mapaCand[p.Cedula]); })
    };
  });
}

/** Verificación rápida por cédula: lo primero que hace RR.HH. antes de llamar a alguien. */
function verificarCedula(token, cedula) {
  return conSesion(token, TODOS, function (s) {
    cedula = normalizarCedula(cedula);
    if (!cedula) throw new Error('Escribe un número de documento.');
    bitacora(s.usuario, 'Consulta de cédula', cedula, '');
    const c = buscarCandidato(cedula);
    if (!c) return { existe: false, cedula: cedula };
    return { existe: true, cedula: cedula, ficha: armarFicha(c) };
  });
}

function obtenerFicha(token, cedula) {
  return conSesion(token, TODOS, function () {
    const c = buscarCandidato(normalizarCedula(cedula));
    if (!c) throw new Error('No se encontró el candidato.');
    return armarFicha(c);
  });
}

function listarCandidatos(token, filtros) {
  return conSesion(token, TODOS, function () {
    filtros = filtros || {};
    const texto = String(filtros.texto || '').toLowerCase().trim();
    const posts = leerTodo('Postulaciones');
    const ultimaVacante = {};
    posts.forEach(function (p) { ultimaVacante[p.Cedula] = p.Vacante; });
    return leerTodo('Candidatos').filter(function (c) {
      if (texto && (c.Cedula + ' ' + c.Nombres + ' ' + c.Apellidos + ' ' + c.Correo + ' ' + c.Telefono).toLowerCase().indexOf(texto) < 0) return false;
      if (filtros.estado && c.EstadoActual !== filtros.estado) return false;
      if (filtros.alerta === 'SI' && !c.AlertaActiva) return false;
      if (filtros.recurrentes && Number(c.TotalPostulaciones) < 2) return false;
      if (filtros.vacante && ultimaVacante[c.Cedula] !== filtros.vacante) return false;
      return true;
    }).reverse().slice(0, 500).map(function (c) {
      return { cedula: c.Cedula, nombre: c.Nombres + ' ' + c.Apellidos, telefono: c.Telefono, correo: c.Correo, ciudad: c.Ciudad,
        total: Number(c.TotalPostulaciones) || 0, estado: c.EstadoActual, alerta: c.AlertaActiva, ultima: c.UltimaPostulacion,
        vacante: ultimaVacante[c.Cedula] || '' };
    });
  });
}

// ───────────────────────────── Acciones internas ─────────────────────────────

function registrarPostulacionManual(token, datos) {
  return conSesion(token, TODOS, function (s) {
    if (!datos.autoriza) throw new Error('Confirma que el candidato firmó la autorización de tratamiento de datos.');
    const r = registrarPostulacionInterna(datos, datos.fuente || 'Registro interno', s.usuario);
    r.ficha = armarFicha(buscarCandidato(r.cedula));
    return r;
  });
}

function cambiarEtapa(token, idPostulacion, etapa, extra) {
  return conSesion(token, TODOS, function (s) {
    extra = extra || {};
    if (etapas().indexOf(etapa) < 0) throw new Error('Etapa no válida.');
    const p = leerTodo('Postulaciones').filter(function (x) { return x.IdPostulacion === idPostulacion; })[0];
    if (!p) throw new Error('No se encontró la postulación.');
    const cambios = { Etapa: etapa, Actualizado: new Date(), ActualizadoPor: s.usuario };

    if (etapa === 'Rechazado') {
      if (config().categoriasRechazo.indexOf(extra.categoria) < 0) throw new Error('Selecciona la categoría del rechazo.');
      const motivo = String(extra.motivo || '').trim();
      if (motivo.length < 15) throw new Error('Describe el motivo del rechazo con al menos 15 caracteres (hechos concretos y verificables).');
      validarMotivo(motivo);
      cambios.CategoriaRechazo = extra.categoria;
      cambios.MotivoRechazo = motivo;
      if (extra.archivo) cambios.SoporteRechazoURL = guardarArchivo(p.Cedula, extra.archivo, 'Soporte rechazo');
    }
    if (extra.nota) cambios.Notas = (p.Notas ? p.Notas + '\n' : '') + fechaTexto(new Date()) + ' ' + s.usuario + ': ' + extra.nota;
    actualizar('Postulaciones', p._fila, cambios);
    recalcularCandidato(p.Cedula);
    bitacora(s.usuario, 'Cambio de etapa → ' + etapa, p.Cedula, idPostulacion + (cambios.CategoriaRechazo ? ' · ' + cambios.CategoriaRechazo : ''));
    return armarFicha(buscarCandidato(p.Cedula));
  });
}

function agregarNota(token, idPostulacion, nota) {
  return conSesion(token, TODOS, function (s) {
    const p = leerTodo('Postulaciones').filter(function (x) { return x.IdPostulacion === idPostulacion; })[0];
    if (!p) throw new Error('No se encontró la postulación.');
    nota = String(nota || '').trim();
    if (!nota) throw new Error('La nota está vacía.');
    actualizar('Postulaciones', p._fila, { Notas: (p.Notas ? p.Notas + '\n' : '') + fechaTexto(new Date()) + ' ' + s.usuario + ': ' + nota });
    return armarFicha(buscarCandidato(p.Cedula));
  });
}

function marcarRevisado(token, idPostulacion) {
  return conSesion(token, TODOS, function (s) {
    const p = leerTodo('Postulaciones').filter(function (x) { return x.IdPostulacion === idPostulacion; })[0];
    if (!p) throw new Error('No se encontró la postulación.');
    actualizar('Postulaciones', p._fila, { MarcaRevision: '' });
    bitacora(s.usuario, 'Revisó alerta de postulación', p.Cedula, idPostulacion);
    return true;
  });
}

/** Solo el Jefe de RR.HH. crea alertas de "No volver a contactar". */
function crearAlerta(token, cedula, datos) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    exigirModulo('alertas', 'Alertas');
    cedula = normalizarCedula(cedula);
    if (!buscarCandidato(cedula)) throw new Error('El candidato no existe.');
    if (NIVELES_ALERTA.indexOf(datos.nivel) < 0) throw new Error('Nivel de alerta no válido.');
    if (config().categoriasRechazo.indexOf(datos.categoria) < 0) throw new Error('Selecciona la categoría.');
    const motivo = String(datos.motivo || '').trim();
    if (motivo.length < 20) throw new Error('Describe el motivo con al menos 20 caracteres (hechos concretos y verificables).');
    validarMotivo(motivo);
    const soporte = datos.archivo ? guardarArchivo(cedula, datos.archivo, 'Soporte alerta') : '';
    agregar('Alertas', { IdAlerta: nuevoId('ALR'), Cedula: cedula, Nivel: datos.nivel, Categoria: datos.categoria, Motivo: motivo,
      SoporteURL: soporte, Fecha: new Date(), RegistradoPor: s.usuario, Activa: 'SI' });
    recalcularCandidato(cedula);
    bitacora(s.usuario, 'Creó alerta: ' + datos.nivel, cedula, datos.categoria);
    return armarFicha(buscarCandidato(cedula));
  });
}

function levantarAlerta(token, idAlerta, motivo) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    const a = leerTodo('Alertas').filter(function (x) { return x.IdAlerta === idAlerta; })[0];
    if (!a) throw new Error('No se encontró la alerta.');
    if (String(motivo || '').trim().length < 10) throw new Error('Indica por qué se levanta la alerta.');
    actualizar('Alertas', a._fila, { Activa: 'NO', FechaLevantamiento: new Date(), LevantadoPor: s.usuario, MotivoLevantamiento: motivo });
    recalcularCandidato(a.Cedula);
    bitacora(s.usuario, 'Levantó alerta', a.Cedula, motivo);
    return armarFicha(buscarCandidato(a.Cedula));
  });
}

function actualizarDatosCandidato(token, cedula, datos) {
  return conSesion(token, TODOS, function (s) {
    const c = buscarCandidato(normalizarCedula(cedula));
    if (!c) throw new Error('No se encontró el candidato.');
    const permitidos = ['Nombres', 'Apellidos', 'Telefono', 'Correo', 'Ciudad', 'Direccion', 'FechaNacimiento', 'NivelEstudios', 'Profesion'];
    const cambios = { Actualizado: new Date() };
    permitidos.forEach(function (k) { if (datos[k] !== undefined) cambios[k] = String(datos[k]).trim(); });
    actualizar('Candidatos', c._fila, cambios);
    bitacora(s.usuario, 'Editó datos del candidato', c.Cedula, '');
    return armarFicha(buscarCandidato(c.Cedula));
  });
}

// Vacantes
function listarVacantes(token) {
  return conSesion(token, TODOS, function () {
    return leerTodo('Vacantes').reverse().map(limpiar);
  });
}

function guardarVacante(token, v) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    if (!String(v.Cargo || '').trim()) throw new Error('El cargo es obligatorio.');
    const datos = { Cargo: v.Cargo, Area: v.Area || '', Ciudad: v.Ciudad || '', Requisitos: v.Requisitos || '', Salario: v.Salario || '',
      ExperienciaMinima: v.ExperienciaMinima === '' || v.ExperienciaMinima === undefined ? '' : Number(v.ExperienciaMinima) || 0,
      EstudiosMinimos: config().nivelesEstudio.indexOf(v.EstudiosMinimos) >= 0 ? v.EstudiosMinimos : '',
      Estado: v.Estado === 'Cerrada' ? 'Cerrada' : 'Abierta' };
    if (v.IdVacante) {
      const ex = leerTodo('Vacantes').filter(function (x) { return x.IdVacante === v.IdVacante; })[0];
      if (!ex) throw new Error('Vacante no encontrada.');
      if (datos.Estado === 'Cerrada' && ex.Estado !== 'Cerrada') datos.FechaCierre = new Date();
      actualizar('Vacantes', ex._fila, datos);
    } else {
      datos.IdVacante = nuevoId('VAC'); datos.FechaApertura = new Date(); datos.CreadoPor = s.usuario;
      agregar('Vacantes', datos);
    }
    bitacora(s.usuario, 'Guardó vacante', '', datos.Cargo);
    return leerTodo('Vacantes').reverse().map(limpiar);
  });
}

// ───────────────────────────── Configuración (módulos y listas editables) ─────────────────────────────

function guardarConfiguracion(token, nueva) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    const limpiaLista = function (l) { return (Array.isArray(l) ? l : String(l || '').split('\n')).map(function (x) { return String(x).trim(); }).filter(String); };
    const reservadas = ETAPAS_INICIO.concat(ETAPAS_FIN);
    const valores = {
      nombreEmpresa: String(nueva.nombreEmpresa || CONFIG_DEFECTO.nombreEmpresa).trim(),
      enviarCorreoConfirmacion: !!nueva.enviarCorreoConfirmacion,
      etapasIntermedias: limpiaLista(nueva.etapasIntermedias).filter(function (e) { return reservadas.indexOf(e) < 0; }),
      categoriasRechazo: limpiaLista(nueva.categoriasRechazo),
      nivelesEstudio: limpiaLista(nueva.nivelesEstudio),
      fuentes: limpiaLista(nueva.fuentes),
      modalidadesEntrevista: limpiaLista(nueva.modalidadesEntrevista),
      areasCompetenciaExtra: limpiaLista(nueva.areasCompetenciaExtra),
      mensajeWhatsApp: String(nueva.mensajeWhatsApp || CONFIG_DEFECTO.mensajeWhatsApp),
      tiposLiquidacion: limpiaLista(nueva.tiposLiquidacion).length ? limpiaLista(nueva.tiposLiquidacion) : CONFIG_DEFECTO.tiposLiquidacion,
      mediosPago: limpiaLista(nueva.mediosPago).length ? limpiaLista(nueva.mediosPago) : CONFIG_DEFECTO.mediosPago,
      modulos: Object.keys(CONFIG_DEFECTO.modulos).reduce(function (m, k) { m[k] = !!(nueva.modulos || {})[k]; return m; }, {})
    };
    if (!valores.categoriasRechazo.length) throw new Error('Debe existir al menos una categoría de rechazo.');
    if (!valores.nivelesEstudio.length) throw new Error('Debe existir al menos un nivel de estudios.');
    valores.categoriasRechazo.forEach(validarMotivo);
    const filas = leerTodo('Configuracion');
    Object.keys(valores).forEach(function (k) {
      const ex = filas.filter(function (r) { return r.Clave === k; })[0];
      const reg = { Clave: k, Valor: JSON.stringify(valores[k]), Actualizado: new Date(), ActualizadoPor: s.usuario };
      if (ex) actualizar('Configuracion', ex._fila, reg); else agregar('Configuracion', reg);
    });
    _config = null;
    bitacora(s.usuario, 'Actualizó la configuración', '', '');
    return configCliente();
  });
}

function guardarMiCorreo(token, correo) {
  return conSesion(token, TODOS, function (s) {
    correo = String(correo || '').trim().toLowerCase();
    if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Error('Correo no válido.');
    const u = leerTodo('Usuarios').filter(function (x) { return x.Usuario === s.usuario; })[0];
    actualizar('Usuarios', u._fila, { Correo: correo });
    return correo;
  });
}

function miPerfil(token) {
  return conSesion(token, TODOS, function (s) {
    const u = leerTodo('Usuarios').filter(function (x) { return x.Usuario === s.usuario; })[0];
    return { correo: u.Correo || '' };
  });
}

function obtenerConfiguracion(token) {
  return conSesion(token, TODOS, function () { _config = null; return configCliente(); });
}

// ───────────────────────────── Liquidaciones (pagadas y por pagar) ─────────────────────────────

function hoyTexto() { return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd'); }

function diasEntre(desde, hasta) {
  const a = new Date(String(desde).slice(0, 10) + 'T00:00:00-05:00'), b = new Date(String(hasta).slice(0, 10) + 'T00:00:00-05:00');
  return Math.round((b - a) / 86400000);
}

/** Estado calculado: Pagada, Pago parcial, Vencida (con días de mora) o Por pagar. */
function enriquecerLiquidacion(l) {
  const r = limpiar(l);
  const valor = Number(l.Valor) || 0, pagado = Number(l.ValorPagado) || 0;
  r.saldo = Math.max(0, valor - pagado);
  r.diasMora = 0; r.moraEstimada = 0;
  if (l.Estado === 'Pagada') r.estadoCalc = 'Pagada';
  else {
    const lim = String(l.FechaLimitePago || '').slice(0, 10);
    const dias = lim ? diasEntre(lim, hoyTexto()) : 0;
    if (dias > 0) {
      r.estadoCalc = 'Vencida'; r.diasMora = dias;
      // Art. 65 CST: un día de salario por cada día de retardo en la liquidación definitiva (estimado, primeros 24 meses).
      if (String(l.Tipo).indexOf('definitiva') >= 0 && Number(l.SalarioBase)) r.moraEstimada = Math.round(Number(l.SalarioBase) / 30 * Math.min(dias, 720));
    } else r.estadoCalc = pagado > 0 ? 'Pago parcial' : 'Por pagar';
  }
  return r;
}

function listarLiquidaciones(token, filtros) {
  return conSesion(token, TODOS, function () {
    exigirModulo('liquidaciones', 'Liquidaciones');
    filtros = filtros || {};
    const texto = String(filtros.texto || '').toLowerCase().trim();
    const todas = leerTodo('Liquidaciones').map(enriquecerLiquidacion);
    const mes = hoyTexto().slice(0, 7);
    const resumen = {
      porPagar: todas.filter(function (l) { return l.estadoCalc !== 'Pagada'; }).reduce(function (t, l) { return t + l.saldo; }, 0),
      cantidadPorPagar: todas.filter(function (l) { return l.estadoCalc !== 'Pagada'; }).length,
      vencidas: todas.filter(function (l) { return l.estadoCalc === 'Vencida'; }).length,
      valorVencido: todas.filter(function (l) { return l.estadoCalc === 'Vencida'; }).reduce(function (t, l) { return t + l.saldo; }, 0),
      pagadoMes: todas.filter(function (l) { return l.Estado === 'Pagada' && String(l.FechaPago).indexOf(mes) === 0; }).reduce(function (t, l) { return t + (Number(l.ValorPagado) || 0); }, 0),
      proximas7: todas.filter(function (l) { return l.estadoCalc !== 'Pagada' && l.estadoCalc !== 'Vencida' && l.FechaLimitePago && diasEntre(hoyTexto(), l.FechaLimitePago) <= 7; }).length
    };
    const lista = todas.filter(function (l) {
      if (texto && (l.Cedula + ' ' + l.Nombre + ' ' + l.Cargo).toLowerCase().indexOf(texto) < 0) return false;
      if (filtros.estado === 'pendientes' && l.estadoCalc === 'Pagada') return false;
      if (filtros.estado && filtros.estado !== 'pendientes' && l.estadoCalc !== filtros.estado) return false;
      if (filtros.tipo && l.Tipo !== filtros.tipo) return false;
      return true;
    }).sort(function (a, b) {
      const pa = a.estadoCalc === 'Pagada' ? 1 : 0, pb = b.estadoCalc === 'Pagada' ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return String(a.FechaLimitePago) < String(b.FechaLimitePago) ? -1 : 1;
    });
    return { resumen: resumen, lista: lista };
  });
}

function guardarLiquidacion(token, d) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('liquidaciones', 'Liquidaciones');
    const cedula = normalizarCedula(d.Cedula);
    if (!cedula) throw new Error('Indica el documento del trabajador.');
    if (!String(d.Nombre || '').trim()) throw new Error('Indica el nombre del trabajador.');
    if (config().tiposLiquidacion.indexOf(d.Tipo) < 0) throw new Error('Selecciona el tipo de liquidación.');
    const valor = Number(String(d.Valor || '').replace(/[^\d.]/g, ''));
    if (!valor) throw new Error('Indica el valor a pagar.');
    if (!d.FechaLimitePago) throw new Error('Indica la fecha límite de pago.');
    const fila = { Cedula: cedula, Nombre: titulo(d.Nombre), Cargo: d.Cargo || '', Tipo: d.Tipo, Periodo: d.Periodo || '', FechaIngreso: d.FechaIngreso || '',
      FechaRetiro: d.FechaRetiro || '', MotivoRetiro: d.MotivoRetiro || '', SalarioBase: Number(String(d.SalarioBase || '').replace(/[^\d.]/g, '')) || '',
      Valor: valor, FechaLimitePago: d.FechaLimitePago, Observaciones: d.Observaciones || '', Actualizado: new Date(), ActualizadoPor: s.usuario };
    if (d.IdLiquidacion) {
      const ex = leerTodo('Liquidaciones').filter(function (x) { return x.IdLiquidacion === d.IdLiquidacion; })[0];
      if (!ex) throw new Error('No se encontró la liquidación.');
      if (ex.Estado === 'Pagada' && s.rol !== ROLES.JEFE) throw new Error('Solo el Jefe de RR.HH. puede editar una liquidación pagada.');
      actualizar('Liquidaciones', ex._fila, fila);
    } else {
      fila.IdLiquidacion = nuevoId('LIQ'); fila.Estado = 'Por pagar'; fila.ValorPagado = 0; fila.RegistradoPor = s.usuario;
      agregar('Liquidaciones', fila);
    }
    bitacora(s.usuario, 'Guardó liquidación ' + fila.Tipo + ' $' + valor, cedula, d.IdLiquidacion || fila.IdLiquidacion);
    return true;
  });
}

/** Registra un pago (total o parcial) con su soporte. */
function registrarPagoLiquidacion(token, id, pago) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('liquidaciones', 'Liquidaciones');
    const l = leerTodo('Liquidaciones').filter(function (x) { return x.IdLiquidacion === id; })[0];
    if (!l) throw new Error('No se encontró la liquidación.');
    if (l.Estado === 'Pagada') throw new Error('Esta liquidación ya está pagada.');
    const monto = Number(String(pago.valor || '').replace(/[^\d.]/g, ''));
    if (!monto) throw new Error('Indica el valor pagado.');
    if (!pago.fecha) throw new Error('Indica la fecha del pago.');
    const total = (Number(l.ValorPagado) || 0) + monto;
    const soporte = pago.archivo ? guardarArchivo(l.Cedula, pago.archivo, 'Soporte pago ' + l.Tipo) : '';
    const nota = fechaTexto(new Date()) + ' ' + s.usuario + ': pago $' + monto + ' (' + (pago.medio || '') + ') del ' + pago.fecha + (pago.nota ? ' — ' + pago.nota : '');
    actualizar('Liquidaciones', l._fila, {
      ValorPagado: total, Estado: total >= Number(l.Valor) ? 'Pagada' : 'Por pagar', FechaPago: pago.fecha, MedioPago: pago.medio || '',
      SoporteURL: soporte ? (l.SoporteURL ? l.SoporteURL + '\n' : '') + soporte : l.SoporteURL,
      Observaciones: (l.Observaciones ? l.Observaciones + '\n' : '') + nota, Actualizado: new Date(), ActualizadoPor: s.usuario
    });
    bitacora(s.usuario, 'Registró pago de liquidación $' + monto, l.Cedula, id);
    return true;
  });
}

// ───────────────────────────── Importación masiva de candidatos antiguos ─────────────────────────────

/** Para la vista previa: cuáles de estas cédulas ya existen en la plataforma. */
function cedulasExistentes(token, lista) {
  return conSesion(token, TODOS, function () {
    const set = {};
    leerTodo('Candidatos').forEach(function (c) { set[c.Cedula] = true; });
    return (lista || []).map(normalizarCedula).filter(function (c) { return set[c]; });
  });
}

/**
 * Importa un bloque de filas (máx. ~300 por llamada). Cada fila crea o completa el candidato y agrega una postulación histórica.
 * Nunca sobrescribe datos que ya existen en la plataforma: solo llena los campos vacíos.
 */
function importarLote(token, lote, filas, opciones) {
  return conSesion(token, TODOS, function (s) {
    opciones = opciones || {};
    if (!/^IMP-[\w-]+$/.test(String(lote))) throw new Error('Identificador de lote no válido.');
    if (!Array.isArray(filas) || filas.length > 400) throw new Error('Envía entre 1 y 400 filas por bloque.');
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const cfg = config();
      const ahora = new Date();
      const candidatos = leerTodo('Candidatos');
      const porCedula = indexar(candidatos, 'Cedula');
      const nuevosCand = {}, nuevasPost = [], nuevasAlertas = [], errores = [], avisos = [];
      let actualizados = 0;
      const alertasActivas = {};
      leerTodo('Alertas').forEach(function (a) { if (a.Activa === 'SI') alertasActivas[a.Cedula] = true; });

      filas.forEach(function (f) {
        const n = f._fila;
        const cedula = normalizarCedula(f.cedula);
        let nombres = String(f.nombres || '').trim(), apellidos = String(f.apellidos || '').trim();
        if (!nombres && !apellidos && f.nombreCompleto) { const sep = separarNombre(f.nombreCompleto); nombres = sep[0]; apellidos = sep[1]; }
        if (!cedula || cedula.length < 4) { errores.push({ fila: n, error: 'Sin número de documento válido' }); return; }
        if (!nombres) { errores.push({ fila: n, cedula: cedula, error: 'Sin nombre' }); return; }

        // Resultado del proceso → etapa
        const etapa = mapearEtapa(f.resultado, opciones.etapaPorDefecto || 'Histórico');
        let categoria = '', motivo = String(f.motivo || '').trim();
        if (motivo) {
          try { validarMotivo(motivo); } catch (e) {
            errores.push({ fila: n, cedula: cedula, error: 'El motivo incluye un criterio sensible o discriminatorio: corrígelo en el archivo y vuelve a importar esta fila' });
            return;
          }
        }
        if (etapa === 'Rechazado') categoria = mapearCategoria(motivo, cfg.categoriasRechazo);

        const datos = {
          TipoDocumento: String(f.tipoDocumento || 'CC').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) || 'CC',
          Nombres: titulo(nombres), Apellidos: titulo(apellidos), Telefono: String(f.telefono || '').replace(/[^\d+]/g, ''),
          Correo: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(f.correo || '').trim()) ? String(f.correo).trim().toLowerCase() : '',
          Ciudad: titulo(f.ciudad || ''), Direccion: String(f.direccion || '').trim(), FechaNacimiento: fechaImportada(f.fechaNacimiento) || '',
          NivelEstudios: mapearEstudios(f.nivelEstudios, cfg.nivelesEstudio), Profesion: String(f.profesion || '').trim()
        };
        const fechaTxt = fechaImportada(f.fecha) || fechaImportada(opciones.fechaPorDefecto) || fechaTexto(ahora).slice(0, 10);
        const fecha = new Date(fechaTxt + 'T12:00:00-05:00');

        const existente = porCedula[cedula];
        if (existente) {
          const cambios = {};
          Object.keys(datos).forEach(function (k) { if (datos[k] && !existente[k]) { cambios[k] = datos[k]; existente[k] = datos[k]; } });
          if (Object.keys(cambios).length) { cambios.Actualizado = ahora; actualizar('Candidatos', existente._fila, cambios); actualizados++; }
        } else if (nuevosCand[cedula]) {
          Object.keys(datos).forEach(function (k) { if (datos[k] && !nuevosCand[cedula][k]) nuevosCand[cedula][k] = datos[k]; });
        } else {
          datos.Cedula = cedula; datos.PrimeraPostulacion = fecha; datos.UltimaPostulacion = fecha; datos.TotalPostulaciones = 0;
          datos.EstadoActual = etapa; datos.AutorizacionDatos = ''; datos.VersionAutorizacion = 'Importación (verificar autorización)';
          datos.Actualizado = ahora; datos.LoteImportacion = lote;
          nuevosCand[cedula] = datos;
        }

        nuevasPost.push({
          IdPostulacion: nuevoId('POS'), Cedula: cedula, Fecha: fecha, Vacante: String(f.vacante || 'Sin cargo registrado').trim(),
          Fuente: String(f.fuente || 'Importación de datos antiguos').trim(), AspiracionSalarial: f.aspiracion || '', AniosExperiencia: f.experiencia || '',
          UltimaEmpresa: f.ultimaEmpresa || '', Etapa: etapa, CategoriaRechazo: categoria, MotivoRechazo: etapa === 'Rechazado' ? motivo : '',
          HojaVidaURL: /^https?:\/\//.test(String(f.hojaVida || '')) ? f.hojaVida : '', RegistradoPor: s.usuario,
          Notas: [f.notas, etapa !== 'Rechazado' && motivo ? 'Observación: ' + motivo : '', f.resultado ? 'Resultado original: ' + f.resultado : '']
            .filter(function (x) { return String(x || '').trim(); }).join('\n'),
          Actualizado: ahora, ActualizadoPor: s.usuario, LoteImportacion: lote
        });

        if (esAfirmativo(f.noContactar)) {
          if (s.rol !== ROLES.JEFE) avisos.push({ fila: n, cedula: cedula, aviso: 'Marcado "no volver a contactar": solo el Jefe de RR.HH. puede crear la alerta' });
          else if (!alertasActivas[cedula]) {
            alertasActivas[cedula] = true;
            nuevasAlertas.push({ IdAlerta: nuevoId('ALR'), Cedula: cedula, Nivel: 'No volver a contactar', Categoria: categoria || 'Otro motivo objetivo',
              Motivo: motivo || 'Importado de registros antiguos de RR.HH. (sin motivo detallado en el archivo).', Fecha: ahora, RegistradoPor: s.usuario,
              Activa: 'SI', LoteImportacion: lote });
          }
        }
        if (!datos.Telefono && !existente) avisos.push({ fila: n, cedula: cedula, aviso: 'Sin teléfono' });
      });

      agregarVarios('Candidatos', Object.keys(nuevosCand).map(function (k) { return nuevosCand[k]; }));
      agregarVarios('Postulaciones', nuevasPost);
      agregarVarios('Alertas', nuevasAlertas);
      recalcularTodos();
      bitacora(s.usuario, 'Importación ' + lote, '', nuevasPost.length + ' postulaciones, ' + Object.keys(nuevosCand).length + ' candidatos nuevos, ' + errores.length + ' errores');
      return { nuevos: Object.keys(nuevosCand).length, actualizados: actualizados, postulaciones: nuevasPost.length, alertas: nuevasAlertas.length,
        errores: errores, avisos: avisos };
    } finally {
      lock.releaseLock();
    }
  });
}

/** Elimina todo lo que creó una importación (candidatos nuevos, postulaciones y alertas de ese lote). */
function deshacerImportacion(token, lote) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    if (!/^IMP-[\w-]+$/.test(String(lote))) throw new Error('Lote no válido.');
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const borradas = { Postulaciones: borrarFilasDonde('Postulaciones', 'LoteImportacion', lote), Alertas: borrarFilasDonde('Alertas', 'LoteImportacion', lote) };
      // Solo se borran candidatos creados por el lote que ya no tengan postulaciones de otro origen.
      const conPost = {};
      leerTodo('Postulaciones').forEach(function (p) { conPost[p.Cedula] = true; });
      borradas.Candidatos = borrarFilasDonde('Candidatos', 'LoteImportacion', lote, function (fila, idx) { return !conPost[String(fila[idx.Cedula]).trim()]; });
      recalcularTodos();
      bitacora(s.usuario, 'Deshizo importación ' + lote, '', JSON.stringify(borradas));
      return borradas;
    } finally { lock.releaseLock(); }
  });
}

function listarImportaciones(token) {
  return conSesion(token, TODOS, function () {
    const lotes = {};
    leerTodo('Postulaciones').forEach(function (p) {
      if (!p.LoteImportacion) return;
      const l = lotes[p.LoteImportacion] = lotes[p.LoteImportacion] || { lote: p.LoteImportacion, postulaciones: 0, usuario: p.RegistradoPor, fecha: p.Actualizado };
      l.postulaciones++;
    });
    return Object.keys(lotes).map(function (k) { return lotes[k]; }).sort(function (a, b) { return a.lote < b.lote ? 1 : -1; });
  });
}

function agregarVarios(nombre, objs) {
  if (!objs.length) return;
  const sh = hoja(nombre), enc = HOJAS[nombre];
  const valores = objs.map(function (o) { return enc.map(function (c) { return o[c] !== undefined ? o[c] : ''; }); });
  sh.getRange(sh.getLastRow() + 1, 1, valores.length, enc.length).setValues(valores);
}

function borrarFilasDonde(nombre, columna, valor, condicionExtra) {
  const sh = hoja(nombre), enc = HOJAS[nombre], n = sh.getLastRow();
  if (n < 2) return 0;
  const idx = {}; enc.forEach(function (c, i) { idx[c] = i; });
  const datos = sh.getRange(2, 1, n - 1, enc.length).getValues();
  const quedan = datos.filter(function (f) { return !(String(f[idx[columna]]) === valor && (!condicionExtra || condicionExtra(f, idx))); });
  const borradas = datos.length - quedan.length;
  if (!borradas) return 0;
  sh.getRange(2, 1, datos.length, enc.length).clearContent();
  if (quedan.length) sh.getRange(2, 1, quedan.length, enc.length).setValues(quedan);
  return borradas;
}

/** Recalcula en bloque el total de postulaciones, la etapa actual y la alerta de todos los candidatos. */
function recalcularTodos() {
  const sh = hoja('Candidatos'), enc = HOJAS.Candidatos, n = sh.getLastRow();
  if (n < 2) return;
  const posts = {}, alertas = {};
  leerTodo('Postulaciones').forEach(function (p) { (posts[p.Cedula] = posts[p.Cedula] || []).push(p); });
  leerTodo('Alertas').forEach(function (a) {
    if (a.Activa !== 'SI') return;
    if (a.Nivel === 'No volver a contactar' || !alertas[a.Cedula]) alertas[a.Cedula] = a.Nivel;
  });
  const iCed = enc.indexOf('Cedula');
  const cols = ['PrimeraPostulacion', 'UltimaPostulacion', 'TotalPostulaciones', 'EstadoActual', 'AlertaActiva'];
  const datos = sh.getRange(2, 1, n - 1, enc.length).getValues();
  const salida = datos.map(function (f) {
    const ps = (posts[String(f[iCed]).trim()] || []).slice().sort(function (a, b) { return String(a.Fecha) < String(b.Fecha) ? -1 : 1; });
    const actual = cols.map(function (c) { return f[enc.indexOf(c)]; });
    if (!ps.length) return [actual[0], actual[1], 0, actual[3], alertas[String(f[iCed]).trim()] || ''];
    return [ps[0].Fecha, ps[ps.length - 1].Fecha, ps.length, ps[ps.length - 1].Etapa, alertas[String(f[iCed]).trim()] || ''];
  });
  // Las cinco columnas son contiguas en la hoja Candidatos.
  sh.getRange(2, enc.indexOf('PrimeraPostulacion') + 1, salida.length, cols.length).setValues(salida);
}

function separarNombre(completo) {
  const p = String(completo).trim().replace(/\s+/g, ' ').split(' ');
  if (p.length >= 4) return [p.slice(0, 2).join(' '), p.slice(2).join(' ')];
  if (p.length === 3) return [p[0], p.slice(1).join(' ')];
  if (p.length === 2) return [p[0], p[1]];
  return [p[0] || '', ''];
}

function sinTildes(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }

function mapearEtapa(resultado, defecto) {
  const r = sinTildes(resultado);
  if (!r) return defecto;
  const exacta = etapas().filter(function (e) { return sinTildes(e) === r; })[0];
  if (exacta) return exacta;
  if (/rechaz|no apto|no seleccion|descart|no cumple|no continua|no recomend|negad/.test(r)) return 'Rechazado';
  if (/contrat|aprob|seleccionad|ingreso|vinculad|apto|recomendad|exitoso/.test(r)) return 'Aprobado';
  if (/desist|no asist|no se present|retir|no contest|no interes|declin/.test(r)) return 'Desistió';
  if (/entrevist/.test(r)) return 'Entrevista';
  if (/prueba/.test(r)) return 'Pruebas';
  return defecto;
}

function mapearCategoria(motivo, categorias) {
  const m = sinTildes(motivo);
  const reglas = [
    [/referenc/, 'Referencias laborales negativas'], [/antecedent|procuradur|contralor|policia|judicial|disciplinar|fiscal/, 'Antecedentes judiciales, disciplinarios o fiscales'],
    [/psicotec|16pf|raven|wartegg|personalidad|prueba psic/, 'Resultado de pruebas psicotécnicas'], [/prueba tecnic|conocimiento|examen/, 'Resultado de pruebas técnicas o de conocimiento'],
    [/falsa|falsific|inconsisten|adulter/, 'Documentación falsa o inconsistente'], [/conducta|grosero|agresiv|irrespet|ebri|alcohol/, 'Conducta inapropiada durante el proceso'],
    [/no asist|desist|no se present/, 'No asistió / desistió del proceso'], [/perfil|experiencia|estudio|no cumple/, 'No cumple el perfil del cargo']
  ];
  for (let i = 0; i < reglas.length; i++) if (reglas[i][0].test(m) && categorias.indexOf(reglas[i][1]) >= 0) return reglas[i][1];
  return categorias.indexOf('Otro motivo objetivo') >= 0 ? 'Otro motivo objetivo' : categorias[categorias.length - 1];
}

function mapearEstudios(texto, niveles) {
  const t = sinTildes(texto);
  if (!t) return '';
  const exacto = niveles.filter(function (n) { return sinTildes(n) === t; })[0];
  if (exacto) return exacto;
  const pistas = [[/maestr|magister|doctor|phd/, 'Maestría'], [/especializ/, 'Especialización'], [/tecnolog/, 'Tecnólogo'], [/tecnic/, 'Técnico'],
    [/profesional|universitar|pregrado|ingenier|licenciad|administrador|contador/, 'Profesional'], [/bachill|secundar|11|once/, 'Bachiller'], [/primar/, 'Primaria']];
  for (let i = 0; i < pistas.length; i++) {
    if (pistas[i][0].test(t)) { const n = niveles.filter(function (x) { return sinTildes(x).indexOf(sinTildes(pistas[i][1])) === 0; })[0]; if (n) return n; }
  }
  return String(texto).trim();
}

function esAfirmativo(v) { return /^(si|sí|s|x|yes|1|verdadero|true)$/i.test(String(v || '').trim()); }

/** Acepta 2024-03-15, 15/03/2024, 15-03-2024, 15/03/24 o una fecha de Excel ya convertida. */
function fechaImportada(v) {
  if (!v) return '';
  const t = String(v).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
  return '';
}

// ───────────────────────────── Pruebas psicotécnicas y competencias ─────────────────────────────

function obtenerEvaluacion(token, idPostulacion) {
  return conSesion(token, TODOS, function () {
    const p = postulacionPorId(idPostulacion);
    const c = buscarCandidato(p.Cedula);
    return {
      postulacion: limpiar(p), candidato: limpiar(c),
      pruebas: leerTodo('Pruebas').filter(function (x) { return x.IdPostulacion === idPostulacion; }).map(limpiar),
      competencias: (leerTodo('Competencias').filter(function (x) { return x.IdPostulacion === idPostulacion; })[0] || null)
    };
  });
}

/** Guarda (o reemplaza) el resultado de una prueba para una postulación. */
function guardarPrueba(token, idPostulacion, datos) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('pruebas', 'Pruebas psicotécnicas');
    const p = postulacionPorId(idPostulacion);
    if (!String(datos.prueba || '').trim()) throw new Error('Indica el nombre de la prueba.');
    const fila = {
      IdPostulacion: idPostulacion, Cedula: p.Cedula, Prueba: String(datos.prueba).trim(), Fecha: datos.fecha || fechaTexto(new Date()).slice(0, 10),
      Puntajes: JSON.stringify(datos.puntajes || {}), Interpretacion: datos.interpretacion || '', Conclusion: datos.conclusion || '',
      Evaluador: s.nombre, RevisadoPor: datos.revisadoPor || '', Actualizado: new Date()
    };
    const ex = datos.idPrueba ? leerTodo('Pruebas').filter(function (x) { return x.IdPrueba === datos.idPrueba; })[0] : null;
    if (ex) actualizar('Pruebas', ex._fila, fila);
    else { fila.IdPrueba = nuevoId('PRU'); agregar('Pruebas', fila); }
    if (['Postulado', 'Entrevista'].indexOf(p.Etapa) >= 0) { actualizar('Postulaciones', p._fila, { Etapa: 'Pruebas', Actualizado: new Date(), ActualizadoPor: s.usuario }); recalcularCandidato(p.Cedula); }
    bitacora(s.usuario, 'Registró prueba ' + fila.Prueba, p.Cedula, idPostulacion);
    return obtenerEvaluacionSinSesion(idPostulacion);
  });
}

function eliminarPrueba(token, idPrueba) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    const ex = leerTodo('Pruebas').filter(function (x) { return x.IdPrueba === idPrueba; })[0];
    if (!ex) throw new Error('No se encontró la prueba.');
    hoja('Pruebas').deleteRow(ex._fila);
    bitacora(s.usuario, 'Eliminó prueba ' + ex.Prueba, ex.Cedula, ex.IdPostulacion);
    return obtenerEvaluacionSinSesion(ex.IdPostulacion);
  });
}

/** Cuadro de puntuación de habilidades por área (1 a 5). */
function guardarCompetencias(token, idPostulacion, datos) {
  return conSesion(token, TODOS, function (s) {
    const p = postulacionPorId(idPostulacion);
    if (CONCEPTOS.indexOf(datos.concepto) < 0) throw new Error('Selecciona el concepto final.');
    const areas = (datos.areas || []).filter(function (a) { return a.puntaje; });
    if (!areas.length) throw new Error('Califica al menos un área.');
    const prom = Math.round(areas.reduce(function (t, a) { return t + Number(a.puntaje); }, 0) / areas.length * 10) / 10;
    const fila = { IdPostulacion: idPostulacion, Cedula: p.Cedula, Fecha: new Date(), Detalle: JSON.stringify(datos.areas), Promedio: prom,
      Concepto: datos.concepto, Observaciones: datos.observaciones || '', Evaluador: s.nombre, RevisadoPor: datos.revisadoPor || '' };
    const ex = leerTodo('Competencias').filter(function (x) { return x.IdPostulacion === idPostulacion; })[0];
    if (ex) actualizar('Competencias', ex._fila, fila); else agregar('Competencias', fila);
    bitacora(s.usuario, 'Guardó cuadro de competencias (' + prom + ' · ' + datos.concepto + ')', p.Cedula, idPostulacion);
    return obtenerEvaluacionSinSesion(idPostulacion);
  });
}

function obtenerEvaluacionSinSesion(idPostulacion) {
  const p = postulacionPorId(idPostulacion);
  return { postulacion: limpiar(p), candidato: limpiar(buscarCandidato(p.Cedula)),
    pruebas: leerTodo('Pruebas').filter(function (x) { return x.IdPostulacion === idPostulacion; }).map(limpiar),
    competencias: (leerTodo('Competencias').filter(function (x) { return x.IdPostulacion === idPostulacion; }).map(limpiar)[0] || null) };
}

// ───────────────────────────── Entrevistas + Google Calendar ─────────────────────────────

function calendario() {
  const id = CALENDARIO_ID || PropertiesService.getScriptProperties().getProperty('CALENDARIO_ID');
  const cal = id ? CalendarApp.getCalendarById(id) : CalendarApp.getDefaultCalendar();
  if (!cal) throw new Error('No se encontró el calendario configurado (CALENDARIO_ID).');
  return cal;
}

/** Crea el evento en Google Calendar con recordatorios y pasa la postulación a "Entrevista". */
function agendarEntrevista(token, idPostulacion, d) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('entrevistas', 'Entrevistas y Google Calendar');
    const p = postulacionPorId(idPostulacion);
    const c = buscarCandidato(p.Cedula);
    if (!d.fecha || !d.hora) throw new Error('Indica la fecha y la hora de la entrevista.');
    const inicio = new Date(d.fecha + 'T' + d.hora + ':00-05:00'); // hora de Colombia
    if (isNaN(inicio.getTime())) throw new Error('Fecha u hora no válida.');
    if (inicio.getTime() < Date.now() - 3600000) throw new Error('La fecha de la entrevista ya pasó.');
    const minutos = Math.max(15, Number(d.duracion) || 45);
    const fin = new Date(inicio.getTime() + minutos * 60000);

    const invitados = String(d.entrevistadores || '').split(/[,;\s]+/).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); });
    // Quien agenda (asistente o jefe) queda como invitado para verlo en su propio Google Calendar.
    leerTodo('Usuarios').forEach(function (u) {
      if (u.Activo === 'SI' && u.Correo && (u.Usuario === s.usuario || d.avisarEquipo) && invitados.indexOf(u.Correo) < 0) invitados.push(u.Correo);
    });
    if (d.invitarCandidato && c.Correo) invitados.push(c.Correo);

    const descripcion = [
      'Candidato: ' + c.Nombres + ' ' + c.Apellidos, 'Documento: ' + c.TipoDocumento + ' ' + c.Cedula, 'Celular: ' + c.Telefono,
      'Correo: ' + (c.Correo || '—'), 'Vacante: ' + p.Vacante, 'Modalidad: ' + (d.modalidad || 'Presencial'),
      d.lugar ? 'Lugar / enlace: ' + d.lugar : '', p.HojaVidaURL ? 'Hoja de vida: ' + p.HojaVidaURL : '',
      d.observaciones ? '\nNotas: ' + d.observaciones : '', '\nCreado desde RRHH · Selección por ' + s.nombre
    ].filter(String).join('\n');

    const ev = calendario().createEvent('Entrevista: ' + c.Nombres + ' ' + c.Apellidos + ' – ' + p.Vacante, inicio, fin, {
      description: descripcion, location: d.lugar || '', guests: invitados.join(','), sendInvites: invitados.length > 0
    });
    ev.removeAllReminders();
    ev.addPopupReminder(24 * 60); // un día antes
    ev.addPopupReminder(60);      // una hora antes
    ev.addEmailReminder(24 * 60);
    ev.setColor(CalendarApp.EventColor.PALE_BLUE);

    const eid = ev.getId();
    const url = 'https://calendar.google.com/calendar/event?eid=' + Utilities.base64EncodeWebSafe(eid.split('@')[0] + ' ' + calendario().getId()).replace(/=+$/, '');
    agregar('Entrevistas', { IdEntrevista: nuevoId('ENT'), IdPostulacion: idPostulacion, Cedula: c.Cedula, Inicio: inicio, Fin: fin,
      Modalidad: d.modalidad || 'Presencial', Lugar: d.lugar || '', Entrevistadores: invitados.join(', '), EventoId: eid, EventoURL: url,
      Estado: 'Programada', Observaciones: d.observaciones || '', CreadoPor: s.usuario, Actualizado: new Date() });
    if (p.Etapa === 'Postulado') actualizar('Postulaciones', p._fila, { Etapa: 'Entrevista', Actualizado: new Date(), ActualizadoPor: s.usuario });
    recalcularCandidato(c.Cedula);
    bitacora(s.usuario, 'Agendó entrevista ' + fechaTexto(inicio), c.Cedula, idPostulacion);
    return armarFicha(buscarCandidato(c.Cedula));
  });
}

/** Marca la entrevista como Realizada, No asistió o Cancelada (si se cancela, se borra del calendario). */
function actualizarEntrevista(token, idEntrevista, estado, observacion) {
  return conSesion(token, TODOS, function (s) {
    if (['Realizada', 'No asistió', 'Cancelada'].indexOf(estado) < 0) throw new Error('Estado no válido.');
    const e = leerTodo('Entrevistas').filter(function (x) { return x.IdEntrevista === idEntrevista; })[0];
    if (!e) throw new Error('No se encontró la entrevista.');
    if (estado === 'Cancelada' && e.EventoId) {
      try { const ev = calendario().getEventById(e.EventoId); if (ev) ev.deleteEvent(); } catch (er) { /* ya no existe */ }
    }
    actualizar('Entrevistas', e._fila, { Estado: estado, Actualizado: new Date(),
      Observaciones: (e.Observaciones ? e.Observaciones + '\n' : '') + (observacion ? fechaTexto(new Date()) + ' ' + s.usuario + ': ' + observacion : '') });
    bitacora(s.usuario, 'Entrevista ' + estado, e.Cedula, idEntrevista);
    return armarFicha(buscarCandidato(e.Cedula));
  });
}

function postulacionPorId(id) {
  const p = leerTodo('Postulaciones').filter(function (x) { return x.IdPostulacion === id; })[0];
  if (!p) throw new Error('No se encontró la postulación.');
  return p;
}

// ───────────────────────────── Lógica central ─────────────────────────────

function registrarPostulacionInterna(d, fuente, usuario) {
  const cedula = normalizarCedula(d.cedula);
  if (!cedula || cedula.length < 5) throw new Error('Número de documento no válido.');
  ['nombres', 'apellidos', 'telefono'].forEach(function (k) {
    if (!String(d[k] || '').trim()) throw new Error('Falta el campo obligatorio: ' + k + '.');
  });
  if (d.correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.correo)) throw new Error('El correo no es válido.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ahora = new Date();
    let c = buscarCandidato(cedula);
    const datosCand = {
      TipoDocumento: d.tipoDocumento || 'CC', Nombres: titulo(d.nombres), Apellidos: titulo(d.apellidos),
      Telefono: String(d.telefono).replace(/[^\d+]/g, ''), Correo: String(d.correo || '').trim().toLowerCase(),
      Ciudad: titulo(d.ciudad || ''), Direccion: d.direccion || '', FechaNacimiento: d.fechaNacimiento || '',
      NivelEstudios: d.nivelEstudios || '', Profesion: d.profesion || '', UltimaPostulacion: ahora,
      AutorizacionDatos: ahora, VersionAutorizacion: VERSION_AUTORIZACION, Actualizado: ahora
    };
    if (!c) {
      datosCand.Cedula = cedula; datosCand.PrimeraPostulacion = ahora; datosCand.TotalPostulaciones = 0; datosCand.EstadoActual = 'Postulado';
      agregar('Candidatos', datosCand);
    } else {
      actualizar('Candidatos', c._fila, datosCand);
    }
    c = buscarCandidato(cedula);

    // ¿Tiene antecedentes en la empresa?
    const historial = leerTodo('Postulaciones').filter(function (p) { return p.Cedula === cedula; });
    const alertas = leerTodo('Alertas').filter(function (a) { return a.Cedula === cedula && a.Activa === 'SI'; });
    const marcas = [];
    alertas.forEach(function (a) { marcas.push('ALERTA: ' + a.Nivel); });
    const rechazos = historial.filter(function (p) { return p.Etapa === 'Rechazado'; });
    if (rechazos.length) marcas.push('Rechazado antes (' + rechazos.length + ')');
    if (historial.length) marcas.push('Postulación #' + (historial.length + 1));

    const hv = d.archivo ? guardarArchivo(cedula, d.archivo, 'Hoja de vida') : '';
    const id = nuevoId('POS');
    const vac = leerTodo('Vacantes').filter(function (v) { return v.IdVacante === d.vacanteId || v.Cargo === d.vacante; })[0];
    const nombreVacante = vac ? vac.Cargo : (d.vacante || 'Postulación espontánea');
    const precal = moduloActivo('precalificacion') ? precalificar(vac, d) : '';
    agregar('Postulaciones', {
      IdPostulacion: id, Cedula: cedula, Fecha: ahora, Vacante: nombreVacante, Fuente: fuente,
      AspiracionSalarial: d.aspiracion || '', AniosExperiencia: d.experiencia || '', UltimaEmpresa: d.ultimaEmpresa || '',
      Disponibilidad: d.disponibilidad || '', Etapa: 'Postulado', HojaVidaURL: hv, Precalificacion: precal, MarcaRevision: marcas.join(' · '),
      RegistradoPor: usuario || 'Candidato', Actualizado: ahora
    });
    recalcularCandidato(cedula);
    bitacora(usuario || 'Formulario público', 'Nueva postulación', cedula, id + (marcas.length ? ' · ' + marcas.join(' · ') : ''));
    if (config().enviarCorreoConfirmacion && datosCand.Correo && !usuario) correoConfirmacion(datosCand, nombreVacante);
    return { ok: true, cedula: cedula, idPostulacion: id, marcas: marcas, precalificacion: precal };
  } finally {
    lock.releaseLock();
  }
}

/** Compara lo que declaró el candidato con los requisitos mínimos de la vacante. No rechaza: solo clasifica. */
function precalificar(vac, d) {
  if (!vac) return 'Sin requisitos definidos';
  const fallas = [];
  if (vac.ExperienciaMinima !== '' && vac.ExperienciaMinima !== null && Number(d.experiencia || 0) < Number(vac.ExperienciaMinima)) {
    fallas.push('experiencia (' + (d.experiencia || 0) + ' de ' + vac.ExperienciaMinima + ' años)');
  }
  const min = config().nivelesEstudio.indexOf(vac.EstudiosMinimos);
  if (min >= 0 && config().nivelesEstudio.indexOf(d.nivelEstudios) < min) {
    fallas.push('estudios (' + (d.nivelEstudios || 'no indicó') + ', mínimo ' + vac.EstudiosMinimos + ')');
  }
  if (vac.ExperienciaMinima === '' && min < 0) return 'Sin requisitos definidos';
  return fallas.length ? 'No cumple: ' + fallas.join(', ') : 'Cumple';
}

function correoConfirmacion(c, vacante) {
  try {
    MailApp.sendEmail({ to: c.Correo, subject: 'Recibimos tu postulación - ' + config().nombreEmpresa,
      body: 'Hola ' + c.Nombres + ',\n\nRecibimos tu postulación al cargo "' + vacante + '". Si tu perfil avanza en el proceso, ' +
        'te contactaremos por teléfono o correo.\n\nGracias por tu interés.\n' + config().nombreEmpresa });
  } catch (e) { /* cuota de correo agotada: no bloquear la postulación */ }
}

function recalcularCandidato(cedula) {
  const c = buscarCandidato(cedula);
  if (!c) return;
  const posts = leerTodo('Postulaciones').filter(function (p) { return p.Cedula === cedula; })
    .sort(function (a, b) { return String(a.Fecha) < String(b.Fecha) ? -1 : String(a.Fecha) > String(b.Fecha) ? 1 : 0; });
  const alertas = leerTodo('Alertas').filter(function (a) { return a.Cedula === cedula && a.Activa === 'SI'; });
  const ultima = posts[posts.length - 1];
  const nivel = alertas.some(function (a) { return a.Nivel === 'No volver a contactar'; }) ? 'No volver a contactar'
    : (alertas.length ? 'Precaución' : '');
  actualizar('Candidatos', c._fila, {
    TotalPostulaciones: posts.length,
    EstadoActual: ultima ? ultima.Etapa : c.EstadoActual,
    AlertaActiva: nivel
  });
}

function armarFicha(c) {
  const cedula = c.Cedula;
  const posts = leerTodo('Postulaciones').filter(function (p) { return p.Cedula === cedula; }).reverse().map(limpiar);
  const alertas = leerTodo('Alertas').filter(function (a) { return a.Cedula === cedula; }).reverse().map(limpiar);
  const pruebas = leerTodo('Pruebas').filter(function (p) { return p.Cedula === cedula; }).reverse().map(limpiar);
  const entrevistas = leerTodo('Entrevistas').filter(function (x) { return x.Cedula === cedula; }).reverse().map(limpiar);
  const competencias = leerTodo('Competencias').filter(function (x) { return x.Cedula === cedula; }).map(limpiar);
  const rechazos = posts.filter(function (p) { return p.Etapa === 'Rechazado'; });
  const activas = alertas.filter(function (a) { return a.Activa === 'SI'; });
  let semaforo = 'verde', mensaje = 'Sin antecedentes negativos en la empresa.';
  if (activas.some(function (a) { return a.Nivel === 'No volver a contactar'; })) { semaforo = 'rojo'; mensaje = 'NO VOLVER A CONTACTAR. Revisa la alerta antes de continuar.'; }
  else if (activas.length) { semaforo = 'amarillo'; mensaje = 'Tiene una alerta de precaución activa.'; }
  else if (rechazos.length) { semaforo = 'amarillo'; mensaje = 'Fue rechazado anteriormente (' + rechazos.length + ' vez/veces). Revisa el motivo.'; }
  return { candidato: limpiar(c), postulaciones: posts, alertas: alertas, pruebas: pruebas, entrevistas: entrevistas, competencias: competencias,
    semaforo: semaforo, mensaje: mensaje, totalPostulaciones: posts.length, totalRechazos: rechazos.length };
}

function resumirPostulacion(p, c) {
  return { id: p.IdPostulacion, cedula: p.Cedula, nombre: c ? c.Nombres + ' ' + c.Apellidos : '', fecha: fechaTexto(p.Fecha),
    vacante: p.Vacante, etapa: p.Etapa, fuente: p.Fuente, marca: p.MarcaRevision, precal: p.Precalificacion, alerta: c ? c.AlertaActiva : '' };
}

function validarMotivo(texto) {
  const t = texto.toLowerCase();
  const hallado = TERMINOS_PROHIBIDOS.filter(function (w) { return t.indexOf(w) >= 0; });
  if (hallado.length) {
    throw new Error('El motivo parece incluir un criterio discriminatorio o un dato sensible (' + hallado[0] + '). ' +
      'Por ley (Ley 1581 de 2012 y Ley 1752 de 2015), los rechazos deben basarse solo en hechos objetivos del proceso. Redáctalo de nuevo.');
  }
}

// ───────────────────────────── Archivos (Drive) ─────────────────────────────

function guardarArchivo(cedula, archivo, prefijo) {
  if (!archivo || !archivo.base64) return '';
  const permitidos = ['application/pdf', 'image/jpeg', 'image/png', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
  if (permitidos.indexOf(archivo.tipo) < 0) throw new Error('Formato no permitido. Usa PDF, Word, JPG o PNG.');
  const bytes = Utilities.base64Decode(archivo.base64);
  if (bytes.length > MAX_ARCHIVO_MB * 1024 * 1024) throw new Error('El archivo supera ' + MAX_ARCHIVO_MB + ' MB.');
  const carpeta = carpetaCandidato(cedula);
  const nombre = prefijo + ' - ' + cedula + ' - ' + Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HHmm') + ' - ' +
    String(archivo.nombre || 'archivo').replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, '');
  const f = carpeta.createFile(Utilities.newBlob(bytes, archivo.tipo, nombre));
  return f.getUrl();
}

function carpetaCandidato(cedula) {
  const raizId = PropertiesService.getScriptProperties().getProperty('CARPETA_RAIZ');
  if (!raizId) throw new Error('Falta ejecutar setup().');
  const raiz = DriveApp.getFolderById(raizId);
  const it = raiz.getFoldersByName(cedula);
  const carpeta = it.hasNext() ? it.next() : raiz.createFolder(cedula);
  const c = buscarCandidato(cedula);
  if (c && !c.CarpetaDrive) actualizar('Candidatos', c._fila, { CarpetaDrive: carpeta.getUrl() });
  return carpeta;
}

// ───────────────────────────── Utilidades de datos ─────────────────────────────

function hoja(nombre) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
  if (!sh) throw new Error('No existe la hoja "' + nombre + '". Ejecuta setup().');
  return sh;
}

function leerTodo(nombre) {
  const sh = hoja(nombre);
  const n = sh.getLastRow();
  if (n < 2) return [];
  const enc = HOJAS[nombre];
  const valores = sh.getRange(2, 1, n - 1, enc.length).getValues();
  const out = [];
  valores.forEach(function (fila, i) {
    if (fila.every(function (v) { return v === '' || v === null; })) return;
    const o = { _fila: i + 2 };
    enc.forEach(function (col, j) {
      const v = fila[j];
      o[col] = v instanceof Date ? fechaTexto(v) : (COLUMNAS_TEXTO.indexOf(col) >= 0 ? String(v).trim() : v);
    });
    out.push(o);
  });
  return out;
}

function agregar(nombre, obj) {
  const enc = HOJAS[nombre];
  hoja(nombre).appendRow(enc.map(function (col) { return obj[col] !== undefined ? obj[col] : ''; }));
}

function actualizar(nombre, fila, cambios) {
  const sh = hoja(nombre);
  const enc = HOJAS[nombre];
  Object.keys(cambios).forEach(function (col) {
    const j = enc.indexOf(col);
    if (j >= 0) sh.getRange(fila, j + 1).setValue(cambios[col]);
  });
}

function buscarCandidato(cedula) {
  return leerTodo('Candidatos').filter(function (c) { return c.Cedula === cedula; })[0] || null;
}

function indexar(lista, campo) {
  const m = {};
  lista.forEach(function (x) { m[x[campo]] = x; });
  return m;
}

function limpiar(o) {
  const r = {};
  Object.keys(o).forEach(function (k) { if (k !== '_fila' && k !== 'Salt' && k !== 'Hash') r[k] = o[k]; });
  return r;
}

function normalizarCedula(v) {
  return String(v || '').toUpperCase().replace(/[\s.\-,]/g, '').replace(/[^0-9A-Z]/g, '');
}

function titulo(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/(^|\s)\S/g, function (l) { return l.toUpperCase(); });
}

function fechaTexto(d) {
  if (!(d instanceof Date)) return d ? String(d) : '';
  return Utilities.formatDate(d, ZONA, 'yyyy-MM-dd HH:mm');
}

function nuevoId(prefijo) {
  return prefijo + '-' + Utilities.formatDate(new Date(), ZONA, 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();
}

function bitacora(usuario, accion, cedula, detalle) {
  try { agregar('Bitacora', { Fecha: new Date(), Usuario: usuario, Accion: accion, Cedula: cedula || '', Detalle: detalle || '' }); } catch (e) { /* no bloquear */ }
}

function hashClave(clave, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + String(clave || ''), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function claveTemporal() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

function conSesion(token, roles, fn) {
  const raw = token ? CacheService.getScriptCache().get('ses_' + token) : null;
  if (!raw) throw new Error('SESION_EXPIRADA');
  const s = JSON.parse(raw);
  if (roles.indexOf(s.rol) < 0) throw new Error('Tu rol no tiene permiso para esta acción.');
  CacheService.getScriptCache().put('ses_' + token, raw, SESION_HORAS * 3600); // renovar
  return fn(s);
}
