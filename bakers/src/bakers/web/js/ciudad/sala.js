// Una sala de Bakerland por dentro: ?e=<edificio>&s=<sección>. Todas usan esta página; lo de cada una vive en `salas/<edificio>.js`:
// `leer(mundo)` dice qué hay, `crearVida` lo mueve en la escena y `vistas` dice desde dónde se mira. Sin escena queda la lista.
import { el, enlace, hora, poner } from "../util.js";
import { EDIFICIOS, urgencia } from "./estados.js";
import { fila, medidor, quien } from "./cedula.js";
import { crearMundo } from "./mundo.js";

const SALAS = ["bakers", "estacion", "reloj", "caldera", "silos", "garita", "correos", "mapo", "proun", "ryoko", "senku", "central", "tunel"], ARCHIVO = { reloj: "torre" };  // la torre se llama «reloj» en la ciudad
const $ = (id) => document.getElementById(id);
const lienzo = $("escena"), cedula = $("cedula"), nav = $("secciones"), abrir = $("abrir"), aviso = $("aviso"), resumen = $("resumen"), salida = $("salir");
const reducido = matchMedia("(prefers-reduced-motion: reduce)"), URGE = ["fallo", "atrasado", "espera"];
const e = new URLSearchParams(location.search).get("e"), id = SALAS.includes(e) ? e : "bakers", edificio = EDIFICIOS[id], archivo = ARCHIVO[id] ?? id;
let sala = null, dicho = { secciones: [], frase: "" }, seccion = "", escena = null, pintado = "", resumido = "", listado = "", vista = null;

const una = (s) => dicho.secciones.find(x => x.id === s);
const urgentes = (s) => s.procesos.filter(p => p.animo === s.animo);
// Un aviso dice qué proceso es y lleva a donde está
const boton = (s) => { const ps = urgentes(s), mas = ps.length - 2; return el("button", { type: "button", onclick: () => ir(s.id) }, ps.length ? ps.slice(0, 2).map(quien).join(" y ") + (mas > 0 ? ` y ${mas} más` : "") : s.nombre); };

// ---------------------------------------------------------------- lo que se lee

function pintarResumen(mundo) {
  const urgen = dicho.secciones.filter(s => URGE.includes(s.animo) && !s.eco).sort((a, b) => urgencia(a.animo) - urgencia(b.animo)), mudas = mundo.maquinas.filter(m => m.muda), firma = JSON.stringify([dicho.frase, urgen.map(s => [s.id, s.animo, urgentes(s).map(quien)]), mudas.map(m => m.nombre)]);
  if (firma === resumido) return;  // el lector de pantalla solo oye los cambios
  resumido = firma;
  poner(resumen, mudas.map(m => el("p", { "data-animo": "fallo" }, el("strong", {}, `${m.nombre} no contesta`), m.visto ? `, último dato: ${hora(m.visto)}` : "")),
    urgen.slice(0, 3).map(s => el("p", { "data-animo": s.animo }, el("strong", {}, `${s.aviso}: `), boton(s))), dicho.frase && el("p", {}, dicho.frase));
}

function pintarNav() {
  const firma = dicho.secciones.map(s => [s.id, s.nombre, s.animo, s.dice]).join() + seccion;
  if (firma === listado) return;  // rehacerla en cada consulta le quitaría el foco a quien la recorre
  listado = firma;
  const enfocado = nav.contains(document.activeElement) ? document.activeElement.dataset.id : "";
  poner(nav.firstElementChild, dicho.secciones.map(s => el("li", {}, el("button", { type: "button", "data-id": s.id, "data-animo": s.animo, "aria-current": s.id === seccion && "true", onclick: () => ir(s.id) }, el("span", {}, s.nombre), el("span", {}, s.dice)))));
  if (enfocado) nav.querySelector(`[data-id="${enfocado}"]`)?.focus();
}

function pintarCedula(mundo) {
  const s = una(seccion), firma = JSON.stringify([s, seccion]);
  if (firma === pintado) return;
  const misma = vista === seccion, arriba = misma ? cedula.scrollTop : 0, activo = misma && cedula.contains(document.activeElement) ? document.activeElement.dataset.k : "";
  pintado = firma; vista = seccion;
  if (!s) { poner(cedula, el("button", { type: "button", class: "volver", onclick: () => ir("") }, `Ver ${edificio.nombre} completo`), el("p", {}, "Preguntando a las máquinas…")); return; }
  poner(cedula,
    el("button", { type: "button", class: "volver", "data-k": "volver", onclick: () => ir("") }, sala.VOLVER ?? "Ver todo"),
    el("div", {}, el("h2", { tabindex: "-1", "data-k": "h2" }, s.nombre), s.que && el("p", { class: "que" }, s.que)),
    el("p", { class: "dice", "data-animo": s.animo }, el("strong", {}, s.dice)),
    s.texto.map(t => el("p", {}, t)),
    s.medidas.length > 0 && el("dl", { class: "datos medidas" }, s.medidas.map(m => m.length > 2 ? medidor(...m) : [el("dt", {}, m[0]), el("dd", {}, m[1])])),
    s.procesos.length > 0 && el("ul", { class: "procesos" }, s.procesos.map(p => fila(p, { deQuien: true, sigue: !!sala.SIGUE }))),
    s.ligas.length > 0 && el("ul", { class: "ligas" }, s.ligas.map(([url, texto], i) => el("li", {}, enlace(url, `Abrir ${texto}`, { "data-k": `liga${i}` })))),
    el("div", { class: "pie" }, el("a", { class: "boton", "data-k": "panel", href: `${mundo.panel}/#maquinas` }, s.animo === "espera" ? "Dar visto bueno en el panel" : "Ver en el panel")));
  cedula.scrollTop = arriba;
  if (activo) cedula.querySelector(`[data-k="${activo}"]`)?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- dónde se está

function mostrar({ instante = false, foco = false } = {}) {
  if (dicho.secciones.length && !una(seccion)) seccion = "";
  cedula.hidden = !seccion; document.body.classList.toggle("con-cedula", !!seccion);
  document.title = seccion && una(seccion) ? `${una(seccion).nombre}, ${edificio.nombre} en Bakerland` : `${edificio.nombre}, en Bakerland`;
  if (seccion) { pintarCedula(mundo); if (foco) cedula.querySelector("h2")?.focus({ preventScroll: true }); }
  else {
    pintado = ""; vista = null;
    if (document.body.classList.contains("sin-3d")) desplegar(true);  // sin escena, la lista es la página
    if (foco) abrir.focus();
  }
  pintarNav();
  escena?.ver(seccion, instante);
}

function ir(s) {
  s = sala.ALIAS?.[s] ?? s;
  if (s === "salida") return salir();
  if (s === seccion || s && !una(s)) return;
  const desdeTeclado = document.activeElement !== document.body;
  seccion = s;
  history.pushState(null, "", `?${new URLSearchParams({ e: id, ...(s && { s }) })}`);
  desplegar(false);
  mostrar({ foco: desdeTeclado });
}

const leerURL = () => { seccion = new URLSearchParams(location.search).get("s") ?? ""; };
function desplegar(si) { nav.hidden = !si; abrir.setAttribute("aria-expanded", si); }

// La sala se va a oscuras y del otro lado está la ciudad. Con teclas de «otra pestaña» o sin escena, es un enlace normal
function salir(ev) {
  if (!escena || reducido.matches || ev?.ctrlKey || ev?.metaKey || ev?.shiftKey || ev?.button) { if (!ev) location.href = salida.href; return; }
  ev?.preventDefault();
  cedula.hidden = true; desplegar(false); document.body.classList.add("saliendo");
  setTimeout(() => { location.href = salida.href; }, 1000);
}

function sinEscena() { escena = null; document.body.classList.add("sin-3d"); if (!seccion) desplegar(true); }

// ---------------------------------------------------------------- los datos

function actualizar(mundo) {
  if (!sala) return;
  dicho = sala.leer(mundo);
  pintarResumen(mundo); pintarNav(); if (seccion) pintarCedula(mundo);
  escena?.datos(dicho);
  if (!document.body.classList.contains("cargando")) aviso.textContent = sinDatos();
}

document.title = `${edificio.nombre}, en Bakerland`; document.querySelector("h1").textContent = edificio.nombre; salida.href = `/web/ciudad.html?e=${id}`;
leerURL();
sala = await import(`./salas/${archivo}.js`);
const { mundo, arrancar: preguntar, aviso: sinDatos } = crearMundo({ pide: sala.PIDE, cambio: actualizar });
abrir.textContent = sala.LISTA;
abrir.addEventListener("click", () => desplegar(nav.hidden));
salida.addEventListener("click", salir);
addEventListener("popstate", () => { leerURL(); mostrar(); });
addEventListener("pageshow", (ev) => { if (ev.persisted) { document.body.classList.remove("saliendo"); mostrar({ instante: true }); } });
addEventListener("keydown", (ev) => {
  const flecha = { ArrowLeft: 1, ArrowRight: -1 }[ev.key];
  if (flecha && escena && !ev.altKey && !ev.ctrlKey && !ev.metaKey) escena.girar(flecha * 70);  // dar la vuelta sin ratón
  if (ev.key !== "Escape") return;
  if (!nav.hidden) { desplegar(false); abrir.focus(); } else if (seccion) ir("");
});
const abre = import("./taller.js").then(t => t.montarSala(lienzo, archivo, sala, { reducido, tapa: () => cedula.hidden ? null : cedula.getBoundingClientRect(), actual: () => seccion, tocar: ir, perder: sinEscena }))
  .then(x => { escena = x; }, (x) => { console.warn("Sin escena 3D:", x); sinEscena(); });
await Promise.all([preguntar(), abre]);
actualizar(mundo);
mostrar({ instante: true });
document.body.classList.remove("cargando");
aviso.textContent = sinDatos();
window.bakerland = escena;
