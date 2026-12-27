// Bakerland: la infraestructura como una ciudad en redondo. Cada edificio reúne los procesos de lo suyo (`estados.js`), con lo que
// dicen los agentes en /api/maquina. Tocar uno acerca la cámara y abre su cédula; en la URL va cuál (?e=edificio).
import { api, el, hora, listaMaquinas, poner } from "../util.js";
import { descripcion } from "../procesos.js";
import { EDIFICIOS, pendientes, repartir, TEXTO, urgencia } from "./estados.js";

const CADA = 8000;     // ms entre consultas: un servicio que se cae no deja latido, así que /api/eventos no lo avisa
const ESPERA = 8000;   // lo que se espera a una máquina, igual que en la hoja «Máquinas»
const INTENTOS = 2;    // fallas seguidas antes de apagar su mitad de la ciudad: una sola puede ser la red
const GENERAL = { r: 0, z: 1.6, el: 19, d: 70, angosta: 104, tope: 1.22 };
const LUGAR = {
  cerca: 2, lejos: 240, lejania: 30, fondo: 0xf0a583, aire: [.93, .66, .55], bruma: { antes: 0, largo: 130, tope: .62 },
  sombra: { ancho: 40, alto: 32, centro: 2, dista: 80, hasta: 170 }, sinSombra: /^(cerros|nubes|campo|rio|terreno)/, vidrio: "edif linneo",
  cielo: [[.97, .72, .54], [.92, .55, .47], [.52, .33, .53], [.23, .21, .40]],
};

const $ = (id) => document.getElementById(id);
const lienzo = $("escena"), cedula = $("cedula"), nav = $("edificios"), abrir = $("abrir"), aviso = $("aviso"), resumen = $("resumen");
const reducido = matchMedia("(prefers-reduced-motion: reduce)");
let maquinas = [], ciudad = repartir([]), edificio = "", escena = null, panel = "", pintado = "", resumido = "", listado = "";

// ---------------------------------------------------------------- lo que se lee

const NUM = ["", "", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve"];
const GRUPOS = [["fallo", "Una falla", "fallas"], ["atrasado", "Uno atrasado", "atrasados"], ["espera", "Uno espera tu visto bueno", "esperan tu visto bueno"]];
const nombreDe = (s) => s.proceso || s.nombre;
const boton = (id, ...hijos) => el("button", { type: "button", onclick: () => ir(id) }, ...hijos);

function pintarResumen() {
  const todos = pendientes(ciudad), mudas = maquinas.filter(m => m.muda), listas = maquinas.filter(m => m.visto).length;
  const van = ciudad.estacion.procesos.filter(s => s.estado === "desplegando").map(s => s.proyecto);
  const firma = JSON.stringify([todos.map(s => [s.edificio, nombreDe(s), s.animo]), mudas.map(m => m.nombre), listas, van]);
  if (firma === resumido) return;  // el lector de pantalla solo oye los cambios
  resumido = firma;
  const lineas = GRUPOS.flatMap(([a, uno, varios]) => {
    const ss = todos.filter(s => s.animo === a); if (!ss.length) return [];
    return [el("p", { "data-animo": a }, el("strong", {}, ss.length === 1 ? `${uno}: ` : `${NUM[ss.length] ?? ss.length} ${varios}: `), ss.slice(0, 4).map((s, i) => [i ? ", " : "", boton(s.edificio, `${EDIFICIOS[s.edificio].nombre} (${nombreDe(s)})`)]), ss.length > 4 && ` y ${ss.length - 4} más`)];
  });
  for (const m of mudas) lineas.unshift(el("p", { "data-animo": "fallo" }, el("strong", {}, `${m.nombre} no contesta`), m.visto ? `, último dato: ${hora(m.visto)}` : ""));
  if (!lineas.length) lineas.push(el("p", {}, listas ? "Todo en orden." : "Preguntando a las máquinas…"));
  if (van.length) lineas.push(el("p", {}, "Desplegando: ", boton("estacion", van.join(", "))));
  poner(resumen, lineas);
}

function pintarNav() {
  const es = Object.values(ciudad).sort((a, b) => (urgencia(a.animo) > 2 ? 9 : urgencia(a.animo)) - (urgencia(b.animo) > 2 ? 9 : urgencia(b.animo)));  // lo urgente arriba; lo demás, en su lugar de siempre
  const firma = es.map(e => e.id + e.animo).join() + edificio;
  if (firma === listado) return;  // rehacerla en cada consulta le quitaría el foco a quien la recorre
  listado = firma;
  const enfocado = nav.contains(document.activeElement) ? document.activeElement.dataset.id : "";
  poner(nav.firstElementChild, es.map(e => el("li", {}, el("button", { type: "button", "data-id": e.id, "data-animo": e.animo, "aria-current": e.id === edificio && "true", onclick: () => ir(e.id) },
    el("span", {}, e.nombre), el("span", {}, e.id === "reloj" && e.animo === "corre" ? "A tiempo" : e.procesos.length || e.animo === "nadie" ? TEXTO[e.animo] : "Sin procesos")))));
  if (enfocado) nav.querySelector(`[data-id="${enfocado}"]`)?.focus();
}

const gb = (n) => n >= 100 ? Math.round(n).toLocaleString("es-MX") : (Math.round(n * 10) / 10).toLocaleString("es-MX");
function medidor(nombre, usado, total) {
  return [el("dt", {}, nombre), el("dd", {}, `${gb(usado)} de ${gb(total)} GB`), el("dd", { class: "barra" }, el("meter", { min: 0, max: total, high: total * .9, value: usado, "aria-label": nombre }))];
}
function medidas(id) {
  const con = (f) => maquinas.filter(m => !m.muda && m.recursos).flatMap(f);
  if (id === "silos") return con(({ nombre, recursos: r }) => [r.disco && medidor(`Disco de ${nombre}`, r.disco.total_gb - r.disco.libre_gb, r.disco.total_gb), r.gpu?.vram_total_gb && medidor("Memoria de video", r.gpu.vram_usada_gb, r.gpu.vram_total_gb)]);
  if (id === "caldera") return con(({ nombre, recursos: r }) => [r.gpu && [el("dt", {}, "GPU"), el("dd", {}, `${Math.round(r.gpu.uso)} %, a ${Math.round(r.gpu.temperatura)} °C`)], [el("dt", {}, `Procesador de ${nombre}`), el("dd", {}, `${Math.round(r.cpu)} %`)], medidor(`Memoria de ${nombre}`, r.ram_total_gb - r.ram_libre_gb, r.ram_total_gb)]);
  return [];
}

function fila(s, id) {
  const deQuien = id === "estacion" || id === "reloj" || id === "central" || id === "tunel" || id === "silos" ? s.proyecto : "";
  const cuando = s.desde && `${s.proceso ? "última" : "desde"} ${hora(s.desde)}`, sigue = id === "reloj" && s.siguiente && `sigue ${hora(s.siguiente)}`;
  const que = descripcion(s);
  return el("li", { "data-animo": s.animo },
    el("p", {}, el("strong", {}, deQuien && deQuien !== "bakery" ? `${deQuien}, ${nombreDe(s)}` : nombreDe(s)), el("span", {}, TEXTO[s.animo])),
    que && el("p", {}, que),
    el("p", { class: "fuente" }, [s.maquina, s.detalle, cuando, sigue].filter(Boolean).join(" · ")));
}

function pintarCedula(foco) {
  const e = ciudad[edificio];
  if (!e) return;
  const filas = medidas(e.id).filter(Boolean), firma = JSON.stringify([e.id, e.animo, e.procesos, filas.length, maquinas.map(m => [m.muda, e.id === "silos" || e.id === "caldera" ? m.recursos : 0])]);
  if (firma === pintado && !foco) return;
  const misma = JSON.parse(pintado || "[]")[0] === e.id, arriba = misma ? cedula.scrollTop : 0, activo = misma && cedula.contains(document.activeElement) ? document.activeElement.dataset.k : "";
  pintado = firma;
  poner(cedula,
    el("button", { type: "button", class: "volver", "data-k": "volver", onclick: () => ir("") }, "Volver a la ciudad"),
    el("div", {}, el("h2", { tabindex: "-1", "data-k": "h2" }, e.nombre), el("p", { class: "que" }, e.que)),
    e.animo === "nadie" && el("p", { "data-animo": "nadie" }, el("strong", {}, "Su máquina no contesta."), " Lo de abajo es lo último que dijo."),
    filas.length > 0 && el("dl", { class: "datos medidas" }, filas),
    e.procesos.length ? el("ul", { class: "procesos" }, e.procesos.map(s => fila(s, e.id))) : !filas.length && el("p", {}, "Nada corriendo aquí por ahora."),
    el("div", { class: "pie" },
      e.entrar && el("a", { class: "boton", "data-k": "entrar", href: e.entrar, onclick: entrar }, `Entrar a ${e.nombre}`),
      el("a", { class: "boton", "data-k": "maquinas", href: `${panel}/#maquinas` }, e.id === "estacion" ? "Dar visto bueno en el panel" : "Ver en el panel")));
  cedula.scrollTop = arriba;
  if (activo) cedula.querySelector(`[data-k="${activo}"]`)?.focus({ preventScroll: true });
}

// La cámara se acerca a la puerta y al llegar se abre el interior. Con teclas de «otra pestaña» o sin escena, es un enlace normal
function entrar(ev) {
  if (!escena || reducido.matches || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
  ev.preventDefault();
  const url = ev.currentTarget.href;
  escena.entrar(edificio);
  document.body.classList.add("entrando");
  setTimeout(() => { location.href = url; }, 1050);
}

// ---------------------------------------------------------------- dónde se está

function mostrar({ instante = false, foco = false } = {}) {
  if (!Object.hasOwn(EDIFICIOS, edificio)) edificio = "";
  cedula.hidden = !edificio; document.body.classList.toggle("con-cedula", !!edificio);
  document.title = edificio ? `${EDIFICIOS[edificio].nombre}, en Bakerland` : "Bakerland";
  if (edificio) { pintarCedula(true); if (foco) cedula.querySelector("h2").focus({ preventScroll: true }); }
  else {
    pintado = "";
    if (document.body.classList.contains("sin-3d")) desplegar(true);  // sin escena, la lista es la página
    if (foco) abrir.focus();
  }
  pintarNav();
  escena?.ver(edificio, instante);
}

function ir(id) {
  if (id === edificio) return;
  const desdeTeclado = document.activeElement !== document.body;
  edificio = id;
  history.pushState(null, "", id ? `?e=${id}` : location.pathname);
  desplegar(false);
  mostrar({ foco: desdeTeclado });
}

const leerURL = () => { edificio = new URLSearchParams(location.search).get("e") ?? ""; };
function desplegar(si) { nav.hidden = !si; abrir.setAttribute("aria-expanded", si); }

// ---------------------------------------------------------------- la escena

async function montar() {
  const [{ cargarModelo }, { crearCel }, { crearCamara }, { crearVisor }, { crearVida }] = await Promise.all(["modelo", "cel", "camara", "visor", "vida"].map(x => import(`./${x}.js`)));
  const modelo = await cargarModelo("/web/modelos/ciudad.bin"), cel = crearCel(lienzo, modelo, LUGAR), vida = crearVida(cel, modelo), { plazas, altos, tunel, bocas: [, boca] } = modelo.ciudad;
  const visor = crearVisor(lienzo, { cel, camara: crearCamara(cel.camara), reducido, tapa: () => cedula.hidden ? null : cedula.getBoundingClientRect(), actual: () => edificio,
    mover: vida.mover, tocar: (id) => { if (Object.hasOwn(EDIFICIOS, id)) ir(id); }, perder: sinEscena });
  function vista(id, cerca = false) {
    const [x, y, z, r, giro] = id === "tunel" ? [...tunel.slice(0, 3), 3.4, tunel[4]] : plazas[id], alto = altos[id] - z, lado = id === "reloj" ? 0 : giro - Math.atan2(x, -y) * 180 / Math.PI;
    const v = { a: Math.atan2(x, -y) * 180 / Math.PI, r: Math.hypot(x, y), z: z + alto * .5, az: lado + (id === "reloj" ? 0 : -9), el: EDIFICIOS[id].lado === "penon" ? 12 : 17 };
    if (id === "tunel") { const b = boca * Math.PI / 180, rb = 34.2; return { a: boca, r: rb, z: 1.6, az: 62, el: 12, d: 17, angosta: 20 }; }  // a la boca por donde sale el tren
    return cerca ? { ...v, az: lado, el: 6, d: r + 1.5, angosta: r + 1.5 } : { ...v, caja: [r * 2.7, alto * 1.25 + 1.6], fondo: r * .8 };
  }
  // La ciudad se abre viendo hacia lo que más urge
  const frente = () => { const s = pendientes(ciudad)[0], p = s && (plazas[s.edificio] ?? tunel); return p ? Math.atan2(p[0], -p[1]) * 180 / Math.PI + 14 : -13; };
  return { ...visor,
    ver: (id, instante) => visor.ver(id ? vista(id) : { ...GENERAL, az: frente() }, instante),
    entrar: (id) => visor.ver(vista(id, true), false),
    datos() { vida.datos(ciudad, maquinas); visor.despertar(); },
    vida: vida.estado };
}

function sinEscena() { escena = null; document.body.classList.add("sin-3d"); if (!edificio) desplegar(true); }

// ---------------------------------------------------------------- las máquinas

function actualizar() {
  ciudad = repartir(maquinas);
  pintarResumen(); pintarNav(); pintarCedula();
  escena?.datos();
}

async function consultar(m) {
  clearTimeout(m.reloj);
  if (document.hidden || m.pidiendo) return;
  m.pidiendo = true;
  try {
    const d = await api(`${m.url}/api/maquina`, null, AbortSignal.timeout(ESPERA));
    Object.assign(m, { servicios: d.servicios ?? [], recursos: d.recursos, visto: d.hora, fallas: 0, muda: false });
  } catch { m.fallas++; m.muda = m.fallas >= INTENTOS || !m.visto; }
  m.pidiendo = false;
  actualizar();
  aviso.textContent = maquinas.every(x => x.muda) ? "Ninguna máquina contesta: puede ser la conexión de este dispositivo." : aviso.dataset.falla ?? "";
  clearTimeout(m.reloj);
  if (!document.hidden) m.reloj = setTimeout(consultar, m.fallas === 1 ? 1000 : CADA, m);
}

function escuchar() {
  for (const m of maquinas) {
    m.fuente?.close(); m.fuente = null;
    if (document.hidden) continue;
    m.fuente = new EventSource(`${m.url}/api/eventos`);
    m.fuente.addEventListener("cambio", () => consultar(m));
  }
}

async function arrancar() {
  leerURL();
  abrir.addEventListener("click", () => desplegar(nav.hidden));
  addEventListener("popstate", () => { leerURL(); mostrar(); });
  addEventListener("pageshow", (ev) => { if (ev.persisted) { document.body.classList.remove("entrando"); mostrar({ instante: true }); } });  // de regreso de un interior
  addEventListener("keydown", (ev) => {
    const flecha = { ArrowLeft: 1, ArrowRight: -1 }[ev.key];
    if (flecha && escena && !ev.altKey && !ev.ctrlKey && !ev.metaKey) escena.girar(flecha * 70);  // dar la vuelta sin ratón
    if (ev.key !== "Escape") return;
    if (!nav.hidden) { desplegar(false); abrir.focus(); } else if (edificio) ir("");
  });
  document.addEventListener("visibilitychange", () => { escuchar(); maquinas.forEach(consultar); });
  const llegan = listaMaquinas().then(async d => {
    panel = d.panel || "";
    // La primera es la del panel (Pixilate): su mitad es la meseta. Si la página la sirve la Pi, viene al revés
    const todas = [{ nombre: d.local, url: "" }, ...Object.entries(d.agentes).map(([nombre, url]) => ({ nombre, url }))];
    maquinas = todas.map(m => ({ ...m, lado: /^frambuesa/.test(m.nombre) ? "penon" : "meseta", servicios: [], fallas: 0, muda: false }));
    escuchar();
    await Promise.race([Promise.all(maquinas.map(consultar)), new Promise(r => setTimeout(r, 2500))]);  // una apagada tarda 8 s: no se le espera
  }).catch(e => { aviso.dataset.falla = `Sin lista de máquinas: ${e.message}`; });
  const abre = montar().then(e => { escena = e; }, (e) => { console.warn("Sin escena 3D:", e); sinEscena(); });
  await Promise.all([llegan, abre]);
  actualizar();
  mostrar({ instante: true });
  document.body.classList.remove("cargando");
  aviso.textContent = aviso.dataset.falla ?? "";
}

arrancar().then(() => { window.bakerland = escena; });
