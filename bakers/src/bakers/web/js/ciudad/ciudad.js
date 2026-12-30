// Bakerland: la infraestructura como una ciudad en redondo. Cada edificio reúne los procesos de lo suyo (`estados.js`), con lo que
// dicen los agentes en /api/maquina. Tocar uno acerca la cámara y abre su cédula; en la URL va cuál (?e=edificio).
import { el, hora, poner } from "../util.js";
import { EDIFICIOS, pendientes, repartir, TEXTO, urgencia } from "./estados.js";
import { fila, medidor, nombreDe } from "./cedula.js";
import { crearMundo } from "./mundo.js";
import { noche } from "./cielo.js";
import { crearSonido } from "./sonido.js";

const GENERAL = { r: 0, z: 1.6, el: 19, d: 70, angosta: 104, tope: 1.22 };
const LUGAR = {
  cerca: 2, lejos: 240, lejania: 30, fondo: 0xf0a583, aire: [.93, .66, .55], bruma: { antes: 0, largo: 130, tope: .62 },
  sombra: { ancho: 40, alto: 32, centro: 2, dista: 80, hasta: 170 }, sinSombra: /^(campo|rio|terreno)/, vidrio: "edif linneo",
  tinte: [1.05, .925, .83], veladura: [.73, .65, .82], hoja: [.56, .61, .72],  // la luz de la tarde, y de qué color es la veladura de lo que queda a la sombra
  // El cielo es papel con rayas de tinta; los cerros, de los de cerca a los de lejos, y su tinta
  papel: [.985, .775, .575], raya: [.905, .560, .455], monte: [[.690, .575, .420], [.890, .680, .575], [.36, .20, .28]],
  ocaso: { papel: [.800, .470, .455], raya: [.455, .255, .400], monte: [[.270, .205, .315], [.505, .345, .435], [.165, .085, .200]], aire: [.500, .345, .420] },
  noche: { papel: [.225, .345, .415], raya: [.070, .125, .200], monte: [[.050, .098, .138], [.125, .215, .282], [.020, .034, .070]], aire: [.085, .155, .205] },
};

const $ = (id) => document.getElementById(id);
const lienzo = $("escena"), cedula = $("cedula"), nav = $("edificios"), abrir = $("abrir"), aviso = $("aviso"), resumen = $("resumen");
const reducido = matchMedia("(prefers-reduced-motion: reduce)");
const { mundo, arrancar: preguntar, aviso: sinDatos } = crearMundo({ cambio: actualizar, atento: () => sonido.prendido }), CON_DUENO = ["estacion", "reloj", "central", "tunel", "silos"];  // donde se juntan procesos de varios proyectos
// ?h=22 enseña la ciudad a esa hora, sin esperar a que anochezca
const HORA = new URLSearchParams(location.search).get("h"), ahora = () => { const f = new Date(); if (HORA > "" && HORA >= 0 && HORA < 24) f.setHours(Math.floor(HORA), HORA % 1 * 60); return f; };
const sonido = crearSonido({ boton: $("sonido"), letrero: $("oido"), lado: (id) => escena?.lado(id) ?? 0, ir });
let ciudad = repartir([]), edificio = "", escena = null, pintado = "", resumido = "", listado = "";

// ---------------------------------------------------------------- lo que se lee

const NUM = ["", "", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve"];
const GRUPOS = [["fallo", "Una falla", "fallas"], ["atrasado", "Uno atrasado", "atrasados"], ["espera", "Uno espera tu visto bueno", "esperan tu visto bueno"]];
const boton = (id, ...hijos) => el("button", { type: "button", onclick: () => ir(id) }, ...hijos);

function pintarResumen() {
  const todos = pendientes(ciudad), mudas = mundo.maquinas.filter(m => m.muda), listas = mundo.maquinas.filter(m => m.visto).length;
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

function medidas(id) {
  const con = (f) => mundo.maquinas.filter(m => !m.muda && m.recursos).flatMap(f);
  if (id === "silos") return con(({ nombre, recursos: r }) => [r.disco && medidor(`Disco de ${nombre}`, r.disco.total_gb - r.disco.libre_gb, r.disco.total_gb), r.gpu?.vram_total_gb && medidor("Memoria de video", r.gpu.vram_usada_gb, r.gpu.vram_total_gb)]);
  if (id === "caldera") return con(({ nombre, recursos: r }) => [r.gpu && [el("dt", {}, "GPU"), el("dd", {}, `${Math.round(r.gpu.uso)} %, a ${Math.round(r.gpu.temperatura)} °C`)], [el("dt", {}, `Procesador de ${nombre}`), el("dd", {}, `${Math.round(r.cpu)} %`)], medidor(`Memoria de ${nombre}`, r.ram_total_gb - r.ram_libre_gb, r.ram_total_gb)]);
  return [];
}

function pintarCedula(foco) {
  const e = ciudad[edificio];
  if (!e) return;
  const filas = medidas(e.id).filter(Boolean), firma = JSON.stringify([e.id, e.animo, e.procesos, filas.length, mundo.maquinas.map(m => [m.muda, e.id === "silos" || e.id === "caldera" ? m.recursos : 0])]);
  if (firma === pintado && !foco) return;
  const misma = JSON.parse(pintado || "[]")[0] === e.id, arriba = misma ? cedula.scrollTop : 0, activo = misma && cedula.contains(document.activeElement) ? document.activeElement.dataset.k : "";
  pintado = firma;
  poner(cedula,
    el("button", { type: "button", class: "volver", "data-k": "volver", onclick: () => ir("") }, "Volver a la ciudad"),
    el("div", {}, el("h2", { tabindex: "-1", "data-k": "h2" }, e.nombre), el("p", { class: "que" }, e.que)),
    e.animo === "nadie" && el("p", { "data-animo": "nadie" }, el("strong", {}, "Su máquina no contesta."), " Lo de abajo es lo último que dijo."),
    filas.length > 0 && el("dl", { class: "datos medidas" }, filas),
    e.procesos.length ? el("ul", { class: "procesos" }, e.procesos.map(s => fila(s, { deQuien: CON_DUENO.includes(e.id), sigue: e.id === "reloj" }))) : !filas.length && el("p", {}, "Nada corriendo aquí por ahora."),
    el("div", { class: "pie" },
      e.entrar && el("a", { class: "boton", "data-k": "entrar", href: e.entrar, onclick: entrar }, `Entrar ${e.al}`),
      el("a", { class: "boton", "data-k": "maquinas", href: `${mundo.panel}/#maquinas` }, e.id === "estacion" ? "Dar visto bueno en el panel" : "Ver en el panel")));
  cedula.scrollTop = arriba;
  if (activo) cedula.querySelector(`[data-k="${activo}"]`)?.focus({ preventScroll: true });
}

// La cámara se acerca a la puerta y al llegar se abre el interior. Con teclas de «otra pestaña» o sin escena, es un enlace normal
function entrar(ev) {
  if (!escena || reducido.matches || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
  ev.preventDefault();
  const url = ev.currentTarget.href;
  escena.entrar(edificio); sonido.irse(true);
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
  const [{ cargarModelo }, { crearCel }, { crearCamara }, { crearVisor }, { crearVida }, { cargarFondo }, { cargarPintura }, { cargarSiembra, sembrar }] = await Promise.all(["modelo", "cel", "camara", "visor", "vida", "fondo", "pintura", "siembra"].map(x => import(`./${x}.js`)));
  const [modelo, siembra, fondo] = await Promise.all([cargarModelo("/web/modelos/ciudad.bin"), cargarSiembra("/web/modelos/siembra.bin"), cargarFondo()]), pintura = cargarPintura(modelo);
  sembrar(modelo, siembra);
  const cel = crearCel(lienzo, modelo, LUGAR, pintura); await pintura.subir(cel.render);
  const vida = crearVida(cel, modelo, ahora), { plazas, altos, tunel, bocas: [, boca] } = modelo.ciudad;
  const visor = crearVisor(lienzo, { lento: 22.2, cel, camara: crearCamara(cel.camara), reducido, tapa: () => cedula.hidden ? null : cedula.getBoundingClientRect(), actual: () => edificio,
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
    datos() { vida.datos(ciudad, mundo.maquinas); visor.despertar(); },
    anochecer(k, fecha) { cel.anochecer(k, fondo, fecha); vida.anochecer(k); visor.despertar(); },
    // En qué parte de la pantalla queda un edificio, de -1 (la orilla izquierda) a 1; el que no se ve suena desde la orilla más cercana
    lado(id) {
      const [x, y, z] = plazas[id] ?? tunel, m = cel.camara.matrixWorldInverse.elements, P = cel.camara.projectionMatrix.elements;
      const de = m[0] * x + m[4] * y + m[8] * z + m[12], hacia = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
      return hacia > 0 ? Math.max(-1, Math.min(1, P[0] * de / hacia - P[8])) : Math.sign(de);
    },
    vida: vida.estado };
}

// Cada minuto: qué tan de noche es, y dónde van la luna y las estrellas
function alCorriente() {
  const f = ahora(), k = noche(f);
  document.documentElement.classList.toggle("noche", k > .5);
  escena?.anochecer(k, f); sonido.anochecer(k);
}

function sinEscena() { escena = null; document.body.classList.add("sin-3d"); if (!edificio) desplegar(true); }

// ---------------------------------------------------------------- las máquinas

function actualizar() {
  ciudad = repartir(mundo.maquinas);
  pintarResumen(); pintarNav(); pintarCedula();
  escena?.datos(); sonido.datos(mundo.maquinas, ciudad);
  if (!document.body.classList.contains("cargando")) aviso.textContent = sinDatos();
}

async function arrancar() {
  leerURL();
  abrir.addEventListener("click", () => desplegar(nav.hidden));
  addEventListener("popstate", () => { leerURL(); mostrar(); });
  addEventListener("pageshow", (ev) => { if (ev.persisted) { document.body.classList.remove("entrando"); sonido.irse(false); mostrar({ instante: true }); } });  // de regreso de un interior
  addEventListener("keydown", (ev) => {
    const flecha = { ArrowLeft: 1, ArrowRight: -1 }[ev.key];
    if (flecha && escena && !ev.altKey && !ev.ctrlKey && !ev.metaKey) escena.girar(flecha * 70);  // dar la vuelta sin ratón
    if (ev.key !== "Escape") return;
    if (!nav.hidden) { desplegar(false); abrir.focus(); } else if (edificio) ir("");
  });
  const llegan = preguntar();
  alCorriente(); setInterval(alCorriente, 60_000);
  const abre = montar().then(e => { escena = e; alCorriente(); }, (e) => { console.warn("Sin escena 3D:", e); sinEscena(); });
  await Promise.all([llegan, abre]);
  actualizar();
  mostrar({ instante: true });
  document.body.classList.remove("cargando");
  aviso.textContent = sinDatos();
}

arrancar().then(() => { window.bakerland = escena; });
