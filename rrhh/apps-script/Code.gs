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
  modulos: { linkPublico: true, precalificacion: true, entrevistas: true, pruebas: true, alertas: true, liquidaciones: true, desempeno: false, nomina: true },
  // Áreas de la empresa y su periodicidad de pago.
  areasNomina: { 'Logística': 'Quincenal', 'Administración': 'Quincenal', 'Ventas': 'Mensual' },
  // Parámetros legales de nómina (Colombia 2026). Revísalos cada año en Configuración.
  parametrosNomina: {
    anio: 2026, smmlv: 1750905, auxilioTransporte: 249095, uvt: 52374, horasSemanales: 42,
    recargos: { HED: 25, HEN: 75, RN: 35, RDF: 90, HEDDF: 115, HENDF: 165, RNDF: 125 },
    saludEmpleado: 4, pensionEmpleado: 4, saludEmpleador: 8.5, pensionEmpleador: 12, caja: 4, icbf: 3, sena: 2,
    arl: { '1': 0.522, '2': 1.044, '3': 2.436, '4': 4.35, '5': 6.96 },
    exoneracionArt114: true, incapacidadGeneralPct: 66.67, redondearRetencionA: 1000, redondearValoresA: 100,
    deduccionesPropias: ['Libranza Seguros Bolívar', 'Libranza Cofrem', 'Libranza Seguro Exequial']
  }
};

let _config = null;
/** Configuración vigente: valores por defecto + lo guardado en la hoja "Configuracion". */
function config() {
  if (_config) return _config;
  const c = JSON.parse(JSON.stringify(CONFIG_DEFECTO));
  try {
    leerTodo('Configuracion').forEach(function (r) {
      if (!(r.Clave in c)) return;
      try {
        const v = JSON.parse(r.Valor);
        if (r.Clave === 'modulos') c.modulos = Object.assign(c.modulos, v);
        else if (r.Clave === 'parametrosNomina') c.parametrosNomina = Object.assign(c.parametrosNomina, v);
        else c[r.Clave] = v;
      } catch (e) { /* valor dañado: usa el defecto */ }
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
  Empleados: ['Cedula', 'TipoDocumento', 'Nombres', 'Apellidos', 'Cargo', 'Area', 'Periodicidad', 'TipoContrato', 'FechaIngreso',
    'FechaFinContrato', 'FechaRetiro', 'Estado', 'SalarioBase', 'SalarioIntegral', 'AuxilioTransporte', 'ClaseRiesgoARL', 'EPS', 'FondoPension',
    'FondoCesantias', 'CajaCompensacion', 'Banco', 'TipoCuenta', 'NumeroCuenta', 'Correo', 'Telefono', 'Dependientes', 'MedicinaPrepagada',
    'InteresesVivienda', 'AporteVoluntario', 'DiasVacacionesTomados', 'Actualizado', 'ActualizadoPor'],
  Periodos: ['IdPeriodo', 'Grupo', 'Anio', 'Mes', 'Numero', 'FechaInicio', 'FechaFin', 'Estado', 'Empleados', 'TotalDevengado',
    'TotalDeducciones', 'TotalNeto', 'TotalAportes', 'TotalProvisiones', 'LiquidadoPor', 'FechaLiquidacion', 'FechaPago'],
  Novedades: ['IdNovedad', 'IdPeriodo', 'Cedula', 'Tipo', 'Cantidad', 'Valor', 'Observacion', 'RegistradoPor', 'Fecha'],
  NominaDetalle: ['IdPeriodo', 'Cedula', 'Nombre', 'Area', 'Cargo', 'SalarioBase', 'DiasPeriodo', 'DiasTrabajados', 'Salario', 'AuxilioTransporte',
    'HorasExtrasRecargos', 'Comisiones', 'Vacaciones', 'Incapacidades', 'OtrosSalariales', 'NoSalariales', 'TotalDevengado', 'IBC', 'Salud',
    'Pension', 'FondoSolidaridad', 'RetencionFuente', 'OtrasDeducciones', 'TotalDeducciones', 'NetoPagar', 'SaludEmpleador', 'PensionEmpleador',
    'ARL', 'CajaCompensacion', 'ICBF', 'SENA', 'Prima', 'Cesantias', 'InteresesCesantias', 'ProvisionVacaciones', 'Detalle', 'Banco', 'TipoCuenta', 'NumeroCuenta'],
  Liquidaciones: ['IdLiquidacion', 'Cedula', 'Nombre', 'Cargo', 'Tipo', 'Periodo', 'FechaIngreso', 'FechaRetiro', 'MotivoRetiro',
    'SalarioBase', 'Valor', 'FechaLimitePago', 'Estado', 'FechaPago', 'ValorPagado', 'MedioPago', 'SoporteURL', 'Observaciones',
    'RegistradoPor', 'Actualizado', 'ActualizadoPor']
};

// Columnas que deben guardarse como texto (evita que Sheets borre ceros o convierta números).
const COLUMNAS_TEXTO = ['Cedula', 'Telefono', 'IdPostulacion', 'IdPrueba', 'IdAlerta', 'IdEntrevista', 'EventoId', 'IdLiquidacion', 'IdPeriodo', 'IdNovedad', 'NumeroCuenta', 'IdVacante', 'Usuario', 'Salt', 'Hash'];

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
    .addSeparator()
    .addItem('Dejar la plataforma en limpio (borrar todos los datos)', 'menuDejarEnLimpio')
    .addToUi();
}

/**
 * Borra todos los datos (candidatos, pruebas, entrevistas, nómina, liquidaciones, bitácora),
 * manda a la papelera de Drive las hojas de vida y soportes, y elimina las entrevistas del calendario.
 * Conserva usuarios, claves y configuración. Solo se ejecuta desde el menú del Sheet (dueño del archivo).
 */
function menuDejarEnLimpio() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Dejar la plataforma en limpio',
    'Se borrarán TODOS los candidatos, postulaciones, pruebas, entrevistas, alertas, empleados, nómina, ' +
    'liquidaciones y la bitácora. Las hojas de vida y soportes irán a la papelera de Drive y las entrevistas ' +
    'se quitarán del calendario.\n\nSe conservan los usuarios, sus claves y la configuración.\n\n' +
    'Esto NO se puede deshacer. Para confirmar escribe BORRAR:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  if (r.getResponseText().trim().toUpperCase() !== 'BORRAR') { ui.alert('No se borró nada (no escribiste BORRAR).'); return; }
  const v = ui.alert('Vacantes', '¿Borrar también las vacantes creadas?', ui.ButtonSet.YES_NO);
  const res = dejarEnLimpio(v === ui.Button.YES);
  ui.alert('Listo. La plataforma quedó en limpio.\n\n' + res.resumen);
}

function dejarEnLimpio(incluirVacantes) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // 1. Entrevistas del calendario (antes de borrar la hoja que guarda sus IDs)
    let eventos = 0;
    try {
      const cal = calendario();
      leerTodo('Entrevistas').forEach(function (e) {
        if (!e.EventoId) return;
        try { const ev = cal.getEventById(e.EventoId); if (ev) { ev.deleteEvent(); eventos++; } } catch (er) { /* ya no existe */ }
      });
    } catch (er) { /* sin calendario configurado */ }

    // 2. Archivos en Drive (hojas de vida y soportes) a la papelera
    let archivos = 0;
    const raizId = PropertiesService.getScriptProperties().getProperty('CARPETA_RAIZ');
    if (raizId) {
      const raiz = DriveApp.getFolderById(raizId);
      const fs = raiz.getFiles(); while (fs.hasNext()) { fs.next().setTrashed(true); archivos++; }
      const ds = raiz.getFolders(); while (ds.hasNext()) { ds.next().setTrashed(true); archivos++; }
    }

    // 3. Filas de datos (se conserva la fila de títulos)
    const conservar = ['Usuarios', 'Configuracion'].concat(incluirVacantes ? [] : ['Vacantes']);
    const hojas = [];
    Object.keys(HOJAS).forEach(function (nombre) {
      if (conservar.indexOf(nombre) >= 0) return;
      const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
      if (!sh) return;
      const n = sh.getLastRow();
      if (n >= 2) { sh.getRange(2, 1, n - 1, Math.max(sh.getLastColumn(), HOJAS[nombre].length)).clearContent(); hojas.push(nombre); }
    });
    bitacora('sistema', 'Plataforma dejada en limpio', '', 'Hojas: ' + hojas.join(', ') + ' · archivos: ' + archivos + ' · eventos: ' + eventos);
    return { hojas: hojas, archivos: archivos, eventos: eventos,
      resumen: 'Hojas vaciadas: ' + (hojas.join(', ') || 'ninguna') + '\nArchivos y carpetas a la papelera: ' + archivos + '\nEntrevistas quitadas del calendario: ' + eventos };
  } finally { lock.releaseLock(); }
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
    modulos: c.modulos, empresa: c.nombreEmpresa, ajustes: c, areasNomina: c.areasNomina, parametrosNomina: c.parametrosNomina, tiposNovedad: tiposNovedad(), terminosProhibidos: TERMINOS_PROHIBIDOS, tiposLiquidacion: c.tiposLiquidacion, mediosPago: c.mediosPago, etapasFijas: ETAPAS_INICIO.concat(ETAPAS_FIN),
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
      modulos: Object.keys(CONFIG_DEFECTO.modulos).reduce(function (m, k) { m[k] = !!(nueva.modulos || {})[k]; return m; }, {}),
      areasNomina: config().areasNomina, parametrosNomina: config().parametrosNomina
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
    const valor = numeroCO(d.Valor);
    if (!valor) throw new Error('Indica el valor a pagar.');
    if (!d.FechaLimitePago) throw new Error('Indica la fecha límite de pago.');
    const fila = { Cedula: cedula, Nombre: titulo(d.Nombre), Cargo: d.Cargo || '', Tipo: d.Tipo, Periodo: d.Periodo || '', FechaIngreso: d.FechaIngreso || '',
      FechaRetiro: d.FechaRetiro || '', MotivoRetiro: d.MotivoRetiro || '', SalarioBase: numeroCO(d.SalarioBase) || '',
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
    const monto = numeroCO(pago.valor);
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

// ───────────────────────────── NÓMINA ─────────────────────────────
// Cálculos según la legislación colombiana con base de 30 días por mes. Los porcentajes y valores salen de
// config().parametrosNomina, editables por el Jefe de RR.HH. Validar con el contador antes del primer pago.

const TIPOS_NOVEDAD = {
  HED: { n: 'Hora extra diurna', u: 'horas', g: 'horas' }, HEN: { n: 'Hora extra nocturna', u: 'horas', g: 'horas' },
  HEDDF: { n: 'Hora extra diurna dominical/festiva', u: 'horas', g: 'horas' }, HENDF: { n: 'Hora extra nocturna dominical/festiva', u: 'horas', g: 'horas' },
  RN: { n: 'Recargo nocturno (7 p. m. a 6 a. m.)', u: 'horas', g: 'horas' }, RDF: { n: 'Recargo dominical/festivo', u: 'horas', g: 'horas' },
  RNDF: { n: 'Recargo nocturno dominical/festivo', u: 'horas', g: 'horas' },
  INC_EG: { n: 'Incapacidad enfermedad general', u: 'días', g: 'dias' }, INC_AT: { n: 'Incapacidad accidente o enfermedad laboral', u: 'días', g: 'dias' },
  LIC_REM: { n: 'Licencia remunerada (luto, calamidad, maternidad/paternidad)', u: 'días', g: 'dias' },
  LIC_NR: { n: 'Licencia no remunerada', u: 'días', g: 'dias' }, AUSENCIA: { n: 'Ausencia injustificada / suspensión', u: 'días', g: 'dias' },
  VACACIONES: { n: 'Vacaciones disfrutadas (días del periodo)', u: 'días', g: 'dias' },
  COMISION: { n: 'Comisiones (salarial)', u: '$', g: 'valor' }, BONO_SAL: { n: 'Bonificación salarial', u: '$', g: 'valor' },
  BONO_NS: { n: 'Bonificación no salarial', u: '$', g: 'valor' }, AUX_NS: { n: 'Auxilio no salarial (alimentación, rodamiento…)', u: '$', g: 'valor' },
  PRESTAMO: { n: 'Préstamos, facturas y otros descuentos', u: '$', g: 'valor', d: true }, LIBRANZA: { n: 'Otra libranza', u: '$', g: 'valor', d: true },
  EMBARGO: { n: 'Embargo judicial', u: '$', g: 'valor', d: true }, OTRA_DED: { n: 'Otra deducción', u: '$', g: 'valor', d: true }
};

/** Código estable para una deducción propia de la empresa (ej.: "Libranza Cofrem" → D_LIBRANZA_COFREM). */
function codigoDeduccion(nombre) {
  return 'D_' + String(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** Tipos de novedad: los fijos más las deducciones propias configuradas (libranzas, seguros, fondos…). */
function tiposNovedad() {
  const t = JSON.parse(JSON.stringify(TIPOS_NOVEDAD));
  (pn().deduccionesPropias || []).forEach(function (nombre, i) {
    if (String(nombre).trim()) t[codigoDeduccion(nombre)] = { n: String(nombre).trim(), u: '$', g: 'valor', d: true, propia: i + 1 };
  });
  return t;
}

/** Redondeo de los valores calculados (sueldo, auxilio, horas, aportes) al múltiplo configurado, ej. 100. */
function redondearNomina(v) {
  const paso = Number(pn().redondearValoresA) || 1;
  return Math.round((Number(v) || 0) / paso) * paso;
}

function pn() { return config().parametrosNomina; }

/** Convierte "1.250.000", "$ 1,250,000", "7,5" o "7.5" a número. */
function numeroCO(v) {
  if (typeof v === 'number') return v;
  let t = String(v || '').replace(/[^\d.,-]/g, '');
  if (!t) return 0;
  const p = t.lastIndexOf('.'), c = t.lastIndexOf(',');
  if (p >= 0 && c >= 0) t = p > c ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  else if (c >= 0) t = /,\d{3}$/.test(t) && t.split(',').length > 1 && !/,\d{1,2}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (p >= 0 && /\.\d{3}$/.test(t)) t = t.replace(/\./g, '');
  return Number(t) || 0;
}
function redondear(v) { return Math.round(Number(v) || 0); }

/** Día en base 360 (cada mes de 30 días). */
function dia30(fechaTxt) {
  const f = String(fechaTxt).slice(0, 10).split('-').map(Number);
  const ultimoFeb = f[1] === 2 && f[2] >= 28 && new Date(f[0], 2, 0).getDate() === f[2];
  return { y: f[0], m: f[1], d: ultimoFeb ? 30 : Math.min(f[2], 30) };
}
function dias360(desde, hasta) {
  const a = dia30(desde), b = dia30(hasta);
  return Math.max(0, (b.y - a.y) * 360 + (b.m - a.m) * 30 + (b.d - a.d) + 1);
}

function idPeriodo(grupo, anio, mes, numero) {
  return grupo === 'Mensual' ? 'M-' + anio + '-' + ('0' + mes).slice(-2) : 'Q-' + anio + '-' + ('0' + mes).slice(-2) + '-' + numero;
}

function rangoPeriodo(grupo, anio, mes, numero) {
  const ultimo = new Date(anio, mes, 0).getDate();
  const mm = ('0' + mes).slice(-2);
  if (grupo === 'Mensual') return { ini: anio + '-' + mm + '-01', fin: anio + '-' + mm + '-' + ultimo, dIni: 1, dFin: 30 };
  return Number(numero) === 1 ? { ini: anio + '-' + mm + '-01', fin: anio + '-' + mm + '-15', dIni: 1, dFin: 15 }
    : { ini: anio + '-' + mm + '-16', fin: anio + '-' + mm + '-' + ultimo, dIni: 16, dFin: 30 };
}

// ─── Empleados ───

function listarEmpleados(token) {
  return conSesion(token, TODOS, function () {
    exigirModulo('nomina', 'Nómina');
    return leerTodo('Empleados').map(limpiar);
  });
}

function guardarEmpleado(token, e) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('nomina', 'Nómina');
    const r = guardarEmpleadoInterno(e, s);
    bitacora(s.usuario, (r.nuevo ? 'Creó' : 'Editó') + ' empleado', r.cedula, '');
    return leerTodo('Empleados').map(limpiar);
  });
}

function guardarEmpleadoInterno(e, s) {
  const cedula = normalizarCedula(e.Cedula);
  if (!cedula) throw new Error('Documento obligatorio.');
  if (!String(e.Nombres || '').trim()) throw new Error('Nombre obligatorio (fila ' + (e._fila || '') + ').');
  const salario = numeroCO(e.SalarioBase);
  if (!salario) throw new Error('Salario base obligatorio para ' + cedula + '.');
  const area = String(e.Area || '').trim();
  const areas = config().areasNomina;
  const integral = esAfirmativo(e.SalarioIntegral) || e.SalarioIntegral === 'SI';
  const p = pn();
  if (salario < p.smmlv && !/aprendiz/i.test(e.TipoContrato || '')) throw new Error('El salario de ' + cedula + ' es menor al salario mínimo vigente.');
  if (integral && salario < p.smmlv * 13) throw new Error('El salario integral de ' + cedula + ' debe ser al menos 13 salarios mínimos (10 + 30% de factor prestacional).');
  const fila = {
    Cedula: cedula, TipoDocumento: e.TipoDocumento || 'CC', Nombres: titulo(e.Nombres), Apellidos: titulo(e.Apellidos || ''), Cargo: e.Cargo || '',
    Area: area, Periodicidad: e.Periodicidad || areas[area] || 'Mensual', TipoContrato: e.TipoContrato || 'Término indefinido',
    FechaIngreso: fechaImportada(e.FechaIngreso) || '', FechaFinContrato: fechaImportada(e.FechaFinContrato) || '', FechaRetiro: fechaImportada(e.FechaRetiro) || '',
    Estado: e.Estado || (e.FechaRetiro ? 'Retirado' : 'Activo'), SalarioBase: salario, SalarioIntegral: integral ? 'SI' : 'NO',
    AuxilioTransporte: e.AuxilioTransporte === 'No' ? 'No' : 'Automático', ClaseRiesgoARL: String(e.ClaseRiesgoARL || '1').replace(/\D/g, '') || '1',
    EPS: e.EPS || '', FondoPension: e.FondoPension || '', FondoCesantias: e.FondoCesantias || '', CajaCompensacion: e.CajaCompensacion || '',
    Banco: e.Banco || '', TipoCuenta: e.TipoCuenta || '', NumeroCuenta: String(e.NumeroCuenta || '').replace(/\s/g, ''), Correo: e.Correo || '',
    Telefono: String(e.Telefono || '').replace(/[^\d+]/g, ''), Dependientes: esAfirmativo(e.Dependientes) || e.Dependientes === 'SI' ? 'SI' : 'NO',
    MedicinaPrepagada: numeroCO(e.MedicinaPrepagada) || '', InteresesVivienda: numeroCO(e.InteresesVivienda) || '', AporteVoluntario: numeroCO(e.AporteVoluntario) || '',
    DiasVacacionesTomados: Number(e.DiasVacacionesTomados) || 0, Actualizado: new Date(), ActualizadoPor: s.usuario
  };
  if (!fila.FechaIngreso) throw new Error('Fecha de ingreso obligatoria para ' + cedula + '.');
  const ex = leerTodo('Empleados').filter(function (x) { return x.Cedula === cedula; })[0];
  if (ex) actualizar('Empleados', ex._fila, fila); else agregar('Empleados', fila);
  return { cedula: cedula, nuevo: !ex };
}

function importarEmpleados(token, filas) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('nomina', 'Nómina');
    const res = { ok: 0, errores: [] };
    (filas || []).slice(0, 500).forEach(function (f) {
      try { guardarEmpleadoInterno(f, s); res.ok++; } catch (e) { res.errores.push({ fila: f._fila, error: e.message }); }
    });
    bitacora(s.usuario, 'Importó empleados', '', res.ok + ' ok, ' + res.errores.length + ' errores');
    return res;
  });
}

/** Datos del candidato aprobado para precargar el formulario de empleado. */
function empleadoDesdeCandidato(token, cedula) {
  return conSesion(token, TODOS, function () {
    const c = buscarCandidato(normalizarCedula(cedula));
    if (!c) throw new Error('Candidato no encontrado.');
    const ultima = leerTodo('Postulaciones').filter(function (p) { return p.Cedula === c.Cedula; }).pop();
    return { Cedula: c.Cedula, TipoDocumento: c.TipoDocumento, Nombres: c.Nombres, Apellidos: c.Apellidos, Correo: c.Correo, Telefono: c.Telefono,
      Cargo: ultima ? ultima.Vacante : '', FechaIngreso: hoyTexto() };
  });
}

// ─── Periodos y novedades ───

function listarPeriodos(token) {
  return conSesion(token, TODOS, function () {
    exigirModulo('nomina', 'Nómina');
    return leerTodo('Periodos').map(limpiar).sort(function (a, b) { return String(a.FechaInicio) < String(b.FechaInicio) ? 1 : -1; });
  });
}

function crearPeriodo(token, grupo, anio, mes, numero) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('nomina', 'Nómina');
    if (['Quincenal', 'Mensual'].indexOf(grupo) < 0) throw new Error('Grupo no válido.');
    anio = Number(anio); mes = Number(mes); numero = grupo === 'Mensual' ? 0 : Number(numero);
    if (!anio || mes < 1 || mes > 12 || (grupo === 'Quincenal' && [1, 2].indexOf(numero) < 0)) throw new Error('Periodo no válido.');
    const id = idPeriodo(grupo, anio, mes, numero);
    if (leerTodo('Periodos').some(function (p) { return p.IdPeriodo === id; })) throw new Error('El periodo ' + id + ' ya existe.');
    const r = rangoPeriodo(grupo, anio, mes, numero);
    agregar('Periodos', { IdPeriodo: id, Grupo: grupo, Anio: anio, Mes: mes, Numero: numero, FechaInicio: r.ini, FechaFin: r.fin, Estado: 'Borrador' });
    bitacora(s.usuario, 'Creó periodo de nómina', '', id);
    return id;
  });
}

function periodoPorId(id) {
  const p = leerTodo('Periodos').filter(function (x) { return x.IdPeriodo === id; })[0];
  if (!p) throw new Error('Periodo no encontrado.');
  return p;
}

function empleadosDelPeriodo(p) {
  const fin = String(p.FechaFin).slice(0, 10), ini = String(p.FechaInicio).slice(0, 10);
  return leerTodo('Empleados').filter(function (e) {
    return e.Periodicidad === p.Grupo && String(e.FechaIngreso).slice(0, 10) <= fin && (!e.FechaRetiro || String(e.FechaRetiro).slice(0, 10) >= ini);
  });
}

function obtenerPeriodo(token, id) {
  return conSesion(token, TODOS, function () {
    exigirModulo('nomina', 'Nómina');
    const p = periodoPorId(id);
    return { periodo: limpiar(p), empleados: empleadosDelPeriodo(p).map(limpiar),
      novedades: leerTodo('Novedades').filter(function (n) { return n.IdPeriodo === id; }).map(limpiar),
      detalle: leerTodo('NominaDetalle').filter(function (d) { return d.IdPeriodo === id; }).map(limpiar) };
  });
}

function exigirBorrador(p) { if (p.Estado === 'Pagado') throw new Error('El periodo ya está pagado; el Jefe de RR.HH. debe reabrirlo para hacer cambios.'); }

function guardarNovedad(token, id, n) {
  return conSesion(token, TODOS, function (s) {
    const p = periodoPorId(id); exigirBorrador(p);
    const TIPOS = tiposNovedad();
    if (!TIPOS[n.Tipo]) throw new Error('Tipo de novedad no válido.');
    const ced = normalizarCedula(n.Cedula);
    if (!leerTodo('Empleados').some(function (e) { return e.Cedula === ced; })) throw new Error('El documento ' + ced + ' no está en Empleados.');
    const t = TIPOS[n.Tipo];
    const cantidad = numeroCO(n.Cantidad), valor = numeroCO(n.Valor);
    if (t.g !== 'valor' && !cantidad) throw new Error('Indica la cantidad de ' + t.u + '.');
    if (t.g === 'valor' && !valor) throw new Error('Indica el valor.');
    agregar('Novedades', { IdNovedad: nuevoId('NOV'), IdPeriodo: id, Cedula: ced, Tipo: n.Tipo, Cantidad: t.g === 'valor' ? '' : cantidad, Valor: t.g === 'valor' ? valor : '',
      Observacion: n.Observacion || '', RegistradoPor: s.usuario, Fecha: new Date() });
    if (p.Estado === 'Liquidado') actualizar('Periodos', p._fila, { Estado: 'Borrador' });
    return true;
  });
}

function eliminarNovedad(token, idNovedad) {
  return conSesion(token, TODOS, function (s) {
    const n = leerTodo('Novedades').filter(function (x) { return x.IdNovedad === idNovedad; })[0];
    if (!n) throw new Error('Novedad no encontrada.');
    const p = periodoPorId(n.IdPeriodo); exigirBorrador(p);
    hoja('Novedades').deleteRow(n._fila);
    if (p.Estado === 'Liquidado') actualizar('Periodos', p._fila, { Estado: 'Borrador' });
    return true;
  });
}

/** Carga masiva de novedades (horas extra, comisiones, incapacidades…) desde Excel. */
function importarNovedades(token, id, filas) {
  return conSesion(token, TODOS, function (s) {
    const p = periodoPorId(id); exigirBorrador(p);
    const emp = indexar(leerTodo('Empleados'), 'Cedula');
    const nuevas = [], errores = [], TIPOS = tiposNovedad();
    (filas || []).forEach(function (f) {
      const ced = normalizarCedula(f.cedula);
      if (!emp[ced]) { errores.push({ fila: f._fila, error: 'Documento ' + (ced || '(vacío)') + ' no está en Empleados' }); return; }
      Object.keys(TIPOS).forEach(function (tipo) {
        if (f[tipo] === undefined || f[tipo] === '') return;
        const t = TIPOS[tipo], num = numeroCO(f[tipo]);
        if (!num) return;
        nuevas.push({ IdNovedad: nuevoId('NOV'), IdPeriodo: id, Cedula: ced, Tipo: tipo, Cantidad: t.g === 'valor' ? '' : num, Valor: t.g === 'valor' ? num : '',
          Observacion: 'Importado', RegistradoPor: s.usuario, Fecha: new Date() });
      });
    });
    agregarVarios('Novedades', nuevas);
    if (p.Estado === 'Liquidado') actualizar('Periodos', p._fila, { Estado: 'Borrador' });
    bitacora(s.usuario, 'Importó novedades', '', id + ': ' + nuevas.length);
    return { novedades: nuevas.length, errores: errores };
  });
}

// ─── Liquidación del periodo ───

function liquidarPeriodo(token, id) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('nomina', 'Nómina');
    const lock = LockService.getScriptLock(); lock.waitLock(30000);
    try {
      const p = periodoPorId(id); exigirBorrador(p);
      const empleados = empleadosDelPeriodo(p);
      if (!empleados.length) throw new Error('No hay empleados activos con periodicidad ' + p.Grupo + ' en este periodo.');
      const novs = leerTodo('Novedades').filter(function (n) { return n.IdPeriodo === id; });
      // Para la retención en la fuente de la 2.ª quincena se suma lo pagado en la 1.ª quincena del mes.
      const previo = {};
      if (p.Grupo === 'Quincenal' && Number(p.Numero) === 2) {
        leerTodo('NominaDetalle').filter(function (d) { return d.IdPeriodo === idPeriodo('Quincenal', p.Anio, p.Mes, 1); })
          .forEach(function (d) { previo[d.Cedula] = d; });
      }
      const filas = empleados.map(function (e) {
        return calcularNominaEmpleado(e, p, novs.filter(function (n) { return n.Cedula === e.Cedula; }), previo[e.Cedula]);
      });
      borrarFilasDonde('NominaDetalle', 'IdPeriodo', id);
      agregarVarios('NominaDetalle', filas);
      const sum = function (k) { return filas.reduce(function (t, f) { return t + (Number(f[k]) || 0); }, 0); };
      actualizar('Periodos', p._fila, { Estado: 'Liquidado', Empleados: filas.length, TotalDevengado: sum('TotalDevengado'), TotalDeducciones: sum('TotalDeducciones'),
        TotalNeto: sum('NetoPagar'), TotalAportes: ['SaludEmpleador', 'PensionEmpleador', 'ARL', 'CajaCompensacion', 'ICBF', 'SENA'].reduce(function (t, k) { return t + sum(k); }, 0),
        TotalProvisiones: ['Prima', 'Cesantias', 'InteresesCesantias', 'ProvisionVacaciones'].reduce(function (t, k) { return t + sum(k); }, 0),
        LiquidadoPor: s.usuario, FechaLiquidacion: new Date() });
      bitacora(s.usuario, 'Liquidó nómina', '', id + ' · ' + filas.length + ' empleados · neto ' + sum('NetoPagar'));
      return true;
    } finally { lock.releaseLock(); }
  });
}

function calcularNominaEmpleado(e, p, novs, previo) {
  const P = pn(), smmlv = P.smmlv, R = P.recargos, RD = redondearNomina, TIPOS = tiposNovedad();
  const r = rangoPeriodo(p.Grupo, p.Anio, p.Mes, p.Numero);
  const diasGrupo = r.dFin - r.dIni + 1;
  // Días del periodo dentro del contrato (ingreso o retiro a mitad de periodo).
  const ing = dia30(e.FechaIngreso), mesP = Number(p.Mes), anioP = Number(p.Anio);
  let dIni = r.dIni, dFin = r.dFin;
  if (ing.y === anioP && ing.m === mesP) dIni = Math.max(dIni, ing.d);
  if (e.FechaRetiro) { const ret = dia30(e.FechaRetiro); if (ret.y === anioP && ret.m === mesP) dFin = Math.min(dFin, ret.d); }
  const diasContrato = Math.max(0, dFin - dIni + 1);

  const cant = function (t) { return novs.filter(function (n) { return n.Tipo === t; }).reduce(function (a, n) { return a + (Number(n.Cantidad) || 0); }, 0); };
  const val = function (t) { return novs.filter(function (n) { return n.Tipo === t; }).reduce(function (a, n) { return a + (Number(n.Valor) || 0); }, 0); };
  const incEG = cant('INC_EG'), incAT = cant('INC_AT'), licRem = cant('LIC_REM'), licNR = cant('LIC_NR'), aus = cant('AUSENCIA'), vac = cant('VACACIONES');
  const diasTrabajados = Math.max(0, diasContrato - incEG - incAT - licNR - aus - vac);   // incluye licencia remunerada
  const salarioBase = Number(e.SalarioBase), integral = e.SalarioIntegral === 'SI';
  const diario = salarioBase / 30;

  const salario = diario * diasTrabajados;
  const vacaciones = diario * vac;
  const incapacidades = Math.max(diario * P.incapacidadGeneralPct / 100, smmlv / 30) * incEG + diario * incAT;
  const valorHora = salarioBase / (P.horasSemanales / 6 * 30);
  const detalleHoras = {};
  let horas = 0;
  const horasCant = {};
  ['HED', 'HEN', 'HEDDF', 'HENDF'].forEach(function (t) { const h = cant(t); if (h) { const v = RD(valorHora * h * (1 + R[t] / 100)); detalleHoras[t] = v; horasCant[t] = h; horas += v; } });
  ['RN', 'RDF', 'RNDF'].forEach(function (t) { const h = cant(t); if (h) { const v = RD(valorHora * h * R[t] / 100); detalleHoras[t] = v; horasCant[t] = h; horas += v; } });
  const comisiones = val('COMISION'), bonoSal = val('BONO_SAL');
  const noSalariales = val('BONO_NS') + val('AUX_NS');
  const aplicaAux = !integral && e.AuxilioTransporte !== 'No' && salarioBase <= 2 * smmlv;
  const auxilio = aplicaAux ? P.auxilioTransporte / 30 * Math.max(0, diasTrabajados - licRem) : 0;

  const salariales = salario + vacaciones + incapacidades + horas + comisiones + bonoSal;
  const totalDevengado = salariales + auxilio + noSalariales;

  // IBC: salario integral al 70 %; pagos no salariales por encima del 40 % del total suman (Ley 1393 de 2010, art. 30).
  let ibc = integral ? salariales * 0.7 : salariales;
  const exceso40 = Math.max(0, noSalariales - 0.4 * (salariales + noSalariales));
  ibc += exceso40;
  const diasCotizacion = Math.max(0, diasContrato - licNR - aus);
  ibc = Math.min(Math.max(ibc, smmlv / 30 * diasCotizacion), 25 * smmlv / 30 * diasCotizacion);
  ibc = Math.ceil(ibc);
  const ibcMensual = diasGrupo ? ibc * 30 / diasGrupo : ibc;

  const salud = ibc * P.saludEmpleado / 100, pension = ibc * P.pensionEmpleado / 100;
  const tsmlv = ibcMensual / smmlv;
  const fspPct = tsmlv < 4 ? 0 : tsmlv < 16 ? 1 : tsmlv < 17 ? 1.2 : tsmlv < 18 ? 1.4 : tsmlv < 19 ? 1.6 : tsmlv < 20 ? 1.8 : 2;
  const fsp = ibc * fspPct / 100;

  // Retención en la fuente (procedimiento 1). En quincenal se calcula en la 2.ª quincena con el total del mes.
  let retencion = 0, detalleRet = '';
  const calcularRet = p.Grupo === 'Mensual' || Number(p.Numero) === 2;
  if (calcularRet) {
    const ingresos = salariales + noSalariales + (previo ? Number(previo.TotalDevengado) - Number(previo.AuxilioTransporte) : 0);
    const aportes = salud + pension + fsp + (previo ? Number(previo.Salud) + Number(previo.Pension) + Number(previo.FondoSolidaridad) : 0);
    const rr = retencionProcedimiento1(ingresos, aportes, e, P);
    retencion = Math.max(0, rr.valor - (previo ? Number(previo.RetencionFuente) || 0 : 0));
    detalleRet = rr.detalle;
  }
  const dedDetalle = {};
  Object.keys(TIPOS).forEach(function (t) { if (TIPOS[t].d) { const v = val(t); if (v) dedDetalle[t] = v; } });
  const otrasDed = Object.keys(dedDetalle).reduce(function (a, t) { return a + dedDetalle[t]; }, 0);
  const totalDed = salud + pension + fsp + retencion + otrasDed;

  // Aportes del empleador
  const exonerado = P.exoneracionArt114 && !integral && ibcMensual < 10 * smmlv;
  const ibcArl = Math.max(0, ibc - (incapacidades + vacaciones) * (integral ? 0.7 : 1));
  const aportes = {
    SaludEmpleador: exonerado ? 0 : ibc * P.saludEmpleador / 100, PensionEmpleador: ibc * P.pensionEmpleador / 100,
    ARL: ibcArl * (P.arl[String(e.ClaseRiesgoARL || '1')] || P.arl['1']) / 100,
    CajaCompensacion: (integral ? salariales * 0.7 : salariales) * P.caja / 100,
    ICBF: exonerado ? 0 : ibc * P.icbf / 100, SENA: exonerado ? 0 : ibc * P.sena / 100
  };
  // Provisiones de prestaciones sociales (el salario integral solo provisiona vacaciones).
  const basePrest = salariales + auxilio;
  const prov = {
    Prima: integral ? 0 : basePrest * 8.33 / 100, Cesantias: integral ? 0 : basePrest * 8.33 / 100,
    InteresesCesantias: integral ? 0 : basePrest * 8.33 / 100 * 0.12, ProvisionVacaciones: (salarioBase / 30 * diasContrato) * 4.17 / 100
  };
  const detalle = { valorHora: Math.round(valorHora), horas: detalleHoras, horasCant: horasCant, novedadesDias: { incEG: incEG, incAT: incAT, licRem: licRem, licNR: licNR, aus: aus, vac: vac },
    noSalariales: { BONO_NS: val('BONO_NS'), AUX_NS: val('AUX_NS') }, deducciones: dedDetalle,
    fspPct: fspPct, exonerado: exonerado, exceso40: Math.round(exceso40), retencion: detalleRet, diasContrato: diasContrato };
  const fila = {
    IdPeriodo: p.IdPeriodo, Cedula: e.Cedula, Nombre: e.Nombres + ' ' + e.Apellidos, Area: e.Area, Cargo: e.Cargo, SalarioBase: salarioBase,
    DiasPeriodo: diasContrato, DiasTrabajados: diasTrabajados, Salario: salario, AuxilioTransporte: auxilio, HorasExtrasRecargos: horas, Comisiones: comisiones,
    Vacaciones: vacaciones, Incapacidades: incapacidades, OtrosSalariales: bonoSal, NoSalariales: noSalariales, TotalDevengado: totalDevengado, IBC: ibc,
    Salud: salud, Pension: pension, FondoSolidaridad: fsp, RetencionFuente: retencion, OtrasDeducciones: otrasDed, TotalDeducciones: totalDed,
    NetoPagar: totalDevengado - totalDed, Detalle: JSON.stringify(detalle), Banco: e.Banco, TipoCuenta: e.TipoCuenta, NumeroCuenta: e.NumeroCuenta
  };
  Object.keys(aportes).forEach(function (k) { fila[k] = aportes[k]; });
  Object.keys(prov).forEach(function (k) { fila[k] = prov[k]; });
  // Valores calculados: redondeo de la empresa (por defecto a la centena). Lo digitado (comisiones, descuentos) queda exacto.
  ['Salario', 'AuxilioTransporte', 'Vacaciones', 'Incapacidades', 'Salud', 'Pension', 'FondoSolidaridad'].forEach(function (k) { fila[k] = RD(fila[k]); });
  ['HorasExtrasRecargos', 'Comisiones', 'OtrosSalariales', 'NoSalariales', 'OtrasDeducciones', 'SaludEmpleador', 'PensionEmpleador', 'ARL', 'CajaCompensacion', 'ICBF', 'SENA', 'Prima', 'Cesantias',
    'InteresesCesantias', 'ProvisionVacaciones'].forEach(function (k) { fila[k] = redondear(fila[k]); });
  fila.TotalDevengado = fila.Salario + fila.AuxilioTransporte + fila.HorasExtrasRecargos + fila.Comisiones + fila.Vacaciones + fila.Incapacidades + fila.OtrosSalariales + fila.NoSalariales;
  fila.TotalDeducciones = fila.Salud + fila.Pension + fila.FondoSolidaridad + fila.RetencionFuente + fila.OtrasDeducciones;
  fila.NetoPagar = fila.TotalDevengado - fila.TotalDeducciones;
  return fila;
}

/** Retención en la fuente, procedimiento 1 (art. 383 E.T.), valores mensuales. Estimado: validar con el contador. */
function retencionProcedimiento1(ingresos, aportesObligatorios, e, P) {
  const uvt = P.uvt;
  const sub1 = Math.max(0, ingresos - aportesObligatorios);
  const dep = e.Dependientes === 'SI' ? Math.min(0.1 * ingresos, 32 * uvt) : 0;
  const prep = Math.min(Number(e.MedicinaPrepagada) || 0, 16 * uvt);
  const viv = Math.min(Number(e.InteresesVivienda) || 0, 100 * uvt);
  const vol = Math.min(Number(e.AporteVoluntario) || 0, 0.3 * ingresos);
  const deducciones = dep + prep + viv, exentas = vol;
  const exenta25 = Math.min(0.25 * Math.max(0, sub1 - deducciones - exentas), 790 * uvt / 12);
  const beneficios = Math.min(deducciones + exentas + exenta25, 0.4 * sub1, 1340 * uvt / 12);
  const base = Math.max(0, sub1 - beneficios), b = base / uvt;
  let impUvt = 0;
  if (b > 2300) impUvt = (b - 2300) * 0.39 + 770;
  else if (b > 945) impUvt = (b - 945) * 0.37 + 268;
  else if (b > 640) impUvt = (b - 640) * 0.35 + 162;
  else if (b > 360) impUvt = (b - 360) * 0.33 + 69;
  else if (b > 150) impUvt = (b - 150) * 0.28 + 10;
  else if (b > 95) impUvt = (b - 95) * 0.19;
  const redo = Number(P.redondearRetencionA) || 1;
  const valor = Math.round(impUvt * uvt / redo) * redo;
  return { valor: valor, detalle: 'Base gravable ' + Math.round(base) + ' (' + b.toFixed(1) + ' UVT)' + (valor ? '' : ' · por debajo de 95 UVT, sin retención') };
}

function cambiarEstadoPeriodo(token, id, estado, fechaPago) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    const p = periodoPorId(id);
    if (estado === 'Pagado') {
      if (p.Estado !== 'Liquidado') throw new Error('Primero liquida el periodo.');
      actualizar('Periodos', p._fila, { Estado: 'Pagado', FechaPago: fechaPago || hoyTexto() });
    } else if (estado === 'Borrador') actualizar('Periodos', p._fila, { Estado: 'Borrador', FechaPago: '' });
    else throw new Error('Estado no válido.');
    bitacora(s.usuario, 'Periodo ' + id + ' → ' + estado, '', '');
    return true;
  });
}

// ─── Liquidación definitiva de contrato ───

function calcularLiquidacionDefinitiva(token, cedula, d) {
  return conSesion(token, TODOS, function () { return liquidacionDefinitiva(normalizarCedula(cedula), d); });
}

function liquidacionDefinitiva(cedula, d) {
  const e = leerTodo('Empleados').filter(function (x) { return x.Cedula === cedula; })[0];
  if (!e) throw new Error('Empleado no encontrado.');
  const P = pn();
  const retiro = fechaImportada(d.fechaRetiro);
  if (!retiro) throw new Error('Indica la fecha de retiro.');
  const ingreso = String(e.FechaIngreso).slice(0, 10);
  if (retiro < ingreso) throw new Error('La fecha de retiro es anterior al ingreso.');
  const integral = e.SalarioIntegral === 'SI';
  const salario = numeroCO(d.salarioBase) || Number(e.SalarioBase);
  // Promedio de lo variable (comisiones, horas extra) de los últimos 12 meses de nómina liquidada.
  const anioAtras = (Number(retiro.slice(0, 4)) - 1) + retiro.slice(4);
  const det = leerTodo('NominaDetalle').filter(function (x) { return x.Cedula === cedula; });
  const periodos = indexar(leerTodo('Periodos'), 'IdPeriodo');
  const ult = det.filter(function (x) { const pp = periodos[x.IdPeriodo]; return pp && String(pp.FechaInicio).slice(0, 10) >= anioAtras; });
  const diasVar = ult.reduce(function (t, x) { return t + (Number(x.DiasPeriodo) || 0); }, 0);
  const variable = ult.reduce(function (t, x) { return t + (Number(x.Comisiones) || 0) + (Number(x.HorasExtrasRecargos) || 0) + (Number(x.OtrosSalariales) || 0); }, 0);
  const promedioVariable = d.promedioVariable !== undefined && d.promedioVariable !== '' ? numeroCO(d.promedioVariable) : (diasVar ? variable / diasVar * 30 : 0);
  // Vacaciones (art. 192 CST): se excluyen las horas extra y el trabajo en dominicales y festivos; sí cuentan comisiones y recargo nocturno ordinario.
  const variableVac = ult.reduce(function (t, x) {
    let dt = {}; try { dt = JSON.parse(x.Detalle || '{}'); } catch (er) { /* sin detalle */ }
    return t + (Number(x.Comisiones) || 0) + (Number(x.OtrosSalariales) || 0) + (Number((dt.horas || {}).RN) || 0);
  }, 0);
  const promedioVac = d.promedioVariable !== undefined && d.promedioVariable !== '' ? numeroCO(d.promedioVariable) : (diasVar ? variableVac / diasVar * 30 : 0);
  const aux = !integral && e.AuxilioTransporte !== 'No' && salario <= 2 * P.smmlv ? P.auxilioTransporte : 0;
  const basePrest = salario + promedioVariable + aux;

  const anioRet = retiro.slice(0, 4);
  const maxF = function (a, b) { return a > b ? a : b; };
  const iniCes = fechaImportada(d.inicioCesantias) || maxF(anioRet + '-01-01', ingreso);
  const iniPrima = fechaImportada(d.inicioPrima) || maxF(anioRet + (Number(retiro.slice(5, 7)) <= 6 ? '-01-01' : '-07-01'), ingreso);
  const diasCes = dias360(iniCes, retiro), diasPrima = dias360(iniPrima, retiro), diasTotal = dias360(ingreso, retiro);
  const diasNoRem = Number(d.diasNoRemunerados) || 0;
  const conceptos = [];
  if (!integral) {
    const ces = basePrest * Math.max(0, diasCes - diasNoRem) / 360;
    conceptos.push({ c: 'Cesantías', base: basePrest, dias: diasCes - diasNoRem, valor: ces });
    conceptos.push({ c: 'Intereses sobre cesantías (12 % anual)', base: ces, dias: diasCes - diasNoRem, valor: ces * (diasCes - diasNoRem) * 0.12 / 360 });
    conceptos.push({ c: 'Prima de servicios', base: basePrest, dias: diasPrima, valor: basePrest * diasPrima / 360 });
  }
  const diasVacCausados = diasTotal * 15 / 360;
  const tomados = d.diasVacacionesTomados !== undefined && d.diasVacacionesTomados !== '' ? Number(d.diasVacacionesTomados) : Number(e.DiasVacacionesTomados) || 0;
  const diasVacPend = Math.max(0, diasVacCausados - tomados);
  conceptos.push({ c: 'Vacaciones pendientes', base: salario + (integral ? 0 : promedioVac), dias: Math.round(diasVacPend * 100) / 100, valor: (salario + (integral ? 0 : promedioVac)) / 30 * diasVacPend });
  if (numeroCO(d.salarioPendiente)) conceptos.push({ c: 'Salario pendiente del último periodo', base: '', dias: '', valor: numeroCO(d.salarioPendiente) });

  // Indemnización por despido sin justa causa (art. 64 CST)
  if (d.motivo === 'Despido sin justa causa') {
    const diario = (salario + (integral ? 0 : promedioVariable)) / 30;
    let diasInd = 0;
    if (/fijo/i.test(e.TipoContrato) || /obra/i.test(e.TipoContrato)) {
      const finC = String(e.FechaFinContrato || '').slice(0, 10);
      diasInd = finC && finC > retiro ? dias360(retiro, finC) - 1 : 0;
      if (/obra/i.test(e.TipoContrato)) diasInd = Math.max(diasInd, 15);
    } else {
      const anios = diasTotal / 360, alto = salario >= 10 * P.smmlv;
      diasInd = alto ? 20 + Math.max(0, anios - 1) * 15 : 30 + Math.max(0, anios - 1) * 20;
    }
    conceptos.push({ c: 'Indemnización por despido sin justa causa (art. 64 CST)', base: diario * 30, dias: Math.round(diasInd * 100) / 100, valor: diario * diasInd });
  }
  if (numeroCO(d.descuentos)) conceptos.push({ c: 'Descuentos autorizados (préstamos, anticipos)', base: '', dias: '', valor: -numeroCO(d.descuentos) });
  conceptos.forEach(function (x) { x.valor = redondear(x.valor); x.base = x.base === '' ? '' : redondear(x.base); });
  const total = conceptos.reduce(function (t, x) { return t + x.valor; }, 0);
  return { empleado: limpiar(e), fechaRetiro: retiro, motivo: d.motivo || '', salario: salario, promedioVariable: redondear(promedioVariable), auxilio: aux,
    diasTotal: diasTotal, conceptos: conceptos, total: total,
    nota: integral ? 'Salario integral: no causa cesantías, intereses ni prima (ya incluidas en el factor prestacional).' : '' };
}

/** Registra la liquidación definitiva en el módulo de Liquidaciones (por pagar) y marca al empleado como retirado. */
function registrarLiquidacionDefinitiva(token, cedula, d) {
  return conSesion(token, TODOS, function (s) {
    exigirModulo('liquidaciones', 'Liquidaciones');
    const r = liquidacionDefinitiva(normalizarCedula(cedula), d);
    const e = r.empleado;
    const desglose = r.conceptos.map(function (x) { return x.c + ': $' + x.valor + (x.dias !== '' ? ' (' + x.dias + ' días)' : ''); }).join('\n');
    agregar('Liquidaciones', { IdLiquidacion: nuevoId('LIQ'), Cedula: e.Cedula, Nombre: e.Nombres + ' ' + e.Apellidos, Cargo: e.Cargo,
      Tipo: config().tiposLiquidacion.filter(function (t) { return /definitiva/i.test(t); })[0] || 'Liquidación definitiva de contrato',
      Periodo: String(e.FechaIngreso).slice(0, 10) + ' a ' + r.fechaRetiro, FechaIngreso: e.FechaIngreso, FechaRetiro: r.fechaRetiro, MotivoRetiro: r.motivo,
      SalarioBase: r.salario, Valor: r.total, FechaLimitePago: r.fechaRetiro, Estado: 'Por pagar', ValorPagado: 0,
      Observaciones: 'Calculada desde Nómina:\n' + desglose, RegistradoPor: s.usuario, Actualizado: new Date(), ActualizadoPor: s.usuario });
    const fila = leerTodo('Empleados').filter(function (x) { return x.Cedula === e.Cedula; })[0];
    actualizar('Empleados', fila._fila, { FechaRetiro: r.fechaRetiro, Estado: 'Retirado', Actualizado: new Date(), ActualizadoPor: s.usuario });
    bitacora(s.usuario, 'Liquidación definitiva $' + r.total, e.Cedula, r.motivo);
    return r;
  });
}

function guardarParametrosNomina(token, params, areas) {
  return conSesion(token, [ROLES.JEFE], function (s) {
    const base = config().parametrosNomina;
    const num = function (v, def) { const n = Number(v); return isNaN(n) || v === '' ? def : n; };
    const nuevo = JSON.parse(JSON.stringify(base));
    ['anio', 'smmlv', 'auxilioTransporte', 'uvt', 'horasSemanales', 'saludEmpleado', 'pensionEmpleado', 'saludEmpleador', 'pensionEmpleador', 'caja', 'icbf', 'sena',
      'incapacidadGeneralPct', 'redondearRetencionA', 'redondearValoresA'].forEach(function (k) { nuevo[k] = num(params[k], base[k]); });
    Object.keys(base.recargos).forEach(function (k) { nuevo.recargos[k] = num((params.recargos || {})[k], base.recargos[k]); });
    Object.keys(base.arl).forEach(function (k) { nuevo.arl[k] = num((params.arl || {})[k], base.arl[k]); });
    nuevo.exoneracionArt114 = !!params.exoneracionArt114;
    if (Array.isArray(params.deduccionesPropias)) {
      nuevo.deduccionesPropias = params.deduccionesPropias.map(function (x) { return String(x || '').trim(); }).filter(String);
      const usadas = {}; leerTodo('Novedades').forEach(function (n) { usadas[n.Tipo] = 1; });
      (base.deduccionesPropias || []).forEach(function (x) {
        if (nuevo.deduccionesPropias.indexOf(x) < 0 && usadas[codigoDeduccion(x)]) throw new Error('No se puede quitar "' + x + '": ya tiene novedades registradas. Puedes dejarla sin usar.');
      });
    }
    if (nuevo.smmlv < 1000000 || nuevo.horasSemanales < 30) throw new Error('Revisa los valores: salario mínimo u horas semanales fuera de rango.');
    const areasLimpias = {};
    Object.keys(areas || {}).forEach(function (a) { const n = String(a).trim(); if (n) areasLimpias[n] = areas[a] === 'Mensual' ? 'Mensual' : 'Quincenal'; });
    if (!Object.keys(areasLimpias).length) throw new Error('Define al menos un área.');
    const filas = leerTodo('Configuracion');
    [['parametrosNomina', nuevo], ['areasNomina', areasLimpias]].forEach(function (kv) {
      const ex = filas.filter(function (r) { return r.Clave === kv[0]; })[0];
      const reg = { Clave: kv[0], Valor: JSON.stringify(kv[1]), Actualizado: new Date(), ActualizadoPor: s.usuario };
      if (ex) actualizar('Configuracion', ex._fila, reg); else agregar('Configuracion', reg);
    });
    _config = null;
    bitacora(s.usuario, 'Actualizó parámetros de nómina', '', JSON.stringify(nuevo).slice(0, 300));
    return configCliente();
  });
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
