// Complex180 API — Apps Script en la cuenta de Gaby (fomiczfitness@gmail.com).
// Copia de referencia: el original vive en script.google.com, proyecto "Complex180 API".
// Si se cambia esto, hay que pegarlo en el editor y crear una implementación con "Nueva versión".
// Necesita el servicio avanzado "Drive API" (v3) habilitado para convertir Excel a Hoja de Google.

var MAIL_AVISOS = "fomiczfitness@gmail.com"; // a dónde llegan los avisos de registro
var ROOT_NAME = "Complex 180";

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "";
  var out;
  try {
    // videos, planes y estadísticas se guardan 5 minutos: leer Drive y Hojas tarda varios segundos.
    // Para ver un cambio al instante (probar una planilla recién editada) se agrega &fresh=1 a la dirección.
    var fresco = e.parameter.fresh === "1";
    if (action === "videos") out = cacheado("videos", TTL_LARGO, getVideos, fresco);
    else if (action === "plan") {
      var nivelPedido = String(e.parameter.nivel || "OPEN").toUpperCase();
      out = planGuardado(nivelPedido, nivelPedido === "PERSONALIZADO" ? e.parameter.nombre : "", fresco);
    }
    else if (action === "stats") out = cacheado("stats", TTL_LARGO, getStatsPublicas, fresco);
    else if (action === "evento") out = registrarEvento(e.parameter.e);
    else out = { ok: false, error: "accion desconocida" };
  } catch (err) {
    out = { ok: false, error: String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// guardarDatos/guardarArchivo: los dos casos de escritura. e.parameter viaja igual que en
// doGet cuando el POST llega form-urlencoded (así lo manda profile.js con URLSearchParams).
function doPost(e) {
  var action = (e && e.parameter && e.parameter.action) || "";
  var out;
  try {
    if (action === "login") out = getAlumnoLogin(e.parameter.email, e.parameter.clave); // por POST: la clave no queda en la dirección
    else if (action === "guardarDatos") out = guardarDatosAlumno(e.parameter.email, e.parameter.clave, e.parameter.perfil, e.parameter.registros);
    else if (action === "guardarArchivo") out = guardarArchivoAlumno(e.parameter.email, e.parameter.clave, e.parameter.campo, e.parameter.nombreOriginal, e.parameter.tipo, e.parameter.base64);
    else if (action === "sesion") out = registrarSesion(e.parameter.email, e.parameter.clave);
    else if (action === "latido") out = registrarLatido(e.parameter.email, e.parameter.clave, e.parameter.segundos);
    else if (action === "admin") out = getAdminAlumnos(e.parameter.claveAdmin);
    else if (action === "registrar") out = registrarAlumno(e.parameter.nombre, e.parameter.email, e.parameter.perfil);
    else if (action === "archivarMes") out = archivarMes(e.parameter.email, e.parameter.clave, e.parameter.mes, e.parameter.datos);
    else if (action === "adminBorrar") out = adminBorrarRegistros(e.parameter.claveAdmin, e.parameter.email, e.parameter.alcance);
    else out = { ok: false, error: "accion desconocida" };
  } catch (err) {
    out = { ok: false, error: String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Los datos que más se piden se guardan 15 minutos y un "calentador" (calentarCache) los renueva cada 10, así casi nunca
// hay que leer Drive y Hojas en frío. TTL_CACHE es esos 15 minutos.
var TTL_CACHE = 900;
var TTL_LARGO = 3600; // videos y estadísticas: duran más porque casi no cambian

// el plan de un nivel (o del alumno personalizado), usando la memoria del servidor; fresco = true lo vuelve a leer
function planGuardado(nivel, nombre, fresco) {
  if (nivel === "PERSONALIZADO") {
    var n = String(nombre || "");
    return cacheado("plan|P|" + n.trim().toLowerCase().slice(0, 120), TTL_CACHE, function () { return getPlanPersonalizado(n); }, fresco);
  }
  return cacheado("plan|" + nivel, TTL_CACHE, function () { return getPlan(nivel); }, fresco);
}

// guarda la respuesta de fn() en la memoria del servidor por "segundos"; si ya está guardada, la devuelve al instante.
// Solo se guardan respuestas correctas. saltar = true ignora lo guardado y lo vuelve a calcular.
function cacheado(clave, segundos, fn, saltar) {
  var cache = CacheService.getScriptCache();
  if (!saltar) {
    var hit = cache.get(clave);
    if (hit) { try { return JSON.parse(hit); } catch (err) {} }
  }
  var out = fn();
  try {
    var s = JSON.stringify(out);
    if (out && out.ok && s.length < 90000) cache.put(clave, s, segundos);
  } catch (err) {}
  return out;
}

// "Calentador": cada 10 minutos (entre las 6 y las 24 h) vuelve a leer videos, estadísticas y los planes y los deja guardados
// en memoria, así el primer alumno que entra no espera la lectura en frío (3 a 6 segundos). Se instala una sola vez con
// instalarCalentamiento() desde el editor. Si se pasa de la cuota diaria de Google, la web sigue andando, solo que más lenta.
function calentarCache() {
  var hora = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "H"));
  if (hora < 6) { Logger.log("Calentamiento omitido: son las " + hora + " h (zona " + Session.getScriptTimeZone() + ")"); return; }
  var inicio = Date.now();
  Logger.log("Calentamiento: empieza a las " + hora + " h");
  function seguir() { return Date.now() - inicio < 240000; } // nunca más de 4 minutos por pasada
  // videos y estadísticas casi no cambian: se renuevan cada ~30 minutos (no en cada pasada) para gastar menos cuota de Google
  var memoria = CacheService.getScriptCache();
  if (!memoria.get("calentado_videos")) {
    cacheado("videos", TTL_LARGO, getVideos, true);
    cacheado("stats", TTL_LARGO, getStatsPublicas, true);
    try { memoria.put("calentado_videos", "1", 1500); } catch (err) {}
  }
  ["OPEN", "PRO"].forEach(function (n) { if (seguir()) planGuardado(n, "", true); });
  Logger.log("Calentamiento: videos, estadísticas y planes Open/Pro listos en " + Math.round((Date.now() - inicio) / 1000) + " s");
  var libro = planillaAlumnos();
  if (!libro) { Logger.log("Calentamiento: no se encontró la planilla de alumnos"); return; }
  var hoja = libro.getSheets()[0];
  var ult = hoja.getLastRow();
  if (ult < 2) return;
  var filas = hoja.getRange(2, 1, ult - 1, 4).getValues(); // nombre, mail, clave, nivel
  var hechos = {};
  filas.forEach(function (f) {
    var nombre = String(f[0] || "").trim();
    if (!nombre || String(f[3] || "").trim().toUpperCase() !== "PERSONALIZADO" || hechos[nombre.toLowerCase()] || !seguir()) return;
    hechos[nombre.toLowerCase()] = true;
    try { planGuardado("PERSONALIZADO", nombre, true); } catch (err) {}
  });
  Logger.log("Calentamiento: " + Object.keys(hechos).length + " planes personalizados en " + Math.round((Date.now() - inicio) / 1000) + " s");
}

function instalarCalentamiento() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "calentarCache") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("calentarCache").timeBased().everyMinutes(10).create();
  Logger.log("Calentamiento instalado: cada 10 minutos.");
}

function rootFolder() {
  var it = DriveApp.getFoldersByName(ROOT_NAME);
  if (!it.hasNext()) throw new Error("No existe la carpeta " + ROOT_NAME);
  return it.next();
}

function subFolder(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : null;
}

// ponytail: setSharing en cada request; si algún día hay muchos archivos y esto pesa,
// chequear getSharingAccess() antes o compartir la carpeta raíz una sola vez.
// compartir un archivo es lento: se hace una vez y se recuerda 6 horas (antes se repetía en cada video, cada vez)
function linkShare(file) {
  try {
    var memoria = CacheService.getScriptCache();
    var clave = "compartido|" + file.getId();
    if (memoria.get(clave)) return;
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    memoria.put(clave, "1", 21600);
  } catch (err) {}
}

// junta los videos de una carpeta y, si tiene subcarpetas (como Movilidad, que Gaby
// organizó en Movilidad Tren Superior/Inferior/Zona Media), entra en cada una también
// — a cualquier profundidad. "grupo" queda con el nombre de la carpeta que contiene
// directamente al archivo, así los sub-grupos de Movilidad aparecen separados.
function listarVideos(carpeta, videos, categoria) {
  var files = carpeta.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    linkShare(f);
    videos.push({
      id: f.getId(),
      nombre: f.getName().replace(/\.[^.]+$/, ""),
      url: f.getUrl(),
      tipo: f.getMimeType(),
      grupo: carpeta.getName(),
      categoria: categoria // carpeta de primer nivel dentro de "Videos ejercicios" (Movilidad agrupa sus 3 subcarpetas)
    });
  }
  var subcarpetas = carpeta.getFolders();
  while (subcarpetas.hasNext()) {
    listarVideos(subcarpetas.next(), videos, categoria);
  }
}

function getVideos() {
  var carpeta = subFolder(rootFolder(), "Videos ejercicios");
  var videos = [], categorias = [];
  if (carpeta) {
    var grupos = carpeta.getFolders();
    while (grupos.hasNext()) {
      var g = grupos.next();
      categorias.push(g.getName()); // también las carpetas vacías, para que aparezcan como bloque
      listarVideos(g, videos, g.getName());
    }
  }
  return { ok: true, videos: videos, categorias: categorias };
}

var MESES_ES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

// Planificaciones/OPEN y /PRO tienen UN solo archivo "Planificacion OPEN|PRO" con
// una hoja (tab) por mes (Enero..Diciembre) — no más subcarpetas por mes. Gaby edita
// la hoja del mes que corresponda, o sube un Excel con esas mismas 12 hojas.
function getPlan(nivel) {
  var vacio = { ok: true, nivel: nivel, mes: "", archivos: [], semanas: [] };
  var plan = subFolder(rootFolder(), "Planificaciones");
  var nivelFolder = plan ? subFolder(plan, nivel) : null;
  if (!nivelFolder) return vacio;

  var hoy = new Date();
  var mesNombre = MESES_ES[hoy.getMonth()];
  var mesEtiqueta = Utilities.formatDate(hoy, Session.getScriptTimeZone(), "yyyy-MM") + " " + mesNombre;

  var archivos = [], manual = null, auto = null, xlsx = null;
  var files = nivelFolder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    var tipo = f.getMimeType();
    if (f.getName() === "Planificacion (auto)") { auto = f; continue; } // interna, no se lista
    linkShare(f);
    archivos.push({ id: f.getId(), nombre: f.getName(), url: f.getUrl(), tipo: tipo });
    if (tipo === MimeType.GOOGLE_SHEETS && !manual) manual = f;
    if (tipo === MimeType.MICROSOFT_EXCEL && !xlsx) xlsx = f;
  }

  // Excel subido por Gaby: se convierte una sola vez a "Planificacion (auto)" y se re-convierte si sube uno más nuevo
  if (!manual && xlsx && (!auto || xlsx.getLastUpdated() > auto.getLastUpdated())) {
    if (auto) auto.setTrashed(true);
    var creado = Drive.Files.copy(
      { name: "Planificacion (auto)", mimeType: MimeType.GOOGLE_SHEETS, parents: [nivelFolder.getId()] },
      xlsx.getId()
    );
    auto = DriveApp.getFileById(creado.id);
  }

  var libro = manual || auto;
  var semanas = [];
  if (libro) {
    try {
      var hojaMes = SpreadsheetApp.open(libro).getSheetByName(mesNombre);
      if (hojaMes) semanas = parsePlanificacion(hojaMes);
    } catch (err) { semanas = []; }
  }
  return { ok: true, nivel: nivel, mes: mesEtiqueta, archivos: archivos, semanas: semanas };
}

// lee solo las columnas del plan: deja afuera las "Alumno · ..." (los registros de cada mes), que se van sumando
// a la derecha y harían cada vez más lenta la lectura
function valoresDelPlan(hoja) {
  var ultCol = hoja.getLastColumn(), ultFila = hoja.getLastRow();
  if (!ultCol || !ultFila) return [[]];
  var encabezado = hoja.getRange(1, 1, 1, ultCol).getValues()[0];
  var ult = 0;
  for (var i = 0; i < encabezado.length; i++) {
    var titulo = String(encabezado[i]).trim();
    if (titulo && titulo.indexOf("Alumno · ") !== 0) ult = i + 1;
  }
  return hoja.getRange(1, 1, ultFila, Math.min(ultCol, Math.max(ult, 7))).getValues();
}

// columnas fijas: Semana | Dia | Foco | Ejercicio | Series | Reps (fila 1 = encabezado)
function parsePlanificacion(hoja) {
  var values = valoresDelPlan(hoja);
  var semanas = [], porSemana = {};
  // columnas opcionales a partir de la G, según el título de la fila 1: "Bloque" y "Cargas"/"Peso"
  var colBloque = -1, colCarga = -1, colDesc = -1, colAprox = -1;
  (values[0] || []).forEach(function (t, c) {
    var n = String(t || "").trim().toLowerCase();
    if (c >= 6 && n === "bloque") colBloque = c;
    else if (c >= 6 && /^(carga|cargas|peso|pesos|kg)$/.test(n)) colCarga = c;
    else if (c >= 6 && /^(descanso|descansos|pausa|pausas|rest)$/.test(n)) colDesc = c;
    else if (c >= 6 && /^(aproximacion|aproximación|aproximaciones|aprox|calentamiento)$/.test(n)) colAprox = c;
  });
  if (colBloque < 0 && colCarga < 0 && colDesc < 0 && colAprox < 0) colBloque = 6; // sin títulos reconocidos: la G es el bloque, como antes
  var ultSem = 0, ultDia = "";
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    // la semana puede venir como 1 o como "Semana 1"; si una fila la deja vacía, repite la de arriba
    var mSem = /\d+/.exec(String(r[0] == null ? "" : r[0]));
    var sem = mSem ? parseInt(mSem[0], 10) : ultSem;
    var nombreEj = String(r[3] || "").trim();
    if (!sem || !nombreEj) continue;
    var diaRaw = String(r[1] || "").trim();
    if (sem !== ultSem) ultDia = "";
    if (!diaRaw) diaRaw = ultDia; // día vacío = sigue el día de la fila anterior
    if (!diaRaw) continue;
    ultSem = sem; ultDia = diaRaw;
    var dia = /^\d+$/.test(diaRaw) ? "Día " + diaRaw : diaRaw;
    if (!porSemana[sem]) { porSemana[sem] = { semana: sem, dias: [], porDia: {} }; semanas.push(porSemana[sem]); }
    var s = porSemana[sem];
    if (!s.porDia[dia]) { s.porDia[dia] = { dia: dia, foco: "", focos: [], ejercicios: [] }; s.dias.push(s.porDia[dia]); }
    s.porDia[dia].ejercicios.push({ nombre: nombreEj, series: Number(r[4]) || 0, reps: Number(r[5]) || 0 });
    var ult = s.porDia[dia].ejercicios[s.porDia[dia].ejercicios.length - 1];
    // focos del día: todos los que aparecen en la columna Foco (cada fila vacía sigue el foco de la de arriba)
    var focoFila = String(r[2] || "").trim();
    var dd = s.porDia[dia];
    if (focoFila) {
      dd.focoActual = focoFila;
      if (!dd.foco) dd.foco = focoFila;
      if (dd.focos.indexOf(focoFila) < 0) dd.focos.push(focoFila);
    }
    if (dd.focoActual) ult.foco = dd.focoActual;
    var repsRaw = String(r[5] == null ? "" : r[5]).trim(); // repeticiones con texto ("10 o 12", "10 c/u", "8 min"): se envían tal cual
    if (repsRaw && !/^\d+([.,]\d+)?$/.test(repsRaw)) ult.repsTxt = repsRaw;
    var bloque = colBloque >= 0 ? String(r[colBloque] || "").trim() : ""; // opcional: "Bloque" (ej. Potencia)
    if (bloque) ult.bloque = bloque;
    var carga = colCarga >= 0 ? String(r[colCarga] || "").trim() : ""; // opcional: "Cargas" (ej. 80kg)
    if (carga) ult.carga = carga;
    var desc = colDesc >= 0 ? String(r[colDesc] || "").trim() : ""; // opcional: "Descanso" estimado (ej. 90s, 2 min)
    if (desc) ult.descanso = /^\d+$/.test(desc) ? desc + " s" : desc;
    var aprox = colAprox >= 0 ? String(r[colAprox] || "").trim() : ""; // opcional: serie de aproximación (ej. 1 x 8 - 40kg)
    if (aprox) ult.aprox = aprox;
  }
  semanas.forEach(function (s) { s.dias.forEach(function (d) { delete d.focoActual; }); delete s.porDia; });
  return semanas;
}

// busca una hoja por nombre sin importar mayúsculas/minúsculas ni espacios de sobra —
// los nombres de alumno no siempre se tipean idénticos
function buscarHojaPorNombre(libro, nombre) {
  var buscado = String(nombre || "").trim().toLowerCase();
  if (!buscado) return null;
  var hojas = libro.getSheets();
  for (var i = 0; i < hojas.length; i++) {
    if (hojas[i].getName().trim().toLowerCase() === buscado) return hojas[i];
  }
  return null;
}

// Plan Personalizado: a diferencia de OPEN/PRO (una hoja por mes, misma para todos), acá
// hay UNA hoja por ALUMNO en Drive > Complex 180 > Planificaciones > PERSONALIZADO >
// "Planificacion Personalizada", con el nombre exacto que Lucas cargó en "Alumnos - claves"
// (columna Nombre). No devuelve "archivos" (a diferencia de getPlan) porque el archivo real
// tiene las hojas de TODOS los alumnos personalizados juntas — compartir ese link expondría
// los planes de los demás, así que el alumno solo ve los datos ya parseados de su propia hoja.
function getPlanPersonalizado(nombreAlumno) {
  var vacio = { ok: true, nivel: "PERSONALIZADO", mes: "", archivos: [], semanas: [] };
  var plan = subFolder(rootFolder(), "Planificaciones");
  var personalFolder = plan ? subFolder(plan, "PERSONALIZADO") : null;
  if (!personalFolder) return vacio;

  // el archivo puede llamarse como quiera: se usa "Planificacion Personalizada" si existe, y si no, la primera Hoja de Google de la carpeta
  var archivo = null;
  var exactos = personalFolder.getFilesByName("Planificacion Personalizada");
  if (exactos.hasNext()) archivo = exactos.next();
  else {
    var todos = personalFolder.getFilesByType(MimeType.GOOGLE_SHEETS);
    if (todos.hasNext()) archivo = todos.next();
  }
  if (!archivo) return vacio;

  var semanas = [];
  try {
    var libro = SpreadsheetApp.open(archivo);
    var hoja = buscarHojaPorNombre(libro, nombreAlumno);
    if (hoja) semanas = parsePlanificacion(hoja);
  } catch (err) { semanas = []; }
  return { ok: true, nivel: "PERSONALIZADO", mes: "", archivos: [], semanas: semanas };
}

// correr desde el editor para probar sin desplegar: Ver > Registro
function test() {
  Logger.log(JSON.stringify(getVideos()));
  Logger.log(JSON.stringify(getPlan("OPEN")));
}

var UN_MES_MS = 30 * 24 * 60 * 60 * 1000; // 30 días ≈ 1 mes de validez — sin líos de meses de 28/30/31 días

// busca la fila del alumno en "Alumnos - claves"
// (columnas Nombre | Email | Clave | Nivel | Fecha de pago | Perfil (JSON) | Registros (JSON))
// por mail+clave — lo usan getAlumnoLogin, guardarDatosAlumno y guardarArchivoAlumno, antes
// era la misma búsqueda copiada 2 veces.
// Devuelve { ok:true, hoja, fila (1-based), r (valores de la fila) } o { ok:false, error }.
// La planilla "Alumnos - claves" se abre por su id, que se guarda 6 horas en la memoria del servidor:
// buscarla por carpetas de Drive en cada pedido tardaba 1 o 2 segundos (ingreso, guardados, latidos).
function planillaAlumnos() {
  var cache = CacheService.getScriptCache();
  var id = cache.get("id_alumnos");
  if (id) { try { return SpreadsheetApp.openById(id); } catch (err) {} } // si el archivo cambió, se busca de nuevo
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  if (!archivos || !archivos.hasNext()) return null;
  var archivo = archivos.next();
  try { cache.put("id_alumnos", archivo.getId(), 21600); } catch (err) {}
  return SpreadsheetApp.open(archivo);
}

function buscarFilaAlumno(email, clave) {
  var libro = planillaAlumnos();
  if (!libro) return { ok: false, error: "no configurado" };

  var emailNorm = String(email || "").trim().toLowerCase();
  var claveNorm = String(clave || "").trim();
  if (!emailNorm || !claveNorm) return { ok: false, error: "faltan datos" };

  // se lee primero solo la columna de mails y después únicamente la fila del alumno (no toda la planilla)
  var hoja = libro.getSheets()[0];
  var ultFila = hoja.getLastRow();
  if (ultFila < 2) return { ok: false, error: "mail no encontrado" };
  var mails = hoja.getRange(2, 2, ultFila - 1, 1).getValues();
  for (var i = 0; i < mails.length; i++) {
    if (String(mails[i][0] || "").trim().toLowerCase() !== emailNorm) continue;
    var fila = i + 2;
    var r = hoja.getRange(fila, 1, 1, hoja.getLastColumn()).getValues()[0];
    if (String(r[2] || "").trim() !== claveNorm) return { ok: false, error: "clave incorrecta" };
    return { ok: true, hoja: hoja, fila: fila, r: r };
  }
  return { ok: false, error: "mail no encontrado" };
}

// Lucas carga una fila por alumno cuando paga; esta función es lo único que lee esa planilla.
// El pago habilita LOS DOS planes por 1 mes desde "Fecha de pago" — "Nivel" ya no
// restringe el acceso, solo decide qué plan se muestra primero en el dashboard.
// Cuando el alumno vuelve a pagar, Lucas solo actualiza "Fecha de pago" y el
// vencimiento se recalcula solo, sin tocar nada más. Devuelve también el perfil y
// "mis registros" guardados la última vez (en cualquier dispositivo) para que el
// alumno no tenga que completar todo de nuevo si entra desde otro celular.
function getAlumnoLogin(email, clave) {
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;
  var r = res.r;

  var fechaPago = parseFecha(r[4]);
  if (!fechaPago) return { ok: false, error: "sin fecha de pago registrada" };
  var vencimiento = new Date(fechaPago.getTime() + UN_MES_MS);
  if (new Date() > vencimiento) return { ok: false, error: "vencido" };

  var nivel = String(r[3] || "").trim().toUpperCase();
  // el plan viaja junto con el ingreso (casi siempre ya está guardado en memoria): así el alumno no espera un segundo pedido
  var plan;
  try {
    var nombreAlumno = String(r[0] || "").trim();
    if (nivel === "PERSONALIZADO") plan = planGuardado("PERSONALIZADO", nombreAlumno, false);
    else if (nivel === "OPEN" || nivel === "PRO") plan = planGuardado(nivel, "", false);
  } catch (err) { plan = undefined; }
  return {
    ok: true,
    nombre: String(r[0] || "").trim(),
    plan: (plan && plan.ok) ? plan : undefined,
    nivel: (nivel === "OPEN" || nivel === "PRO" || nivel === "PERSONALIZADO") ? nivel : "",
    vencimiento: vencimiento.toISOString(),
    perfil: parseJSONSeguro(r[5]),
    registros: parseJSONSeguro(r[6]),
    historial: parseJSONSeguro(r[13]), // COL_HISTORIAL: meses anteriores
    inicio: inicioDe(r),
    reinicio: String(r[12] || "") // COL_REINICIO (se define más abajo en el archivo)
  };
}

// "Fecha de pago" puede llegar como Date (si Sheets la detectó como fecha) o como texto.
// Si es texto "dd/mm/aaaa" hay que parsearlo a mano: new Date(string) interpreta
// mm/dd/aaaa (formato EEUU), así que con día > 12 tira Invalid Date o, peor,
// calcula una fecha equivocada sin avisar (ej. "05/08/2026" leído como 8 de mayo).
function parseFecha(valor) {
  if (valor instanceof Date && !isNaN(valor)) return valor;
  if (!valor) return null;
  var s = String(valor).trim();
  var m = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(s); // dd/mm/aaaa o dd-mm-aaaa
  if (m) {
    var d1 = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return isNaN(d1) ? null : d1;
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s); // aaaa-mm-dd (ISO, sin ambigüedad)
  if (m) {
    var d2 = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d2) ? null : d2;
  }
  var d3 = new Date(s);
  return isNaN(d3) ? null : d3;
}

function parseJSONSeguro(valor) {
  if (!valor) return null;
  try { return JSON.parse(String(valor)); } catch (err) { return null; }
}

// guarda el perfil y/o "mis registros" del alumno en su fila de "Alumnos - claves"
// (columnas F y G) — así viajan con el mail del alumno a cualquier dispositivo.
// Solo escribe si mail+clave matchean (misma validación que el login).
function guardarDatosAlumno(email, clave, perfilJson, registrosJson) {
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;
  if (perfilJson != null) res.hoja.getRange(res.fila, 6).setValue(perfilJson);
  if (registrosJson != null) {
    res.hoja.getRange(res.fila, 7).setValue(registrosJson);
    // Plan Personalizado: lo que el alumno marca también queda en su hoja, en columnas aparte
    if (String(res.r[3] || "").trim().toUpperCase() === "PERSONALIZADO") {
      try { copiarRegistrosEnHoja(String(res.r[0] || "").trim(), registrosJson, parseJSONSeguro(res.r[COL_HISTORIAL - 1]) || {}); } catch (err) {}
    }
  }
  return { ok: true };
}

var MESES_CORTOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
var SUBCOLS_ALUMNO = ["Día hecho", "Ejercicio hecho", "Series (reps x kg)"];

// "2026-11" -> "Nov 2026"
function etiquetaMes(m) {
  var p = /^(\d{4})-(\d{2})$/.exec(String(m));
  return p ? MESES_CORTOS[Number(p[2]) - 1] + " " + p[1] : String(m);
}
// "Nov 2026" -> "2026-11" (para poder ordenar los meses)
function claveMes(etq) {
  var p = /^(\S{3}) (\d{4})$/.exec(String(etq));
  var i = p ? MESES_CORTOS.indexOf(p[1]) : -1;
  return i < 0 ? "" : p[2] + "-" + ("0" + (i + 1)).slice(-2);
}

// bloques de columnas del alumno que ya hay en la hoja: "Alumno · Nov 2026 · Día hecho" abre cada bloque de 3
function bloquesAlumno(hoja) {
  var ult = hoja.getLastColumn();
  if (!ult) return [];
  var fila = hoja.getRange(1, 1, 1, ult).getValues()[0];
  var out = [];
  for (var c = 0; c < fila.length; c++) {
    var m = /^Alumno · (\S{3} \d{4}) · Día hecho$/.exec(String(fila[c]).trim());
    if (m) out.push({ col: c + 1, mes: m[1], clave: claveMes(m[1]) });
  }
  return out;
}

// planilla del Plan Personalizado (una pestaña por alumno); igual que arriba, el id se guarda 6 horas
function planillaPersonalizada() {
  var cache = CacheService.getScriptCache();
  var id = cache.get("id_personalizada");
  if (id) { try { return SpreadsheetApp.openById(id); } catch (err) {} }
  var plan = subFolder(rootFolder(), "Planificaciones");
  var carpeta = plan ? subFolder(plan, "PERSONALIZADO") : null;
  if (!carpeta) return null;
  var archivo = null;
  var exactos = carpeta.getFilesByName("Planificacion Personalizada");
  if (exactos.hasNext()) archivo = exactos.next();
  else { var todos = carpeta.getFilesByType(MimeType.GOOGLE_SHEETS); if (todos.hasNext()) archivo = todos.next(); }
  if (!archivo) return null;
  try { cache.put("id_personalizada", archivo.getId(), 21600); } catch (err) {}
  return SpreadsheetApp.open(archivo);
}

// Copia lo que el alumno va marcando en la hoja de su plan: un bloque de 3 columnas POR MES, con el mes en
// curso a la izquierda y los anteriores hacia la derecha. Son columnas con título "Alumno · ..." que
// parsePlanificacion no lee, así que no cambian nada en la web.
function copiarRegistrosEnHoja(nombre, registrosJson, historial) {
  var log = JSON.parse(registrosJson || "{}");
  var libro = planillaPersonalizada();
  if (!libro) return;
  var hoja = buscarHojaPorNombre(libro, nombre);
  if (!hoja) return;
  volcarRegistrosEnHoja(hoja, log, historial);
}

// lo que corresponde escribir en cada fila de la hoja para un mes (reg = registros de ese mes)
function filasDeRegistros(values, reg) {
  var filas = [], ultSem = 0, ultDia = "";
  for (var i = 1; i < values.length; i++) {
    var fila = ["", "", ""];
    filas.push(fila);
    var r = values[i];
    var mSem = /\d+/.exec(String(r[0] == null ? "" : r[0]));
    var sem = mSem ? parseInt(mSem[0], 10) : ultSem;
    var ej = String(r[3] || "").trim();
    if (!sem || !ej) continue;
    var diaRaw = String(r[1] || "").trim();
    if (sem !== ultSem) ultDia = "";
    if (!diaRaw) diaRaw = ultDia;
    if (!diaRaw) continue;
    ultSem = sem; ultDia = diaRaw;
    var dia = /^\d+$/.test(diaRaw) ? "Día " + diaRaw : diaRaw;
    var d = reg["hecho|" + sem + "|" + dia];
    var e = reg[sem + "|" + dia + "|" + ej];
    if (d && String(d.hecho) === "1") fila[0] = "✓" + (d.f ? " " + d.f : "") + (d.rpe ? " · RPE " + d.rpe : "");
    if (e) {
      var series = (e.sets || []).filter(function (s) { return s && (s.r || s.k); })
        .map(function (s) { return (s.r || "?") + (s.k ? " x " + s.k + "kg" : ""); }).join(" · ");
      if (e.hechoTxt) series = e.hechoTxt; // ya viene como "S1 10 x 20kg · S2 ..."
      if (e.ok || series) fila[1] = "✓";
      fila[2] = series;
    }
  }
  return filas;
}

function volcarRegistrosEnHoja(hoja, log, historial) {
  var values = hoja.getDataRange().getValues();
  if (values.length < 2) return;
  // formato anterior (un solo bloque sin mes): se borra y se rearma desde los registros guardados
  for (var c = 0; c < values[0].length; c++) {
    if (String(values[0][c]).trim() === "Alumno · Día hecho") { hoja.deleteColumns(c + 1, 3); break; }
  }
  log = log || {};
  var mesActual = /^\d{4}-\d{2}$/.test(String(log._mes || "")) ? String(log._mes) : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM");
  var meses = {};
  Object.keys(historial || {}).forEach(function (m) { if (/^\d{4}-\d{2}$/.test(m)) meses[m] = historial[m] || {}; });
  meses[mesActual] = log;

  Object.keys(meses).sort().forEach(function (m) { // del más viejo al más nuevo: cada uno nuevo se coloca a la izquierda
    var etq = etiquetaMes(m);
    SpreadsheetApp.flush(); // que se vean las columnas recién creadas antes de buscar los bloques
    var bloques = bloquesAlumno(hoja);
    var existente = bloques.filter(function (b) { return b.mes === etq; })[0];
    var col, nuevo = !existente;
    if (existente) col = existente.col;
    else {
      var masViejo = bloques.filter(function (b) { return b.clave < m; })[0]; // los bloques van de izquierda a derecha, del más nuevo al más viejo
      if (masViejo) { col = masViejo.col; hoja.insertColumnsBefore(col, 3); }
      else if (bloques.length) col = bloques[bloques.length - 1].col + 3;
      else col = Math.max(hoja.getLastColumn() + 2, 10); // primera vez: una columna libre después de la última usada
      if (col + 2 > hoja.getMaxColumns()) hoja.insertColumnsAfter(hoja.getMaxColumns(), col + 2 - hoja.getMaxColumns());
      hoja.getRange(1, col, 1, 3).setValues([SUBCOLS_ALUMNO.map(function (s) { return "Alumno · " + etq + " · " + s; })]).setFontWeight("bold");
    }
    SpreadsheetApp.flush();
    // el mes en curso se recalcula siempre; los meses anteriores se escriben una sola vez, al crearse
    if (nuevo || m === mesActual) {
      var filas = filasDeRegistros(values, meses[m]);
      if (filas.length) hoja.getRange(2, col, filas.length, 3).setValues(filas);
    }
  });
}

var CAMPOS_ARCHIVO = { fotoPerfil: "Foto de perfil", fotoApto: "Apto fisico" };

// guarda un archivo (foto de perfil / apto físico) que sube el alumno: valida mail+clave
// igual que el login, y lo deja en Drive > Complex 180 > INFO ALUMNOS > <carpeta del
// alumno>, una carpeta por alumno para tener todo junto. Devuelve el link del archivo —
// profile.js lo guarda en el perfil (perfil.fotoPerfilUrl / perfil.fotoAptoUrl), así queda
// asociado al alumno para siempre y viaja a cualquier dispositivo con su mail+clave, igual
// que el resto del perfil. Si el alumno vuelve a subir el mismo campo, reemplaza el archivo
// anterior en vez de acumular versiones viejas.
function guardarArchivoAlumno(email, clave, campo, nombreOriginal, tipo, base64) {
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;

  var etiqueta = CAMPOS_ARCHIVO[campo];
  if (!etiqueta) return { ok: false, error: "campo desconocido" };
  if (!base64) return { ok: false, error: "falta el archivo" };

  var nombreAlumno = String(res.r[0] || "").trim();
  var infoAlumnos = subFolder(rootFolder(), "INFO ALUMNOS") || rootFolder().createFolder("INFO ALUMNOS");
  var nombreCarpeta = (nombreAlumno ? nombreAlumno + " — " : "") + String(email).trim().toLowerCase();
  var carpeta = subFolder(infoAlumnos, nombreCarpeta) || infoAlumnos.createFolder(nombreCarpeta);

  // saca cualquier versión anterior de este mismo campo (puede tener otra extensión si
  // cambió de jpg a png entre subidas)
  var previos = carpeta.getFiles();
  while (previos.hasNext()) {
    var f = previos.next();
    if (f.getName().indexOf(etiqueta) === 0) f.setTrashed(true);
  }

  var ext = (String(nombreOriginal || "").match(/\.[^.]+$/) || [""])[0];
  var bytes = Utilities.base64Decode(String(base64));
  var blob = Utilities.newBlob(bytes, tipo || "application/octet-stream", etiqueta + ext);
  var file = carpeta.createFile(blob);
  linkShare(file);
  return { ok: true, url: file.getUrl() };
}

// correr desde el editor si hace falta (crea la planilla si no existe, o le agrega
// las columnas Perfil/Registros si ya existía de una versión anterior — idempotente,
// no pisa filas con datos). Drive > Complex 180 > Alumnos > "Alumnos - claves". No es
// pública (a diferencia de videos/planificación) porque tiene mails y claves.
function crearHojaAlumnos() {
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  if (!alumnosFolder) throw new Error('No existe la carpeta "Alumnos" dentro de Complex 180');

  var NOMBRE = "Alumnos - claves";
  var encabezados = ["Nombre", "Email", "Clave", "Nivel", "Fecha de pago", "Perfil (JSON)", "Registros (JSON)", "Fecha de vencimiento"];
  var existentes = alumnosFolder.getFilesByName(NOMBRE);
  var ss;
  if (existentes.hasNext()) {
    ss = SpreadsheetApp.open(existentes.next());
  } else {
    ss = SpreadsheetApp.create(NOMBRE);
    var file = DriveApp.getFileById(ss.getId());
    alumnosFolder.addFile(file);
    DriveApp.getRootFolder().removeFile(file); // saca la copia que Drive deja en "Mi unidad"
    ss.getSheets()[0].setName("Alumnos");
  }

  var hoja = ss.getSheets()[0];
  var actuales = hoja.getRange(1, 1, 1, encabezados.length).getValues()[0];
  var faltaAlguno = encabezados.some(function (h, i) { return actuales[i] !== h; });
  if (faltaAlguno) {
    hoja.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight("bold");
    hoja.setFrozenRows(1);
    hoja.autoResizeColumns(1, encabezados.length);
  }

  Logger.log(ss.getUrl());
  return ss.getUrl();
}

// correr desde el editor una sola vez (idempotente). Crea Drive > Complex 180 >
// Planificaciones > PERSONALIZADO > "Planificacion Personalizada", con una hoja
// "Plantilla" de ejemplo (mismas columnas que OPEN/PRO: Semana | Dia | Foco | Ejercicio |
// Series | Reps). Para un alumno nuevo del Plan Personalizado: duplicar la hoja Plantilla
// (clic derecho en la solapa > Duplicar) y renombrar la copia con el nombre EXACTO que
// tiene en "Alumnos - claves" (columna Nombre) — así lo encuentra getPlanPersonalizado().
function crearPlanificacionPersonalizada() {
  var plan = subFolder(rootFolder(), "Planificaciones");
  if (!plan) throw new Error('No existe la carpeta "Planificaciones" dentro de Complex 180');
  var personalFolder = subFolder(plan, "PERSONALIZADO") || plan.createFolder("PERSONALIZADO");

  var NOMBRE = "Planificacion Personalizada";
  var existentes = personalFolder.getFilesByName(NOMBRE);
  var ss;
  if (existentes.hasNext()) {
    ss = SpreadsheetApp.open(existentes.next());
  } else {
    ss = SpreadsheetApp.create(NOMBRE);
    var file = DriveApp.getFileById(ss.getId());
    personalFolder.addFile(file);
    DriveApp.getRootFolder().removeFile(file);
  }

  var headers = ["Semana", "Dia", "Foco", "Ejercicio", "Series", "Reps"];
  var plantilla = ss.getSheetByName("Plantilla");
  if (!plantilla) {
    var primera = ss.getSheets()[0];
    plantilla = (ss.getSheets().length === 1) ? primera.setName("Plantilla") : ss.insertSheet("Plantilla");
  }
  if (String(plantilla.getRange(1, 1).getValue()) !== "Semana") {
    plantilla.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    plantilla.setFrozenRows(1);
    plantilla.getRange(2, 1, 2, headers.length).setValues([
      [1, "Día 1", "Fuerza tren superior", "Press banca", 4, 8],
      [1, "Día 2", "Resistencia", "Bike ritmo moderado", 1, 20]
    ]);
  }

  Logger.log(ss.getUrl());
  return ss.getUrl();
}

// correr desde el editor una sola vez (idempotente, se puede correr de nuevo sin romper
// nada). Agrega la columna H "Fecha de vencimiento" a "Alumnos - claves" con una fórmula
// que se completa sola para cada fila que tenga "Fecha de pago" (columna E + 30 días —
// mismo criterio que UN_MES_MS) y un semáforo de color por formato condicional: amarillo
// cuando faltan 10 días o menos, rojo cuando faltan 5 días o menos (incluye vencidos).
// Al agregar una fila nueva la columna H se completa sola, no hay que copiar nada.
function configurarVencimientos() {
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  if (!archivos || !archivos.hasNext()) throw new Error('No existe "Alumnos - claves"');
  var hoja = SpreadsheetApp.open(archivos.next()).getSheets()[0];

  var COL = 8; // H
  if (String(hoja.getRange(1, COL).getValue()) !== "Fecha de vencimiento") {
    hoja.getRange(1, COL).setValue("Fecha de vencimiento").setFontWeight("bold");
  }
  hoja.getRange(2, COL).setFormula('=ARRAYFORMULA(IF(E2:E="","",E2:E+30))');

  var filas = Math.max(hoja.getMaxRows() - 1, 1);
  var rango = hoja.getRange(2, COL, filas, 1);
  rango.setNumberFormat("dd/mm/yyyy");

  // saca reglas de formato condicional viejas de esta columna antes de agregar las nuevas,
  // para poder correr esta función de nuevo sin duplicarlas
  var reglas = hoja.getConditionalFormatRules().filter(function (r) {
    return r.getRanges().every(function (rg) { return rg.getColumn() !== COL; });
  });
  reglas.push(
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(H2<>"",H2<=TODAY()+5)')
      .setBackground("#f4c7c3")
      .setRanges([rango])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(H2<>"",H2<=TODAY()+10,H2>TODAY()+5)')
      .setBackground("#fce8b2")
      .setRanges([rango])
      .build()
  );
  hoja.setConditionalFormatRules(reglas);

  return "listo";
}

// correr desde el editor si hace falta rearmar la estructura (idempotente: no duplica
// nada si ya está armada). Deja en Planificaciones/OPEN y /PRO un solo archivo
// "Planificacion OPEN"/"Planificacion PRO" con una hoja por mes (Enero..Diciembre,
// encabezado Semana|Dia|Foco|Ejercicio|Series|Reps). Si encuentra carpetas viejas
// de meses (formato "AAAA-MM ..." con una Hoja "Planificacion" adentro), migra esos
// datos a la hoja del mes que corresponda y borra la carpeta vieja.
function reorganizarPlanificaciones() {
  var headers = ["Semana", "Dia", "Foco", "Ejercicio", "Series", "Reps"];
  ["OPEN", "PRO"].forEach(function (nivel) {
    var plan = subFolder(rootFolder(), "Planificaciones");
    var nivelFolder = plan ? subFolder(plan, nivel) : null;
    if (!nivelFolder) return;

    var nombreArchivo = "Planificacion " + nivel;
    var existentes = nivelFolder.getFilesByName(nombreArchivo);
    var ss;
    if (existentes.hasNext()) {
      ss = SpreadsheetApp.open(existentes.next());
    } else {
      ss = SpreadsheetApp.create(nombreArchivo);
      var file = DriveApp.getFileById(ss.getId());
      nivelFolder.addFile(file);
      DriveApp.getRootFolder().removeFile(file);
    }

    // la primera hoja que trae el archivo nuevo pasa a ser "Enero" en vez de quedar sin usar
    var hojaInicial = ss.getSheets()[0];
    if (MESES_ES.indexOf(hojaInicial.getName()) === -1) hojaInicial.setName(MESES_ES[0]);

    MESES_ES.forEach(function (mes) {
      var hoja = ss.getSheetByName(mes) || ss.insertSheet(mes);
      if (String(hoja.getRange(1, 1).getValue()) !== "Semana") {
        hoja.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
        hoja.setFrozenRows(1);
      }
    });

    // migrar las carpetas de mes viejas ("2026-08 Agosto", etc.) si quedaron de la versión anterior
    var carpetas = nivelFolder.getFolders();
    var aBorrar = [];
    while (carpetas.hasNext()) {
      var c = carpetas.next();
      var m = /^(\d{4})-(\d{2})/.exec(c.getName());
      if (!m) continue;
      var mesNombre = MESES_ES[parseInt(m[2], 10) - 1];
      if (!mesNombre) continue;

      var archivosViejos = c.getFiles();
      var origen = null;
      while (archivosViejos.hasNext()) {
        var f = archivosViejos.next();
        if (f.getMimeType() === MimeType.GOOGLE_SHEETS) { origen = f; break; }
      }
      if (origen) {
        var valores = SpreadsheetApp.open(origen).getSheets()[0].getDataRange().getValues();
        if (valores.length > 1) {
          var destino = ss.getSheetByName(mesNombre);
          destino.getRange(2, 1, valores.length - 1, valores[0].length).setValues(valores.slice(1));
        }
      }
      aBorrar.push(c);
    }
    aBorrar.forEach(function (c) { c.setTrashed(true); });
  });
  return "listo";
}

// =============================================================
// Panel de administrador (admin.html) — solo para Gaby
// =============================================================
// Columnas nuevas en "Alumnos - claves" (la H es el vencimiento, no se toca):
//   I Último ingreso | J Tiempo total (seg) | K Ingresos | L Última sesión (seg)
// La clave del panel NO está en el código: se guarda en Configuración del proyecto >
// Propiedades de la secuencia de comandos > ADMIN_CLAVE (la define Gaby en el editor).
//   M Reinicio de registros (marca que cambia cuando Gaby borra datos desde el panel, así el celular
//     del alumno se entera y no vuelve a subir lo borrado) | N Historial de meses anteriores (JSON)
var COL_ULTIMO = 9, COL_TIEMPO = 10, COL_INGRESOS = 11, COL_ULTSESION = 12;
var COL_REINICIO = 13, COL_HISTORIAL = 14;
var COL_INICIO = 15; // O: "Inicio del plan" - fecha en que arranca su Semana 1 (si esta vacia, se usa la semana del mes)
var MAX_CELDA = 45000; // una celda de Sheets admite 50.000 caracteres

// fecha de inicio del plan del alumno (columna O) como aaaa-mm-dd, o "" si no la cargaron
function inicioDe(fila) {
  var f = parseFecha(fila[COL_INICIO - 1]);
  return f ? Utilities.formatDate(f, Session.getScriptTimeZone(), "yyyy-MM-dd") : "";
}

function asegurarEncabezadosAdmin(hoja) {
  var enc = ["Último ingreso", "Tiempo total (seg)", "Ingresos", "Última sesión (seg)", "Reinicio de registros", "Historial (JSON)", "Inicio del plan (Semana 1)"];
  var actual = hoja.getRange(1, COL_ULTIMO, 1, enc.length).getValues()[0];
  for (var i = 0; i < enc.length; i++) {
    if (!actual[i]) hoja.getRange(1, COL_ULTIMO + i).setValue(enc[i]).setFontWeight("bold");
  }
}

// el alumno abrió su perfil: suma un ingreso y arranca una sesión nueva
function registrarSesion(email, clave) {
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    asegurarEncabezadosAdmin(res.hoja);
    var ingresos = Number(res.hoja.getRange(res.fila, COL_INGRESOS).getValue()) || 0;
    res.hoja.getRange(res.fila, COL_ULTIMO).setValue(new Date());
    res.hoja.getRange(res.fila, COL_INGRESOS).setValue(ingresos + 1);
    res.hoja.getRange(res.fila, COL_ULTSESION).setValue(0);
  } finally { lock.releaseLock(); }
  // devuelve los registros guardados y la marca de reinicio: si Gaby borró algo desde el panel,
  // el celular del alumno adopta esta copia en vez de volver a subir lo viejo
  return { ok: true, inicio: inicioDe(res.r), reinicio: String(res.r[COL_REINICIO - 1] || ""), registros: parseJSONSeguro(res.r[6]), historial: parseJSONSeguro(res.r[COL_HISTORIAL - 1]) };
}

// "latido": el perfil abierto avisa cada tanto cuántos segundos pasaron desde el aviso anterior
function registrarLatido(email, clave, segundos) {
  var seg = Math.max(0, Math.min(300, Math.round(Number(segundos) || 0)));
  if (!seg) return { ok: true };
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    asegurarEncabezadosAdmin(res.hoja);
    var total = Number(res.hoja.getRange(res.fila, COL_TIEMPO).getValue()) || 0;
    var ses = Number(res.hoja.getRange(res.fila, COL_ULTSESION).getValue()) || 0;
    res.hoja.getRange(res.fila, COL_TIEMPO).setValue(total + seg);
    res.hoja.getRange(res.fila, COL_ULTSESION).setValue(ses + seg);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

function verificarAdmin(clave) {
  var esperada = PropertiesService.getScriptProperties().getProperty("ADMIN_CLAVE");
  if (!esperada) throw new Error("el panel no está configurado (falta ADMIN_CLAVE)");
  var cache = CacheService.getScriptCache();
  var fallos = Number(cache.get("admin_fallos")) || 0;
  if (fallos >= 5) throw new Error("demasiados intentos, esperá 10 minutos");
  if (String(clave || "") !== esperada) {
    cache.put("admin_fallos", String(fallos + 1), 600);
    Utilities.sleep(1000);
    throw new Error("clave incorrecta");
  }
  cache.remove("admin_fallos");
}

// devuelve a todos los alumnos con su actividad y avances. NUNCA devuelve las claves de los alumnos.
function getAdminAlumnos(claveAdmin) {
  verificarAdmin(claveAdmin);
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  if (!archivos || !archivos.hasNext()) throw new Error("no existe la planilla de alumnos");
  var values = SpreadsheetApp.open(archivos.next()).getSheets()[0].getDataRange().getValues();

  function iso(v) { var d = parseFecha(v); return d ? d.toISOString() : null; }
  var alumnos = [];
  var memo = { inicio: Date.now() }; // planes ya leídos en este pedido (y cuándo empezó, para no pasarse de tiempo)
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    if (!String(r[1] || "").trim()) continue;
    var pago = parseFecha(r[4]);
    var nivel = String(r[3] || "").trim().toUpperCase();
    alumnos.push({
      nombre: String(r[0] || "").trim(),
      email: String(r[1] || "").trim(),
      nivel: nivel,
      fechaPago: pago ? pago.toISOString() : null,
      vencimiento: pago ? new Date(pago.getTime() + UN_MES_MS).toISOString() : null,
      ultimoIngreso: iso(r[COL_ULTIMO - 1]),
      tiempoTotalSeg: Number(r[COL_TIEMPO - 1]) || 0,
      ingresos: Number(r[COL_INGRESOS - 1]) || 0,
      ultimaSesionSeg: Number(r[COL_ULTSESION - 1]) || 0,
      perfil: parseJSONSeguro(r[5]),
      registros: parseJSONSeguro(r[6]),
      historial: parseJSONSeguro(r[COL_HISTORIAL - 1]),
      diasSemana: diasPlanificados(nivel, String(r[0] || "").trim(), memo)
    });
  }
  return { ok: true, ahora: new Date().toISOString(), alumnos: alumnos, eventos: parseJSONSeguro(PropertiesService.getScriptProperties().getProperty("EVENTOS")) || {} };
}

// cuántos días por semana tiene planificados un alumno (para calcular su cumplimiento en el panel).
// Open/Pro: el plan del mes, igual para todos. Personalizado: la pestaña de ese alumno. 0 = no se pudo saber.
function diasPlanificados(nivel, nombre, memo) {
  try {
    var semanas;
    if (nivel === "PERSONALIZADO") {
      if (Date.now() - memo.inicio > 40000) return 0; // si hay muchísimos alumnos, no se alarga el pedido
      semanas = (planGuardado("PERSONALIZADO", nombre, false) || {}).semanas || []; // el mismo plan que ve el alumno, ya guardado en memoria
    } else if (nivel === "OPEN" || nivel === "PRO") {
      if (!memo[nivel]) memo[nivel] = { semanas: (planGuardado(nivel, "", false) || {}).semanas || [] };
      semanas = memo[nivel].semanas;
    } else return 0;
    if (!semanas.length) return 0;
    var cuentas = {}, mejor = 0, veces = 0;
    semanas.forEach(function (s) { var n = s.dias.length; cuentas[n] = (cuentas[n] || 0) + 1; if (cuentas[n] > veces || (cuentas[n] === veces && n > mejor)) { veces = cuentas[n]; mejor = n; } });
    return mejor; // la cantidad de días más común entre las semanas del plan
  } catch (err) { return 0; }
}

// el perfil del alumno, al cambiar de mes, manda acá el mes que cierra para no mezclarlo con el nuevo.
// Queda en la columna N (por mes) hasta que Gaby lo borre desde el panel.
function archivarMes(email, clave, mes, datosJson) {
  var res = buscarFilaAlumno(email, clave);
  if (!res.ok) return res;
  var mesNorm = String(mes || "").trim();
  if (!/^\d{4}-\d{2}$/.test(mesNorm)) return { ok: false, error: "mes invalido" };
  var datos = parseJSONSeguro(datosJson);
  if (!datos) return { ok: false, error: "datos invalidos" };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    asegurarEncabezadosAdmin(res.hoja);
    var celda = res.hoja.getRange(res.fila, COL_HISTORIAL);
    var hist = parseJSONSeguro(celda.getValue()) || {};
    hist[mesNorm] = datos;
    var txt = JSON.stringify(hist);
    if (txt.length > MAX_CELDA) return { ok: false, error: "historial lleno" };
    celda.setValue(txt);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

// borra registros de un alumno desde el panel.
// alcance: "todo" | "semana:N" (mes en curso) | "mes:AAAA-MM" (historial)
function adminBorrarRegistros(claveAdmin, email, alcance) {
  verificarAdmin(claveAdmin);
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  if (!archivos || !archivos.hasNext()) throw new Error("no existe la planilla de alumnos");
  var hoja = SpreadsheetApp.open(archivos.next()).getSheets()[0];
  var values = hoja.getDataRange().getValues();
  var emailNorm = String(email || "").trim().toLowerCase();
  var fila = 0;
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][1] || "").trim().toLowerCase() === emailNorm) { fila = i + 1; break; }
  }
  if (!fila) throw new Error("alumno no encontrado");

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    asegurarEncabezadosAdmin(hoja);
    var al = String(alcance || "");
    var reg = parseJSONSeguro(hoja.getRange(fila, 7).getValue()) || {};
    var hist = parseJSONSeguro(hoja.getRange(fila, COL_HISTORIAL).getValue()) || {};
    if (al === "todo") {
      reg = {}; hist = {};
    } else if (/^semana:\d+$/.test(al)) {
      var sem = al.split(":")[1];
      Object.keys(reg).forEach(function (k) {
        if (k.charAt(0) === "_") return;
        var p = k.split("|");
        if ((p[0] === "hecho" ? p[1] : p[0]) === sem) delete reg[k];
      });
    } else if (/^mes:\d{4}-\d{2}$/.test(al)) {
      delete hist[al.split(":")[1]];
    } else {
      throw new Error("alcance invalido");
    }
    hoja.getRange(fila, 7).setValue(Object.keys(reg).length ? JSON.stringify(reg) : "");
    hoja.getRange(fila, COL_HISTORIAL).setValue(Object.keys(hist).length ? JSON.stringify(hist) : "");
    hoja.getRange(fila, COL_REINICIO).setValue(String(new Date().getTime()));
  } finally { lock.releaseLock(); }
  return { ok: true };
}

// correr una sola vez desde el editor (idempotente): crea las carpetas nuevas de videos dentro de
// Drive > Complex 180 > Videos ejercicios, si todavía no existen.
function crearCarpetasVideos() {
  var base = subFolder(rootFolder(), "Videos ejercicios");
  if (!base) throw new Error('No existe la carpeta "Videos ejercicios"');
  ["Elongación", "Técnica de carrera"].forEach(function (n) {
    if (!subFolder(base, n)) base.createFolder(n);
  });
  return "listo";
}

// dato público de la página de inicio: cuántos alumnos están activos (plan vigente: pagaron en los últimos 30 días).
// Devuelve SOLO el número (sin nombres ni mails) y lo guarda 10 minutos para no leer la planilla en cada visita.
function getStatsPublicas() {
  var cache = CacheService.getScriptCache();
  var guardado = cache.get("stats_activos");
  if (guardado) return { ok: true, alumnos: Number(guardado) };
  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  var n = 0;
  if (archivos && archivos.hasNext()) {
    var values = SpreadsheetApp.open(archivos.next()).getSheets()[0].getDataRange().getValues();
    for (var i = 1; i < values.length; i++) {
      if (!String(values[i][1] || "").trim()) continue;
      var pago = parseFecha(values[i][4]);
      if (pago && new Date(pago.getTime() + UN_MES_MS) > new Date()) n++;
    }
  }
  cache.put("stats_activos", String(n), 600);
  return { ok: true, alumnos: n };
}

// Alta de una persona nueva desde "Ingresar > Soy nuevo": nombre + mail + los datos del formulario.
// Queda como PENDIENTE: sin clave ni fecha de pago, así que no puede entrar al plan hasta que Gaby la active
// (completando Clave, Nivel y Fecha de pago en "Alumnos - claves"). Si el mail ya existe no se toca nada.
function registrarAlumno(nombre, email, perfilJson) {
  var nom = String(nombre || "").trim().slice(0, 60);
  var mail = String(email || "").trim().toLowerCase();
  if (nom.length < 2) return { ok: false, error: "nombre invalido" };
  if (mail.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) return { ok: false, error: "email invalido" };
  var perfil = null;
  if (perfilJson) {
    if (String(perfilJson).length > 8000) return { ok: false, error: "datos invalidos" };
    perfil = parseJSONSeguro(perfilJson);
    if (!perfil || typeof perfil !== "object") return { ok: false, error: "datos invalidos" };
    // por seguridad no se aceptan links de archivos ni objetivos cargados desde afuera
    delete perfil.fotoPerfilUrl; delete perfil.fotoAptoUrl; delete perfil.metas;
  }
  if (!perfil) perfil = {};
  perfil.registrado = new Date().toISOString(); // cuándo se registró (lo ve Gaby en el panel)
  var cache = CacheService.getScriptCache();
  var porHora = Number(cache.get("reg_hora")) || 0;
  if (porHora >= 40) return { ok: false, error: "demasiados registros, probá más tarde" };

  var alumnosFolder = subFolder(rootFolder(), "Alumnos");
  var archivos = alumnosFolder ? alumnosFolder.getFilesByName("Alumnos - claves") : null;
  if (!archivos || !archivos.hasNext()) return { ok: false, error: "no configurado" };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var hoja = SpreadsheetApp.open(archivos.next()).getSheets()[0];
    var values = hoja.getDataRange().getValues();
    var ultima = 1; // fila (1-based) del último alumno cargado
    for (var i = 1; i < values.length; i++) {
      var m = String(values[i][1] || "").trim().toLowerCase();
      if (m) ultima = i + 1;
      if (m === mail) return { ok: true, existente: true };
    }
    // se escribe en la fila siguiente al último alumno (no se usa appendRow para no pisar columnas con fórmulas)
    hoja.getRange(ultima + 1, 1, 1, 7).setValues([[nom, mail, "", "", "", perfil ? JSON.stringify(perfil) : "", ""]]);
    cache.put("reg_hora", String(porHora + 1), 3600);
    cache.remove("stats_activos");
  } finally { lock.releaseLock(); }
  avisarRegistro(nom, mail, perfil);
  registrarEvento("registro");
  return { ok: true };
}

// Estadísticas anónimas de uso de la web: solo contadores por día (visitas, toques en "Unirme", clics a WhatsApp, registros).
// No guarda ningún dato personal. Se conservan los últimos 90 días y se ven en el panel del coach.
var EVENTOS_OK = ["visita", "unirme", "whatsapp", "plan", "registro"];
function registrarEvento(nombre) {
  nombre = String(nombre || "");
  if (EVENTOS_OK.indexOf(nombre) < 0) return { ok: false };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return { ok: false };
  try {
    var props = PropertiesService.getScriptProperties();
    var data = parseJSONSeguro(props.getProperty("EVENTOS")) || {};
    var hoy = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
    data[hoy] = data[hoy] || {};
    data[hoy][nombre] = (data[hoy][nombre] || 0) + 1;
    var dias = Object.keys(data).sort();
    while (dias.length > 90) delete data[dias.shift()];
    props.setProperty("EVENTOS", JSON.stringify(data));
  } finally { lock.releaseLock(); }
  return { ok: true };
}

// Mail a Gaby cuando alguien se registra. Si falta autorizar el envío o falla, no pasa nada: el registro ya quedó guardado.
function avisarRegistro(nombre, email, perfil) {
  try {
    var p = perfil || {};
    var plan = p.planInteres || "sin elegir";
    var dato = function (etq, v) { return String(v == null ? "" : v).trim() ? etq + ": " + String(v).trim() + "\n" : ""; };
    // link directo a su WhatsApp (si el número viene sin código de país se asume Argentina: 54 9)
    var num = String(p.whatsapp || "").replace(/\D/g, "").replace(/^0+/, "");
    if (num && !/^54/.test(num)) num = "549" + num.replace(/^(\d{2,4})15/, "$1");
    var wa = num ? "https://wa.me/" + num : "";
    var cuerpo =
      "Se registró una persona nueva en Elite Preparation y está pendiente de alta.\n\n" +
      "== PARA CONTACTARLA ==\n" +
      dato("Nombre", ((p.nombre || nombre) + " " + (p.apellido || "")).trim()) +
      dato("WhatsApp", p.whatsapp) + (wa ? "Abrir chat: " + wa + "\n" : "") +
      dato("Mail de ingreso (usar este para el alta)", email) +
      dato("Instagram", p.instagram) +
      "\n== PLAN ==\n" + dato("Plan que le interesa", plan) +
      "\n== DATOS ==\n" +
      dato("Edad", p.edad) + dato("Fecha de nacimiento", p.cumple) + dato("Sexo", p.sexo) +
      dato("Altura (cm)", p.altura) + dato("Peso (kg)", p.peso) +
      dato("Ciudad", p.ciudad) + dato("Nacionalidad", p.nacionalidad) +
      "\n== SALUD Y OBJETIVOS ==\n" +
      dato("Historial de entrenamiento", p.historialEntrenamiento) + dato("Lesiones", p.historialLesiones) +
      dato("Patologías", p.patologias) + dato("Objetivos", p.objetivos) + dato("Información extra", p.infoExtra) +
      "\n== QUÉ HACER ==\n" +
      "1) Escribile por WhatsApp (te llega también un mensaje suyo con el plan que quiere).\n" +
      "2) Pedile el comprobante de pago.\n" +
      "3) Dale el alta en la hoja \"Alumnos - claves\": completá Clave, Nivel (Open, Pro o Personalizado) y Fecha de pago en su fila.\n";
    MailApp.sendEmail(MAIL_AVISOS, "Nuevo registro: " + nombre + " quiere " + plan, cuerpo);
  } catch (err) {}
}

// Ejecutá esta función UNA vez desde el editor (botón Ejecutar) para autorizar el envío de mails.
function autorizarMails() {
  MailApp.sendEmail(MAIL_AVISOS, "Elite Preparation: avisos activados", "Listo, desde ahora te llega un mail por cada registro nuevo.");
}

// ---- Copia de seguridad semanal ----
// Copia "Alumnos - claves" y las planificaciones (OPEN, PRO, Personalizada) a Complex 180 > Copias de seguridad,
// con la fecha en el nombre. Se conservan las últimas 8 copias de cada archivo (las más viejas van a la papelera).
// Se instala una sola vez con instalarCopiaSemanal() y corre sola los domingos de madrugada.
function copiaDeSeguridad() {
  var raiz = rootFolder();
  var carpeta = subFolder(raiz, "Copias de seguridad") || raiz.createFolder("Copias de seguridad");
  var fecha = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
  var archivos = [];
  var alumnos = subFolder(raiz, "Alumnos");
  if (alumnos) { var it = alumnos.getFilesByName("Alumnos - claves"); if (it.hasNext()) archivos.push(it.next()); }
  var plan = subFolder(raiz, "Planificaciones");
  if (plan) {
    ["OPEN", "PRO", "PERSONALIZADO"].forEach(function (n) {
      var c = subFolder(plan, n);
      if (!c) return;
      var fs = c.getFilesByType(MimeType.GOOGLE_SHEETS);
      while (fs.hasNext()) { var f = fs.next(); if (f.getName().indexOf("(auto)") < 0) archivos.push(f); }
    });
  }
  archivos.forEach(function (f) {
    var base = f.getName();
    f.makeCopy(base + " - copia " + fecha, carpeta);
    var copias = [], it2 = carpeta.getFiles();
    while (it2.hasNext()) { var c2 = it2.next(); if (c2.getName().indexOf(base + " - copia ") === 0) copias.push(c2); }
    copias.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
    copias.slice(4).forEach(function (c3) { c3.setTrashed(true); });
  });
  Logger.log("Copias de seguridad hechas: " + archivos.length);
}

function instalarCopiaSemanal() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "copiaDeSeguridad") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("copiaDeSeguridad").timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  Logger.log("Copia semanal instalada: domingos a las 3 de la madrugada.");
}

// prueba sin tocar datos reales: copia la hoja de un alumno a un archivo temporal, vuelca registros de mentira de dos meses y lo borra
function pruebaCopiaRegistros() {
  var plan = subFolder(rootFolder(), "Planificaciones");
  var carpeta = subFolder(plan, "PERSONALIZADO");
  var archivo = carpeta.getFilesByName("Planificacion Personalizada");
  archivo = archivo.hasNext() ? archivo.next() : carpeta.getFilesByType(MimeType.GOOGLE_SHEETS).next();
  var origen = buscarHojaPorNombre(SpreadsheetApp.open(archivo), "NADIA");
  var temp = SpreadsheetApp.create("TEMP prueba registros");
  try {
    var copia = origen.copyTo(temp);
    var v = copia.getDataRange().getValues();
    var sem = parseInt(String(v[1][0]).replace(/\D/g, ""), 10) || 1;
    var dia = /^\d+$/.test(String(v[1][1])) ? "Día " + v[1][1] : String(v[1][1]);
    var ej = String(v[1][3]);
    var logNov = { _mes: "2026-11" };
    logNov["hecho|" + sem + "|" + dia] = { hecho: "1", f: "2026-11-02", rpe: 7 };
    logNov[sem + "|" + dia + "|" + ej] = { sets: [{ r: "10", k: "30" }], hechoTxt: "S1 10 x 30kg", ok: true };
    var hist = { "2026-10": {} };
    hist["2026-10"]["hecho|" + sem + "|" + dia] = { hecho: "1", f: "2026-10-27" };
    hist["2026-10"][sem + "|" + dia + "|" + ej] = { sets: [{ r: "10", k: "20" }], hechoTxt: "S1 10 x 20kg", ok: true };
    volcarRegistrosEnHoja(copia, logNov, hist);
    volcarRegistrosEnHoja(copia, logNov, hist); // segunda vez: no debe duplicar columnas
    var r = copia.getDataRange().getValues();
    Logger.log("columnas antes: " + v[0].length + " / despues: " + r[0].length);
    Logger.log("encabezados nuevos: " + JSON.stringify(r[0].slice(v[0].length)));
    Logger.log("fila 2 nuevas: " + JSON.stringify(r[1].slice(v[0].length)));
    // mes siguiente: aparece un bloque nuevo a la IZQUIERDA y lo anterior no se toca
    var logDic = { _mes: "2026-12" };
    logDic["hecho|" + sem + "|" + dia] = { hecho: "1", f: "2026-12-03" };
    var hist2 = JSON.parse(JSON.stringify(hist)); hist2["2026-11"] = logNov;
    volcarRegistrosEnHoja(copia, logDic, hist2);
    var r2 = copia.getDataRange().getValues();
    Logger.log("con diciembre, encabezados: " + JSON.stringify(r2[0].slice(v[0].length).filter(function (h) { return /Día hecho/.test(h); })));
    Logger.log("fila 2 (dic | nov | oct): " + JSON.stringify(r2[1].slice(v[0].length)));
    Logger.log("la web ve lo mismo: " + (JSON.stringify(parsePlanificacion(copia)) === JSON.stringify(parsePlanificacion(origen))));
  } finally {
    DriveApp.getFileById(temp.getId()).setTrashed(true);
  }
}

// =============================================================
// Porcentajes de carga: "Marcas" por alumno y ejercicio -> columna "Cargas" calculada
// =============================================================
// % del 1RM que corresponde a una marca hecha a N repeticiones (tabla habitual; se puede editar en la pestaña "Tabla %")
var TABLA_PCT = [[1, 1], [2, 0.95], [3, 0.93], [4, 0.9], [5, 0.87], [6, 0.85], [7, 0.83], [8, 0.8], [9, 0.77], [10, 0.75], [12, 0.67]];

function colLetra(n) {
  var s = "";
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// crea (si faltan) las pestañas "Tabla %" y "Marcas" en la planilla del Plan Personalizado
function prepararMarcas(libro) {
  var tabla = libro.getSheetByName("Tabla %");
  if (!tabla) {
    tabla = libro.insertSheet("Tabla %");
    tabla.getRange(1, 1, 1, 2).setValues([["Repeticiones de la marca", "% de tu 1RM"]]).setFontWeight("bold");
    tabla.getRange(2, 1, TABLA_PCT.length, 2).setValues(TABLA_PCT);
    tabla.getRange(2, 2, TABLA_PCT.length, 1).setNumberFormat("0%");
    tabla.getRange(1, 4, 2, 1).setValues([["Redondear cargas a (kg)"], [2.5]]);
    tabla.getRange(1, 4).setFontWeight("bold");
    tabla.setColumnWidth(1, 190); tabla.setColumnWidth(2, 110); tabla.setColumnWidth(4, 190);
  }
  var marcas = libro.getSheetByName("Marcas");
  if (!marcas) {
    marcas = libro.insertSheet("Marcas");
    marcas.getRange(1, 1, 1, 5).setValues([["Alumno", "Ejercicio", "Reps de la marca (3 o 5)", "Kg levantados", "1RM estimado (kg)"]]).setFontWeight("bold");
    var f = [];
    for (var i = 2; i <= 1000; i++) f.push(['=IF(OR(C' + i + '="",D' + i + '=""),"",IFERROR(ROUND(D' + i + "/VLOOKUP(C" + i + ",'Tabla %'!$A:$B,2,FALSE),1),\"revisá las reps\"))"]);
    marcas.getRange(2, 5, f.length, 1).setFormulas(f);
    marcas.setFrozenRows(1);
    marcas.setColumnWidth(1, 130); marcas.setColumnWidth(2, 260); marcas.setColumnWidth(3, 170); marcas.setColumnWidth(4, 120); marcas.setColumnWidth(5, 140);
  }
}

// En la pestaña de un alumno: agrega la columna "% 1RM" y deja en "Cargas" la fórmula que calcula los kilos,
// solo en las celdas de Cargas que están vacías (lo que ya escribiste a mano no se toca). También carga en "Marcas"
// los ejercicios de ese alumno para que solo complete reps y kilos. Se puede correr las veces que haga falta.
function activarPorcentajes(hoja, nombre) {
  nombre = nombre || hoja.getName();
  var libro = hoja.getParent();
  prepararMarcas(libro);
  var ult = hoja.getLastColumn();
  var enc = hoja.getRange(1, 1, 1, ult).getValues()[0].map(function (h) { return String(h).trim(); });
  var ultPlan = 0;
  enc.forEach(function (h, i) { if (h && h.indexOf("Alumno · ") !== 0) ultPlan = i + 1; });
  var colCarga = -1, colPct = -1, colBloque = -1;
  enc.forEach(function (h, i) {
    if (i >= 6 && /^(carga|cargas|peso|pesos|kg)$/i.test(h)) colCarga = i + 1;
    if (i >= 6 && /^bloque$/i.test(h)) colBloque = i + 1;
    if (h === "% 1RM") colPct = i + 1;
  });
  if (colCarga < 0) { hoja.insertColumnAfter(ultPlan); ultPlan++; colCarga = ultPlan; hoja.getRange(1, colCarga).setValue("Cargas").setFontWeight("bold"); }
  if (colPct < 0) { hoja.insertColumnAfter(ultPlan); ultPlan++; colPct = ultPlan; hoja.getRange(1, colPct).setValue("% 1RM").setFontWeight("bold"); }
  SpreadsheetApp.flush();

  var datos = hoja.getDataRange().getValues();
  var P = colLetra(colPct);
  var alumnoTxt = String(nombre).replace(/"/g, '""');
  var ejercicios = {}, orden = [];
  for (var i = 1; i < datos.length; i++) {
    var ej = String(datos[i][3] || "").trim();
    if (!ej) continue;
    var bloque = colBloque > 0 ? String(datos[i][colBloque - 1] || "").trim() : "";
    if (!/^movilidad/i.test(bloque) && !ejercicios[ej]) { ejercicios[ej] = true; orden.push(ej); }
    if (/^movilidad/i.test(bloque)) continue; // la movilidad no lleva porcentajes
    var celda = hoja.getRange(i + 1, colCarga);
    if (String(celda.getValue()) === "" && !celda.getFormula()) {
      var marca = 'MAXIFS(Marcas!$E:$E,Marcas!$A:$A,"' + alumnoTxt + '",Marcas!$B:$B,$D' + (i + 1) + ')';
      var pct = 'IF(' + P + (i + 1) + '<=1,' + P + (i + 1) + ',' + P + (i + 1) + '/100)';
      celda.setFormula('=IF(' + P + (i + 1) + '="","",IF(' + marca + "=0,\"sin marca\",ROUND(" + marca + "*" + pct + "/'Tabla %'!$D$2,0)*'Tabla %'!$D$2&\"kg\"))");
    }
  }
  // ejercicios de este alumno que todavía no están en "Marcas"
  var marcas = libro.getSheetByName("Marcas");
  var ultM = Math.max(marcas.getLastRow(), 1);
  var existentes = {};
  if (ultM > 1) marcas.getRange(2, 1, ultM - 1, 2).getValues().forEach(function (r) { existentes[String(r[0]).trim().toLowerCase() + "|" + String(r[1]).trim().toLowerCase()] = true; });
  var nuevas = orden.filter(function (e) { return !existentes[String(nombre).trim().toLowerCase() + "|" + e.toLowerCase()]; }).map(function (e) { return [nombre, e]; });
  var filaNueva = 2;
  var colA = ultM > 1 ? marcas.getRange(2, 1, ultM - 1, 1).getValues() : [];
  for (var k = 0; k < colA.length; k++) if (String(colA[k][0]) !== "") filaNueva = k + 3; // primera fila libre después de la última con alumno
  if (nuevas.length) marcas.getRange(filaNueva, 1, nuevas.length, 2).setValues(nuevas);
  return { colPct: colPct, colCarga: colCarga, ejercicios: orden.length, nuevas: nuevas.length };
}

// activa los porcentajes en todas las pestañas de alumnos (las que empiezan con "Semana"); se puede repetir sin problema
function activarPorcentajesTodos() {
  var libro = planillaPersonalizada();
  var hechas = [];
  libro.getSheets().forEach(function (h) {
    var n = h.getName();
    if (n === "Marcas" || n === "Tabla %" || n.indexOf("BORRADOR") === 0) return;
    if (!/^semana/i.test(String(h.getRange(1, 1).getValue()).trim())) return;
    activarPorcentajes(h, n);
    hechas.push(n);
  });
  Logger.log("Porcentajes activados en: " + hechas.join(", "));
}

// prueba sin tocar datos reales: copia la pestaña de un alumno a un archivo temporal, carga una marca y comprueba las cargas
function pruebaPorcentajes() {
  var origen = buscarHojaPorNombre(planillaPersonalizada(), "NADIA");
  var temp = SpreadsheetApp.create("TEMP prueba porcentajes");
  try {
    var copia = origen.copyTo(temp);
    var antes = parsePlanificacion(copia);
    var r = activarPorcentajes(copia, "NADIA");
    Logger.log("activado: " + JSON.stringify(r));
    var libro = copia.getParent();
    var marcas = libro.getSheetByName("Marcas");
    var datos = copia.getDataRange().getValues();
    var colPct = datos[0].indexOf("% 1RM") + 1;
    // un ejercicio cuya carga estaba vacía (ahí se puso la fórmula)
    var fila = 0, primera = "";
    for (var i = 1; i < datos.length; i++) {
      if (String(datos[i][3]).trim() && copia.getRange(i + 1, r.colCarga).getFormula()) { fila = i + 1; primera = String(datos[i][3]).trim(); break; }
    }
    var filaMarca = 0, mv = marcas.getRange(2, 2, marcas.getLastRow() - 1, 1).getValues();
    for (var q = 0; q < mv.length; q++) if (String(mv[q][0]).trim() === primera) { filaMarca = q + 2; break; }
    marcas.getRange(filaMarca, 3, 1, 2).setValues([[5, 80]]); // 5 reps x 80 kg
    SpreadsheetApp.flush();
    Logger.log("1RM estimado de '" + primera + "': " + marcas.getRange(filaMarca, 5).getValue());
    copia.getRange(fila, colPct).setValue(75);
    SpreadsheetApp.flush();
    var despues = parsePlanificacion(copia);
    var ej = null;
    despues.forEach(function (s) { s.dias.forEach(function (d) { d.ejercicios.forEach(function (e) { if (e.nombre === primera && !ej) ej = e; }); }); });
    Logger.log("carga calculada de '" + primera + "' con 75%: " + (ej ? ej.carga : "(no encontrada)"));
    var conCarga = antes.map(function (s) { return s.dias.map(function (d) { return d.ejercicios.filter(function (e) { return e.carga; }).length; }); });
    var conCargaDesp = despues.map(function (s) { return s.dias.map(function (d) { return d.ejercicios.filter(function (e) { return e.carga && e.carga !== "sin marca"; }).length; }); });
    Logger.log("cargas escritas a mano antes: " + JSON.stringify(conCarga));
    Logger.log("cargas escritas a mano después: " + JSON.stringify(conCargaDesp));
    Logger.log("pestañas del libro de prueba: " + libro.getSheets().map(function (h) { return h.getName(); }).join(" | "));
  } finally {
    DriveApp.getFileById(temp.getId()).setTrashed(true);
  }
}

// =============================================================
// Generador de mesociclo de 6 semanas (queda en una pestaña BORRADOR para revisar; el alumno no la ve)
// =============================================================
// Cómo se usa: en la pestaña "Progresión" escribir el nombre del alumno en B2 y correr generarMesociclo().
var PROGRESION_INICIAL = [
  ["Alumno a generar", "NADIA"],
  ["Redondear cargas a (kg)", 1],
  ["Arranque % tren inferior", 65],
  ["Arranque % tren superior", 70],
  ["Subida semanal hombre inferior (puntos)", 4],
  ["Subida semanal hombre superior (puntos)", 2],
  ["Subida semanal mujer inferior (puntos)", 3],
  ["Subida semanal mujer superior (puntos)", 1],
  ["Descarga (semana 6) vuelve a la carga de la semana", 3]
];
// semana, series, repeticiones
var ESQUEMA_MESO = [[1, 4, 10], [2, 4, 9], [3, 4, 8], [4, 4, 7], [5, 4, 6], [6, 3, 8]];

function prepararProgresion(libro) {
  var h = libro.getSheetByName("Progresión");
  if (!h) {
    h = libro.insertSheet("Progresión");
    h.getRange(1, 1, 1, 2).setValues([["Regla", "Valor"]]).setFontWeight("bold");
    h.getRange(2, 1, PROGRESION_INICIAL.length, 2).setValues(PROGRESION_INICIAL);
    h.setColumnWidth(1, 330); h.setColumnWidth(2, 120);
  }
  var t = libro.getSheetByName("Tipos");
  if (!t) {
    t = libro.insertSheet("Tipos");
    t.getRange(1, 1, 1, 2).setValues([["Ejercicio", "Tipo (Inferior / Superior / Sin progresión)"]]).setFontWeight("bold");
    t.setColumnWidth(1, 280); t.setColumnWidth(2, 290);
  }
  return h;
}

function adivinarTipo(ejercicio, bloque) {
  if (/movilidad|a[eé]robico|zona media|core|elongaci/i.test(bloque)) return "Sin progresión";
  var e = String(ejercicio).toLowerCase();
  if (/sentadilla|prensa|cu[aá]driceps|isquio|gl[uú]teo|hip thrust|peso muerto|estocada|zancada|gemelo|aductor|abducc|camilla|sill[oó]n|b[uú]lgara|step up/.test(e)) return "Inferior";
  if (/press|remo |remo$|dorsal|vuelo|face|curl|tr[ií]ceps|b[ií]ceps|dominada|militar|pecho|fondos|jal[oó]n/.test(e)) return "Superior";
  return "Sin progresión";
}

function sexoDelAlumno(nombre) {
  var libro = planillaAlumnos();
  if (!libro) return "";
  var v = libro.getSheets()[0].getDataRange().getValues();
  var buscado = String(nombre).trim().toLowerCase();
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]).trim().toLowerCase() !== buscado) continue;
    var s = String((parseJSONSeguro(v[i][5]) || {}).sexo || "").toLowerCase();
    if (/muj|fem|^f$/.test(s)) return "mujer";
    if (/hom|mas|var|^m$/.test(s)) return "hombre";
    return "";
  }
  return "";
}

// Toma la primera semana del plan del alumno y arma las 6 semanas en "BORRADOR <nombre>". No modifica el plan actual.
function generarMesocicloEn(libro, origen, nombre, sexo) {
  prepararMarcas(libro);
  var reglas = {};
  prepararProgresion(libro).getDataRange().getValues().forEach(function (f) { reglas[String(f[0])] = f[1]; });
  function regla(i) { return Number(reglas[PROGRESION_INICIAL[i][0]]); }
  var redondeo = regla(1) || 1;
  var arranque = { Inferior: regla(2), Superior: regla(3) };
  var subida = sexo === "mujer" ? { Inferior: regla(6), Superior: regla(7) } : { Inferior: regla(4), Superior: regla(5) };
  var semanaDescarga = regla(8) || 3;

  var datos = valoresDelPlan(origen);
  var enc = datos[0].map(function (h) { return String(h).trim(); });
  function columna(re) { for (var i = 6; i < enc.length; i++) if (re.test(enc[i])) return i; return -1; }
  var cBloque = columna(/^bloque$/i), cCarga = columna(/^(carga|cargas|peso|pesos|kg)$/i), cPct = enc.indexOf("% 1RM");
  if (cCarga < 0) { cCarga = enc.length; enc.push("Cargas"); }
  if (cPct < 0) { cPct = enc.length; enc.push("% 1RM"); }

  // la primera semana del plan actual, con el día y el foco completos en cada fila
  var base = [], primera = "", dia = "", foco = "", semanaFila = "";
  for (var i = 1; i < datos.length; i++) {
    var r = datos[i].slice();
    var m = /\d+/.exec(String(r[0]));
    if (m) semanaFila = m[0];
    if (!String(r[3] || "").trim()) continue;
    if (!primera) primera = semanaFila;
    if (semanaFila !== primera) continue;
    if (String(r[1]).trim()) { dia = r[1]; foco = ""; }
    if (String(r[2]).trim()) foco = r[2];
    r[1] = dia; r[2] = foco;
    while (r.length < enc.length) r.push("");
    base.push(r);
  }
  if (!base.length) throw new Error("el plan de " + nombre + " no tiene ejercicios");

  // tipo de cada ejercicio: lo que diga la pestaña "Tipos"; lo nuevo se agrega con una sugerencia para corregir
  var hTipos = libro.getSheetByName("Tipos"), tipos = {};
  hTipos.getDataRange().getValues().slice(1).forEach(function (f) { tipos[String(f[0]).trim().toLowerCase()] = String(f[1]).trim(); });
  var nuevos = [];
  base.forEach(function (r) {
    var ej = String(r[3]).trim(), k = ej.toLowerCase();
    if (tipos[k] === undefined) { tipos[k] = adivinarTipo(ej, cBloque >= 0 ? String(r[cBloque]) : ""); nuevos.push([ej, tipos[k]]); }
  });
  if (nuevos.length) hTipos.getRange(hTipos.getLastRow() + 1, 1, nuevos.length, 2).setValues(nuevos);

  // ejercicios que todavía no están en "Marcas"
  var marcas = libro.getSheetByName("Marcas");
  var mv = marcas.getRange(2, 1, 999, 2).getValues(), tiene = {}, libre = 0;
  mv.forEach(function (f, ix) { if (String(f[0]) !== "") { tiene[String(f[0]).toLowerCase() + "|" + String(f[1]).toLowerCase()] = true; libre = ix + 1; } });
  var faltan = [], vistos = {};
  base.forEach(function (r) {
    var ej = String(r[3]).trim(), k = ej.toLowerCase();
    if (tipos[k] !== "Sin progresión" && !vistos[k] && !tiene[nombre.toLowerCase() + "|" + k]) faltan.push([nombre, ej]);
    vistos[k] = true;
  });
  if (faltan.length) marcas.getRange(libre + 2, 1, faltan.length, 2).setValues(faltan);

  var titulo = "BORRADOR " + nombre;
  var viejo = libro.getSheetByName(titulo);
  if (viejo) libro.deleteSheet(viejo); // solo se reemplaza el borrador anterior
  var hoja = libro.insertSheet(titulo);

  var filas = [enc], colP = colLetra(cPct + 1), revisar = 0;
  var tabla = {}; TABLA_PCT.forEach(function (p) { tabla[p[0]] = p[1] * 100; });
  tabla[11] = 71;
  ESQUEMA_MESO.forEach(function (esq) {
    var semana = esq[0], series = esq[1], reps = esq[2];
    var paso = semana === 6 ? semanaDescarga - 1 : semana - 1;
    base.forEach(function (orig) {
      var r = orig.slice();
      r[0] = semana;
      var ej = String(r[3]).trim(), tipo = tipos[ej.toLowerCase()];
      if (tipo === "Inferior" || tipo === "Superior") {
        var pct = arranque[tipo] + paso * subida[tipo];
        r[4] = series; r[5] = reps; r[cPct] = pct;
        if (tabla[reps] && pct > tabla[reps]) revisar++;
        var n = filas.length + 1; // fila de la hoja
        var marca = 'MAXIFS(Marcas!$E:$E,Marcas!$A:$A,"' + nombre.replace(/"/g, '""') + '",Marcas!$B:$B,$D' + n + ')';
        var manual = String(orig[cCarga] || "sin marca").replace(/"/g, '""');
        r[cCarga] = "=IF(" + marca + '=0,"' + manual + '",ROUND(' + marca + "*" + colP + n + "/100/" + redondeo + ",0)*" + redondeo + '&"kg")';
      } else {
        r[cPct] = "";
      }
      filas.push(r);
    });
  });
  if (filas.length > hoja.getMaxRows()) hoja.insertRowsAfter(hoja.getMaxRows(), filas.length - hoja.getMaxRows());
  hoja.getRange(1, 1, filas.length, enc.length).setValues(filas); // setValues respeta las fórmulas que empiezan con "="
  hoja.getRange(1, 1, 1, enc.length).setFontWeight("bold");
  hoja.setFrozenRows(1);
  SpreadsheetApp.flush();
  return { pestana: titulo, filas: filas.length - 1, ejerciciosPorSemana: base.length, marcasPorCargar: faltan.length, aRevisar: revisar, sexo: sexo || "sin dato (se usó hombre)" };
}

function generarMesociclo() {
  var libro = planillaPersonalizada();
  prepararMarcas(libro);
  var nombre = String(prepararProgresion(libro).getRange(2, 2).getValue()).trim();
  var origen = buscarHojaPorNombre(libro, nombre);
  if (!origen) throw new Error('No hay una pestaña llamada "' + nombre + '" (escribila en Progresión, celda B2)');
  Logger.log("Mesociclo generado: " + JSON.stringify(generarMesocicloEn(libro, origen, origen.getName(), sexoDelAlumno(origen.getName()))));
}

// prueba sobre una copia temporal, sin tocar la planilla real
function pruebaMesociclo() {
  var real = buscarHojaPorNombre(planillaPersonalizada(), "NADIA");
  var temp = SpreadsheetApp.create("TEMP prueba mesociclo");
  try {
    var copia = real.copyTo(temp);
    var antes = JSON.stringify(parsePlanificacion(copia));
    var res = generarMesocicloEn(temp, copia, "NADIA", "mujer");
    Logger.log("MESO resultado: " + JSON.stringify(res));
    var tipos = temp.getSheetByName("Tipos").getDataRange().getValues().slice(1);
    ["Inferior", "Superior", "Sin progresión"].forEach(function (t) {
      Logger.log("MESO " + t + ": " + tipos.filter(function (f) { return f[1] === t; }).map(function (f) { return f[0]; }).join(", "));
    });
    var inf = tipos.filter(function (f) { return f[1] === "Inferior"; })[0][0];
    var marcas = temp.getSheetByName("Marcas");
    var mv = marcas.getRange(2, 2, 300, 1).getValues();
    for (var i = 0; i < mv.length; i++) if (mv[i][0] === inf) { marcas.getRange(i + 2, 3, 1, 2).setValues([[5, 87]]); break; } // 1RM = 100
    SpreadsheetApp.flush();
    var plan = parsePlanificacion(temp.getSheetByName("BORRADOR NADIA"));
    Logger.log("MESO semanas: " + plan.length + " | días por semana: " + plan.map(function (s) { return s.dias.length; }).join(","));
    var serie = plan.map(function (s) {
      var x = null;
      s.dias.forEach(function (d) { d.ejercicios.forEach(function (e) { if (!x && e.nombre === inf) x = e; }); });
      return x ? x.series + "x" + x.reps + " " + x.carga : "-";
    });
    Logger.log("MESO " + inf + " (1RM 100, mujer inferior): " + serie.join(" | "));
    Logger.log("MESO plan original sin cambios: " + (antes === JSON.stringify(parsePlanificacion(copia))));
  } finally {
    DriveApp.getFileById(temp.getId()).setTrashed(true);
  }
}
