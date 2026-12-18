# GELANOVA SAS · Plataforma de Recursos Humanos

Aplicación web para el proceso de selección de personal: los candidatos se registran solos desde un link público, la información llega
automáticamente a un **Google Sheet**, las hojas de vida se guardan en **Google Drive** y las entrevistas se agendan en **Google Calendar**.
No necesita servidor ni pagos: corre sobre Google Apps Script con la cuenta de Google de la empresa.

![Inicio](docs/capturas/02-inicio.png)

## Qué hace

| Módulo | Para qué sirve |
|---|---|
| **Link público para candidatos** | El candidato llena el formulario, adjunta su hoja de vida digital y autoriza el tratamiento de datos (Ley 1581 de 2012). Todo queda registrado en el Sheet sin que RR.HH. digite nada. |
| **Importar candidatos antiguos** | Sube el Excel o CSV que RR.HH. ya tiene (o pega las celdas). La app reconoce las columnas aunque tengan otros nombres, muestra una vista previa con errores y carga cientos de registros en segundos: historial, resultados, motivos de rechazo y personas vetadas. Nunca sobrescribe datos existentes y cada importación se puede **deshacer**. |
| **Precalificación automática** | Compara la experiencia y los estudios del candidato con los requisitos mínimos de la vacante y lo marca "Cumple" o "No cumple". |
| **Control de reincidencia** | Si la cédula ya existe, avisa cuántas veces se ha postulado, si fue rechazado y por qué. El candidato no ve esta marca. |
| **Verificar cédula** | Antes de llamar a alguien: semáforo verde, amarillo o rojo con todo su historial. |
| **Archivo de rechazos** | Al rechazar se exige una categoría y un motivo objetivo, con soporte opcional. La app **bloquea motivos discriminatorios** (embarazo, religión, orientación sexual, etc.). |
| **Alertas "No volver a contactar"** | Solo el Jefe de RR.HH. las crea o levanta, con motivo y soporte. |
| **Entrevistas + Google Calendar** | El asistente agenda la entrevista; se crea el evento con recordatorios un día y una hora antes, se invita al equipo (y, si se quiere, al candidato) y hay un botón para recordarle por WhatsApp. |
| **Pruebas psicotécnicas** | Formularios para **16PF-5, Raven, Valores de Gordon (SIV y SPV), Wartegg** y **cualquier otra prueba** (personalizada). Calculan el nivel de cada escala y generan un borrador de interpretación. |
| **Cuadro de habilidades por área** | Puntaje de 1 a 5 por competencia (razonamiento, estabilidad emocional, liderazgo, normas, etc.), sugerido a partir de las pruebas y ajustable por el evaluador. Promedio, concepto final e informe imprimible en PDF. |
| **Liquidaciones** | Control de liquidaciones, primas, cesantías, intereses y vacaciones: pagadas, por pagar y vencidas, con fecha límite legal sugerida, estimado de indemnización moratoria (art. 65 CST) y soporte de pago. |
| **Configuración** | El Jefe de RR.HH. activa o desactiva módulos y edita listas (etapas, motivos de rechazo, fuentes, niveles de estudio, áreas de competencia, tipos de pago, mensajes) sin tocar código. |
| **Nómina** | Empleados por área con su periodicidad: **Logística y Administración quincenal, Ventas mensual** (editable). Se cargan las novedades del periodo (horas extra, recargos, dominicales, incapacidades, licencias, vacaciones, comisiones, bonos, préstamos, libranzas, embargos) a mano o desde Excel, y la app calcula devengados, auxilio de transporte, salud, pensión, fondo de solidaridad, retención en la fuente, aportes del empleador, provisiones de prestaciones y neto a pagar. Genera la **planilla de liquidación para firmar** (hoja horizontal, mismas columnas que usa la empresa) y los **desprendibles en el formato de la empresa** (dos por hoja), además de la planilla en Excel, el archivo CSV para el banco y el detalle para el contador. Los valores calculados se redondean a la centena, como en la planilla de la empresa (configurable), y las libranzas propias (Seguros Bolívar, Cofrem, Seguro Exequial…) se editan en Nómina → Parámetros legales. También calcula la **liquidación definitiva** (cesantías, intereses, prima, vacaciones e indemnización art. 64) y la pasa a Liquidaciones como "por pagar". Un candidato aprobado se vincula como empleado con un clic. |
| **Gestión de desempeño** | Previsto y apagado; se construye cuando se definan sus reglas. |

Usuarios: **Jefe de RR.HH.** (todo) y **Asistente de RR.HH.** (todo excepto Configuración, crear o editar vacantes, crear o levantar alertas, eliminar pruebas y editar liquidaciones ya pagadas).
Cada acción queda en la hoja **Bitacora** (quién, qué y cuándo).

## Instalación (una sola vez, unos 15 minutos)

Hazlo con la cuenta de Google de la empresa que será la dueña de los datos (preferiblemente una cuenta de RR.HH., no personal).

1. **Crea el Google Sheet.** Entra a [sheets.new](https://sheets.new) y nómbralo, por ejemplo, `GELANOVA - Selección de Personal`.
2. **Abre Apps Script.** En el Sheet: menú **Extensiones → Apps Script**.
3. **Copia los archivos** de la carpeta `apps-script/`:
   - Reemplaza el contenido de `Código.gs` por el de **`Code.gs`**.
   - Crea con **+ → HTML** estos archivos, con estos nombres exactos (sin `.html`) y pega su contenido: **`App`**, **`Postular`**, **`Estilos`**, **`Evaluacion`**, **`Importar`**, **`Nomina`**.
   - En **Configuración del proyecto** (ícono ⚙) activa *"Mostrar el archivo de manifiesto appsscript.json"* y reemplaza su contenido por el de **`appsscript.json`**.
4. **Ejecuta la instalación.** Arriba elige la función **`setup`** y pulsa **Ejecutar**. Google pedirá permisos (Sheets, Drive, Calendar y correo); acéptalos.
   Si aparece "Google no verificó esta app": *Configuración avanzada → Ir a (nombre del proyecto)*. Es normal en scripts propios.
5. **Anota las claves temporales** que aparecen en el registro de ejecución (o en una alerta del Sheet) para `jefe.rrhh` y `asistente.rrhh`.
   Al primer ingreso, la app obliga a cambiarlas.
6. **Publica la aplicación.** **Implementar → Nueva implementación → tipo: Aplicación web**:
   - *Ejecutar como:* **Yo**
   - *Quién tiene acceso:* **Cualquier persona** (lo necesita el link público; la parte interna está protegida con usuario y clave).
   - Copia la **URL de la aplicación web**: esa es la plataforma interna. El link para candidatos es la misma URL terminada en `?p=postular`
     (la app lo muestra en **Link para candidatos**, listo para copiar).
7. **Comparte el calendario** "Entrevistas RRHH" (creado por `setup`) con el asistente en Google Calendar, con permiso de *Hacer cambios en eventos*.
   Además, cada usuario escribe su correo en **Mi cuenta** para recibir las entrevistas que agende como invitación con recordatorio.

### Primeros pasos en la app
1. Ingresa como `jefe.rrhh` y cambia la clave.
2. **Vacantes** → borra o cierra la vacante de ejemplo y crea las reales, con experiencia y estudios mínimos.
3. **Configuración** → revisa los módulos y las listas.
4. **Importar candidatos** → sube el Excel con los candidatos antiguos (ver abajo).
5. **Link para candidatos** → copia el mensaje y compártelo por WhatsApp, redes sociales o portales de empleo.
6. **Nómina → Empleados → Importar desde Excel** → carga el personal actual (cédula, nombre, área, cargo, fecha de ingreso, salario, ARL, banco y cuenta). Revisa **Nómina → Parámetros legales** con el contador.
7. Cada quincena o mes: **Nómina → Nuevo periodo** → carga novedades (o el Excel de horas extra) → **Liquidar** → revisa → desprendibles y archivo del banco → **Marcar como pagado**.

### Importar la base de datos antigua
- Sirve cualquier Excel (.xlsx o .xls) o CSV; no hace falta cambiar los nombres de las columnas. Solo son obligatorios el **documento** y el **nombre**.
- Columnas útiles: cargo, fecha, resultado ("rechazado", "no apto", "contratado", "desistió"…), motivo u observación y una columna **"No volver a contactar"** con SI o NO (solo crea alertas si importa el Jefe).
- Si una persona aparece varias veces, se guardan todas sus postulaciones; si ya existe en la plataforma, se agrega a su historial y solo se completan los datos que le faltaban.
- Las columnas con datos sensibles (estado civil, religión, sexo, etc.) nunca se asignan solas, y las filas con motivos discriminatorios se rechazan para que las corrijas.
- Los candidatos importados quedan marcados "verificar autorización": pídeles la autorización de datos cuando los vuelvas a contactar.
- Si algo salió mal, el Jefe puede **deshacer** la importación completa desde la misma pantalla.

### Actualizar el código más adelante
Pega los archivos nuevos en el editor y ve a **Implementar → Gestionar implementaciones → ✏ → Versión: Nueva versión → Implementar**.
La URL no cambia. Si se agregaron hojas nuevas, ejecuta otra vez `setup` (no borra datos) o usa el menú **RRHH → Instalar / reparar estructura** del Sheet.

## Estructura del Google Sheet

| Hoja | Contenido |
|---|---|
| Candidatos | Una fila por persona (la cédula es la llave): datos, total de postulaciones, etapa actual, alerta activa, autorización de datos |
| Postulaciones | Una fila por cada vez que se postula: vacante, fuente, precalificación, etapa, motivo de rechazo, hoja de vida |
| Entrevistas | Fecha, modalidad, lugar, invitados, enlace del evento en Calendar y estado |
| Pruebas | Puntajes por escala (JSON), interpretación, conclusión y psicólogo que revisó |
| Competencias | Cuadro de habilidades por área, promedio y concepto final |
| Alertas | Alertas "No volver a contactar" o "Precaución", con motivo, soporte y quién las levantó |
| Vacantes | Cargos, requisitos mínimos y estado (abierta o cerrada) |
| Liquidaciones | Pagos laborales, valor, saldo, fecha límite, pagos y soportes |
| Empleados | Datos laborales: área, periodicidad, salario, tipo de contrato, ARL, EPS, fondo, cuenta bancaria, deducciones para retención |
| Periodos | Quincenas y meses de nómina con su estado (Borrador, Liquidado, Pagado) y totales |
| Novedades | Horas extra, recargos, incapacidades, comisiones, descuentos… de cada periodo |
| NominaDetalle | Resultado del cálculo por empleado y periodo (devengados, deducciones, aportes, provisiones, neto) |
| Usuarios | Usuarios, rol y correo (las claves se guardan cifradas) |
| Configuracion | Módulos activos y listas editables |
| Bitacora | Registro de auditoría de cada acción |

Recomendación: no edites a mano las columnas de identificadores (`Id...`, `Cedula`) ni borres filas; usa la app.

### Dejar la plataforma en limpio (después de una prueba)
En el Google Sheet: **menú RRHH → Dejar la plataforma en limpio (borrar todos los datos)**, escribe `BORRAR` y confirma.
Se vacían candidatos, postulaciones, pruebas, entrevistas, alertas, empleados, nómina, liquidaciones y bitácora; las hojas de vida y soportes van a la papelera de Drive y las entrevistas se quitan del calendario. Se conservan los usuarios, sus claves y la configuración; las vacantes, si lo eliges. **No se puede deshacer.**

## Aspectos legales que la plataforma ya contempla
- **Ley 1581 de 2012 (Habeas Data):** autorización previa, expresa e informada en el formulario, con fecha y versión guardadas; finalidad limitada a selección; bitácora de consultas.
- **No discriminación:** los motivos de rechazo y alertas se limitan a categorías objetivas, y la app bloquea textos con criterios sensibles.
- **Ley 1090 de 2006:** la app sugiere interpretaciones, pero el concepto debe revisarlo y firmarlo un psicólogo con tarjeta profesional (campo "Revisado por").
- **Art. 65 del CST:** alerta de mora en liquidaciones definitivas con un estimado de la indemnización moratoria (orientativo; confirmar con contador o abogado).

- **Nómina (parámetros 2026, editables en Nómina → Parámetros legales):** SMMLV $1.750.905, auxilio de transporte $249.095, UVT $52.374; jornada de **42 horas semanales** desde el 15 de julio de 2026; recargo dominical y festivo del **90 %** desde el 1 de julio de 2026 (100 % desde julio de 2027, Ley 2466 de 2025); trabajo nocturno desde las 7 p. m. con recargo del 35 %; exoneración de aportes del art. 114-1 ET; regla del 40 % de pagos no salariales (Ley 1393 de 2010); retención en la fuente procedimiento 1 (art. 383 ET).
- **Nómina electrónica:** la app no transmite a la DIAN; exporta el detalle para el proveedor de nómina electrónica o el contador. Los cálculos son una herramienta de apoyo: valida la primera nómina con el contador antes de pagar.

Pendiente para la empresa: publicar su **Política de Tratamiento de Datos Personales** y definir cuánto tiempo conserva la información de candidatos no seleccionados.

## Límites de Google a tener en cuenta
- Hoja de vida: máximo 5 MB por archivo (configurable en `Code.gs`, constante `MAX_ARCHIVO_MB`).
- Correos automáticos: unos 100 por día en cuentas gratuitas (1.500 en Google Workspace).
- Google Sheets funciona bien hasta unos cuantos miles de candidatos; si la operación crece mucho, se puede migrar a una base de datos sin cambiar la forma de trabajar.

## Archivos
```
rrhh/
├── apps-script/
│   ├── Code.gs           Backend: datos, reglas, Drive, Calendar, seguridad
│   ├── App.html          Plataforma interna (Jefe y Asistente de RR.HH.)
│   ├── Evaluacion.html   Pruebas psicotécnicas y cuadro de competencias
│   ├── Importar.html     Importación masiva desde Excel o CSV
│   ├── Nomina.html       Nómina, desprendibles y liquidación definitiva
│   ├── Postular.html     Formulario público para candidatos
│   ├── Estilos.html      Estilos compartidos
│   └── appsscript.json   Manifiesto (zona horaria Bogotá, aplicación web)
└── docs/capturas/        Capturas de pantalla
```
