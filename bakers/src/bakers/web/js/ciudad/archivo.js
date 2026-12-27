// El Archivo por dentro: las leyes de Tabularium, una sala por área y una bóveda por año. Se busca en todo o en una sala, y de
// ahí al artículo con su vigencia, su cita y sus versiones. En la URL va lo que se ve: ?s=sala o v2024 &q=búsqueda &d=documento
// &u=artículo &f=fecha del archivo. El texto, la vigencia y la cita salen de Tabularium tal cual: aquí no se interpreta nada.
import { api, el, enlace, fecha, listaMaquinas, poner } from "../util.js";
import { animo, TEXTO } from "./estados.js";

const LUGARES = { MX: "Federales", JAL: "De Jalisco", ZAP: "De Zapopan", GDL: "De Guadalajara" };
const TIPOS = { resolucion: "Reglas", anexo: "Anexos", valor: "Valores", tratado: "Tratados" };  // las leyes van por lugar
const EFECTOS = { "✚": "nueva", "✖": "derogada", "▲": "amplía", "▼": "restringe", "◆": "aclara" };
const NOMBRE_UNIDAD = { articulo: "Artículo", regla: "Regla", ficha: "Ficha" };
const VACIO = { s: "", q: "", d: "", u: "", f: "" };

const $ = (id) => document.getElementById(id);
const lienzo = $("escena"), cedula = $("cedula"), nav = $("secciones"), abrir = $("abrir"), aviso = $("aviso"), busca = $("busca"), cuando = $("cuando");
const reducido = matchMedia("(prefers-reduced-motion: reduce)"), num = (n) => n.toLocaleString("es-MX");
let salas = [], anios = [], listo = false, ve = { ...VACIO }, escena = null, turno = 0, donde = "";

const sala = (id) => salas.find(s => s.id === id), anioDe = (s) => /^v\d{4}$/.test(s) ? +s.slice(1) : 0;
const documento = (id) => { for (const s of salas) { const d = s.documentos.find(x => x.id === id); if (d) return { ...d, area: s.id }; } };
const pedir = (ruta, q) => api(`/api/tabularium/${ruta}?${new URLSearchParams(Object.entries(q).filter(([, v]) => v))}`);
const titulo = (unidad, tipo) => /^\d/.test(unidad) && NOMBRE_UNIDAD[tipo] ? `${NOMBRE_UNIDAD[tipo]} ${unidad}` : unidad;
const liga = (texto, a) => el("button", { type: "button", class: "liga", onclick: () => ir(a) }, texto);
const volver = (texto, a) => el("button", { type: "button", class: "volver", onclick: () => ir(a) }, texto);
const h2 = (texto) => el("h2", { tabindex: "-1" }, texto);
const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;

// ---------------------------------------------------------------- piezas de las cédulas

function buscador(valor, texto, alEnviar) {
  const caja = el("input", { type: "search", "aria-label": texto, placeholder: texto, maxlength: 300, autocomplete: "off", enterkeyhint: "search", value: valor });
  return el("form", { role: "search", onsubmit: (ev) => { ev.preventDefault(); if (caja.value.trim()) alEnviar(caja.value.trim()); } }, caja, el("button", { type: "submit" }, "Buscar"));
}

// Una publicación del DOF o de un periódico oficial: se abre para ver qué artículos tocó
function publicacion(p) {
  const cuantos = p.documentos.reduce((n, d) => n + d.cuantos, 0);
  return el("details", { class: "pub" },
    el("summary", {}, el("time", { datetime: p.fecha }, fecha(p.fecha)), el("span", {}, p.titulo)),
    p.pendiente ? el("p", { class: "pendiente" }, "Ya se publicó, pero el archivo todavía no tiene el texto nuevo.")
      : el("p", { class: "fuente" }, [p.vigor && `En vigor desde el ${fecha(p.vigor)}`, cuantos ? plural(cuantos, "cambio", "cambios") : "Sin artículos cambiados en el archivo"].filter(Boolean).join(". "), "."),
    p.documentos.filter(d => d.cuantos).map(d => [el("p", {}, d.nombre || d.id, d.nuevo && " (nuevo)"), el("div", { class: "unidades" }, d.unidades.map(u => {
      const que = EFECTOS[u.efecto];
      return el("button", { type: "button", title: que && `${que}${u.generado ? ", según un modelo" : ""}`, onclick: () => ir({ ...ve, d: d.id, u: u.unidad, q: "", f: u.efecto === "✖" ? "" : u.desde > hoy() ? u.desde : ve.f }) },
        que && el("span", { "aria-hidden": "true" }, `${u.efecto} `), u.unidad, que && el("span", { class: "sr-only" }, `, ${que}`));
    }), d.cuantos > d.unidades.length && el("span", {}, `y ${num(d.cuantos - d.unidades.length)} más`))]),
    enlace(p.fuente, "Ver la publicación"));
}
const hoy = () => new Date().toLocaleDateString("sv");  // AAAA-MM-DD, en la hora de aquí

// El texto viene corrido: cada fracción o inciso empieza renglón. No cambia ni una letra
function ley(texto) {
  const partes = (texto || "").split(/\n+|(?<=[.:;]|[;,] [yo]) (?=(?:[IVXLC]+(?: (?:Bis|Ter|Qu[aá]ter))?\.|[a-z]\)|[A-Z]\.) )/);
  return el("div", { class: "ley" }, partes.map(p => el("p", {}, p)));
}
const marcado = (texto) => texto.split(/«([^»]*)»/).map((t, i) => i % 2 ? el("mark", {}, t) : t);

// ---------------------------------------------------------------- las cédulas

function verSala(s) {
  const grupos = new Map();
  for (const d of s.documentos) { const g = d.lugar === "MX" ? TIPOS[d.tipo] ?? LUGARES.MX : LUGARES[d.lugar]; grupos.set(g, [...(grupos.get(g) ?? []), d]); }
  poner(cedula, volver("Volver al pozo", { f: ve.f }), el("div", {}, h2(s.nombre), el("p", { class: "que" }, s.que)),
    buscador("", `Buscar en ${s.nombre.toLowerCase()}`, q => ir({ s: s.id, q, f: ve.f })),
    el("div", { class: "preguntas" }, s.preguntas.map(q => el("button", { type: "button", onclick: () => ir({ s: s.id, q, f: ve.f }) }, q))),
    el("div", {}, el("h3", {}, "Lo último que cambió"), s.ultimos.length ? s.ultimos.map(publicacion) : el("p", {}, listo ? "Nada en este trimestre ni en el anterior." : listo === null ? "No se pudo revisar: Tabularium no contesta." : "Revisando las publicaciones…")),
    el("div", {}, el("h3", {}, "Leyes de esta sala"), [...grupos].map(([g, ds]) => el("details", { open: g === LUGARES.MX || grupos.size === 1 }, el("summary", {}, `${g} (${ds.length})`),
      el("ul", { class: "leyes" }, ds.map(d => el("li", {}, liga(`${d.nombre} (${d.id})`, { s: s.id, d: d.id, f: ve.f }))))))));
}

function verDocumento(d) {
  const s = sala(d.area), suyas = s.ultimos.filter(p => p.documentos.some(x => x.id === d.id)), caja = el("input", { "aria-label": "Número de artículo", placeholder: "Número de artículo", maxlength: 160, autocomplete: "off", enterkeyhint: "go" });
  poner(cedula, volver(`Volver a ${s.nombre}`, { s: s.id, f: ve.f }), el("div", {}, h2(d.id), el("p", { class: "que" }, d.nombre)),
    el("form", { onsubmit: (ev) => { ev.preventDefault(); if (caja.value.trim()) ir({ ...ve, u: caja.value.trim() }); } }, caja, el("button", { type: "submit" }, "Abrir")),
    el("p", {}, "Así como se cita: ", ["1", d.tipo === "resolucion" ? "2.7.1.21" : "27", "Transitorio Primero"].map((u, i) => [i > 0 && ", ", liga(u, { ...ve, u })]), "."),
    buscador("", `Buscar en ${s.nombre.toLowerCase()}`, q => ir({ s: s.id, q, f: ve.f })),
    suyas.length > 0 && el("div", {}, el("h3", {}, "Lo último que cambió"), suyas.map(p => publicacion({ ...p, documentos: p.documentos.filter(x => x.id === d.id) }))));
}

async function verResultados(mio) {
  const s = sala(ve.s), cabeza = [volver(s ? `Volver a ${s.nombre}` : "Volver al pozo", { s: ve.s, f: ve.f }), el("div", {}, h2(ve.q), el("p", { class: "que" }, s ? `En ${s.nombre}` : "En todo el archivo", ve.f && `, al ${fecha(ve.f)}`))];
  poner(cedula, cabeza, el("p", {}, "Buscando…"));
  escena?.vida.buscar(true);
  let rs;
  try { rs = (await pedir("buscar", { q: ve.q, area: ve.s, fecha: ve.f })).resultados; }
  finally { if (mio === turno) escena?.vida.buscar(false); }
  if (mio !== turno) return;
  donde = ve.s || rs[0]?.area || "";
  poner(cedula, cabeza,
    rs.length ? el("ul", { class: "hallados" }, rs.map(r => el("li", {}, el("button", { type: "button", onclick: () => ir({ ...ve, d: r.doc, u: r.unidad }) },
      el("strong", {}, `${titulo(r.unidad, r.tipo)}, ${r.doc}`), el("span", { class: "de" }, r.nombre), el("span", {}, marcado(r.fragmento))))))
      : el("p", {}, "Nada en el archivo sobre eso."),
    el("p", { class: "fuente" }, "Que salga algo no quiere decir que la ley lo resuelva: lee el artículo completo."),
    s && el("div", { class: "pie" }, el("button", { type: "button", onclick: () => ir({ q: ve.q, f: ve.f }) }, "Buscar en todo el archivo")));
  escena?.vida.mandar(donde);
}

async function verArticulo(mio) {
  const doc = documento(ve.d), atras = ve.q ? volver("Volver a los resultados", { ...ve, d: "", u: "" }) : anioDe(ve.s) ? volver(`Volver a ${ve.s.slice(1)}`, { s: ve.s, f: ve.f })
    : doc ? volver(`Volver a ${ve.d}`, { s: doc.area, d: ve.d, f: ve.f }) : volver("Volver al pozo", { f: ve.f });
  poner(cedula, atras, el("p", {}, "Sacando el artículo…"));
  let a;
  try { a = await pedir("articulo", { doc: ve.d, unidad: ve.u, fecha: ve.f }); }
  catch (e) { if (mio === turno) poner(cedula, atras, h2(`${ve.u}, ${ve.d}`), el("p", {}, e.message), ve.f && el("div", { class: "pie" }, el("button", { type: "button", onclick: () => ir({ ...ve, f: "" }) }, "Ver el de hoy"))); return; }
  if (mio !== turno) return;
  donde = ve.s && !anioDe(ve.s) ? ve.s : a.area || "";
  if (a.hueco) {
    const lado = (v, t) => v && el("details", {}, el("summary", {}, t), el("p", { class: "fuente" }, v.cita), ley(v.texto));
    return poner(cedula, atras, el("div", {}, h2(a.unidad), el("p", { class: "que" }, doc?.nombre ?? a.doc)), el("p", { class: "hueco" }, el("strong", {}, "En transición. "), a.hueco), lado(a.anterior, "El texto anterior"), lado(a.siguiente, "El texto que sigue"));
  }
  const vs = el("details", { hidden: true }), copiar = el("button", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(a.cita); copiar.textContent = "Cita copiada"; } catch { copiar.textContent = "No se pudo copiar"; } } }, "Copiar la cita");
  poner(cedula, atras, el("div", {}, h2(titulo(a.unidad, a.tipo)), el("p", { class: "que" }, a.nombre), a.jerarquia && el("p", { class: "fuente" }, a.jerarquia.split(" > ").at(-1))),
    el("p", { class: "vigencia" }, a.cita), ley(a.texto), vs,
    a.notas && el("details", {}, el("summary", {}, "Notas de reforma"), el("div", { class: "notas" }, a.notas.split("\n").map(n => el("p", {}, n)))),
    a.relacionadas.length > 0 && el("details", { open: true }, el("summary", {}, "Remite a, o lo reglamentan"), el("div", { class: "unidades" }, a.relacionadas.map(r => el("button", { type: "button", onclick: () => ir({ ...ve, d: r.doc, u: r.unidad }) }, `${r.doc} ${r.unidad}`)))),
    el("div", { class: "pie" }, copiar, enlace(a.fuente, "Ver la fuente", { class: "boton" })));
  const { versiones } = await pedir("versiones", { doc: a.doc, unidad: a.unidad }).catch(() => ({ versiones: [] }));
  if (mio !== turno || versiones.length < 2) return;
  poner(vs, el("summary", {}, plural(versiones.length, "versión", "versiones")), versiones.map(v => el("details", {}, el("summary", {}, `Desde el ${fecha(v.desde)}${v.hasta ? ` hasta el ${fecha(v.hasta)}` : ""}`), el("p", { class: "fuente" }, v.cita), ley(v.texto))));
  vs.hidden = false;
}

async function verAnio(anio, mio) {
  const cabeza = [volver("Volver al pozo", { f: ve.f }), h2(String(anio))];
  if (!anios.includes(anio)) return poner(cedula, cabeza, el("p", {}, `Esta bóveda está vacía: aquí se va a guardar lo que se publique en ${anio}.`));
  poner(cedula, cabeza, el("p", {}, `Sacando lo que se publicó en ${anio}…`));
  const { publicaciones: ps } = await pedir("cambios", { anio });
  if (mio !== turno) return;
  const meses = Map.groupBy ? Map.groupBy(ps, p => p.fecha.slice(0, 7)) : ps.reduce((m, p) => m.set(p.fecha.slice(0, 7), [...(m.get(p.fecha.slice(0, 7)) ?? []), p]), new Map()), fin = `${anio}-12-31`;
  poner(cedula, cabeza, el("p", { class: "que" }, `${plural(ps.length, "publicación", "publicaciones")}, ${plural(ps.reduce((n, p) => n + p.documentos.reduce((k, d) => k + d.cuantos, 0), 0), "cambio", "cambios")}.`),
    fin < hoy() && ve.f !== fin && el("div", { class: "pie" }, el("button", { type: "button", onclick: () => ir({ ...ve, f: fin }) }, `Consultar el archivo como estaba al cerrar ${anio}`)),
    [...meses].map(([m, lista]) => el("div", {}, el("h3", {}, new Date(`${m}-15T12:00`).toLocaleDateString("es-MX", { month: "long" })), lista.map(publicacion))),
    el("p", { class: "fuente" }, "✚ nueva y ✖ derogada son hechos; ▲ amplía, ▼ restringe y ◆ aclara los propone un modelo."));
}

// ---------------------------------------------------------------- lo demás de la página

function pintarNav() {
  const fila = (s, nombre, nota) => el("li", {}, el("button", { type: "button", "aria-current": ve.s === s && "true", onclick: () => ir({ s, f: ve.f }) }, el("span", {}, nombre), el("span", {}, nota)));
  poner(nav, el("h2", {}, "Salas por área"), el("ul", {}, salas.map(s => fila(s.id, s.nombre, s.reciente ? "cambió hace poco" : ""))),
    anios.length > 0 && [el("h2", {}, "Bóvedas por año"), el("ul", {}, anios.toReversed().map(a => fila(`v${a}`, String(a), "")))]);
}
function pintarFecha() {
  cuando.hidden = !ve.f;
  if (ve.f) poner(cuando, `Archivo al ${fecha(ve.f)}, `, liga("volver a hoy", { ...ve, f: "" }));
}

async function mostrar({ instante = false, foco = false } = {}) {
  const mio = ++turno, anio = anioDe(ve.s), doc = documento(ve.d), falta = !salas.length;
  if (!falta && !anio && ve.s && !sala(ve.s)) ve.s = "";
  const hay = !!(ve.s || ve.q || (ve.d && (ve.u || doc)));
  cedula.hidden = !hay; document.body.classList.toggle("con-cedula", hay);
  donde = ve.s || doc?.area || "";
  escena?.vida.buscar(false);
  document.title = `${ve.u ? `${ve.u}, ${ve.d}` : ve.q || (anio ? String(anio) : sala(ve.s)?.nombre) || "Archivo"}, en Bakerland`;
  if (busca.q !== document.activeElement) busca.q.value = ve.s ? "" : ve.q;
  pintarNav(); pintarFecha();
  escena?.ver(donde, instante);
  if (!hay) {
    if (document.body.classList.contains("sin-3d")) desplegar(true);  // sin escena, la lista es la página
    if (foco) abrir.focus();
    return;
  }
  const antes = donde;
  try {
    if (ve.d && ve.u) await verArticulo(mio);
    else if (ve.q) await verResultados(mio);
    else if (falta) poner(cedula, el("p", {}, "Abriendo la sala…"));
    else if (ve.d) verDocumento(doc);
    else if (anio) await verAnio(anio, mio);
    else verSala(sala(ve.s));
  } catch (e) { if (mio === turno) poner(cedula, volver("Volver al pozo", {}), h2("No se pudo"), el("p", {}, e.message), el("div", { class: "pie" }, el("button", { type: "button", onclick: () => mostrar() }, "Intentar otra vez"))); }
  if (mio !== turno) return;
  cedula.scrollTop = 0;
  if (foco) cedula.querySelector("h2")?.focus({ preventScroll: true });
  if (donde !== antes) escena?.ver(donde, instante);  // la búsqueda dijo de qué área es
}

function ir(a) {
  const nuevo = { ...VACIO, ...a };
  if (Object.keys(VACIO).every(k => nuevo[k] === ve[k])) return;
  const desdeTeclado = document.activeElement !== document.body;
  ve = nuevo;
  const q = new URLSearchParams(Object.entries(ve).filter(([, v]) => v));
  history.pushState(null, "", q.size ? `?${q}` : location.pathname);
  desplegar(false);
  mostrar({ foco: desdeTeclado });
}

function leerURL() {
  const q = new URLSearchParams(location.search);
  ve = Object.fromEntries(Object.keys(VACIO).map(k => [k, (q.get(k) ?? "").slice(0, 300)]));
  if (!/^\d{4}-\d\d-\d\d$/.test(ve.f)) ve.f = "";
}
function desplegar(si) { nav.hidden = !si; abrir.setAttribute("aria-expanded", si); }

// La cámara sube a la puerta verde y del otro lado está la ciudad. Con teclas de «otra pestaña» o sin escena, es un enlace normal
function salir(ev) {
  if (!escena || reducido.matches || ev?.ctrlKey || ev?.metaKey || ev?.shiftKey || ev?.button) { if (!ev) location.href = $("salir").href; return; }
  ev?.preventDefault();
  cedula.hidden = true; desplegar(false); escena.ver("salida"); document.body.classList.add("saliendo");
  setTimeout(() => { location.href = $("salir").href; }, 1000);
}

function sinEscena() { escena = null; document.body.classList.add("sin-3d"); if (cedula.hidden) desplegar(true); }

async function traerSalas(intento = 0) {
  try {
    const d = await api("/api/tabularium/salas"), primera = !salas.length, cambia = d.listo !== listo;
    ({ salas, anios, listo } = d);
    escena?.vida.areas(salas.filter(s => s.reciente).map(s => s.id));
    if (primera) mostrar({ instante: true });
    if (!listo && intento < 20) setTimeout(traerSalas, 1500, intento + 1); else if (!listo) listo = null;
    if (!primera && (cambia || listo === null)) { pintarNav(); if (sala(ve.s) && !ve.q && !ve.d && !cedula.contains(document.activeElement)) mostrar(); }
  } catch (e) { aviso.dataset.falla = "1"; aviso.textContent = `Sin datos del Archivo: ${e.message}`; }
}

// ¿Está al día? Lo dice el latido de la actualización diaria, en la máquina donde corre Tabularium
async function traerDiario() {
  const { local, agentes } = await listaMaquinas();
  const todas = await Promise.allSettled([[local, ""], ...Object.entries(agentes)].map(([, url]) => api(`${url}/api/maquina`, null, AbortSignal.timeout(8000))));
  const s = todas.flatMap(r => r.value?.servicios ?? []).find(x => x.proyecto === "tabularium" && x.proceso === "diario"), a = s && animo(s.estado), p = $("diario");
  if (!s) return;
  p.dataset.animo = a; p.textContent = a === "quieto" || a === "corre" ? "Al día con el DOF." : `Actualización diaria: ${TEXTO[a].toLowerCase()}.`; p.title = s.detalle ?? "";
  escena?.vida.diario(a === "quieto" || a === "corre"); escena?.despertar();
}

async function arrancar() {
  leerURL();
  abrir.addEventListener("click", () => desplegar(nav.hidden));
  $("salir").addEventListener("click", salir);
  busca.addEventListener("submit", (ev) => { ev.preventDefault(); const q = busca.q.value.trim(); if (q) ir({ q, f: ve.f }); });
  addEventListener("popstate", () => { leerURL(); mostrar(); });
  addEventListener("pageshow", (ev) => { if (ev.persisted) { document.body.classList.remove("saliendo"); mostrar({ instante: true }); } });
  addEventListener("keydown", (ev) => {
    const flecha = { ArrowLeft: 1, ArrowRight: -1 }[ev.key];
    if (flecha && escena && !ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.target.tagName !== "INPUT") escena.girar(flecha * 70);  // dar la vuelta sin ratón
    if (ev.key !== "Escape") return;
    if (!nav.hidden) { desplegar(false); abrir.focus(); } else if (ve.u || ve.q || ve.d) cedula.querySelector(".volver")?.click(); else if (ve.s) ir({ f: ve.f });
  });
  const datos = traerSalas();
  try {
    const { montarPozo } = await import("./pozo.js");
    escena = await montarPozo(lienzo, { reducido, tapa: () => cedula.hidden ? null : cedula.getBoundingClientRect(), actual: () => donde, perder: sinEscena,
      tocar: (s) => s === "salida" ? salir() : ir({ s, f: ve.f }) });
  } catch (e) { console.warn("Sin escena 3D:", e); sinEscena(); }
  await Promise.race([datos, new Promise(r => setTimeout(r, 1500))]);
  if (escena) { escena.vida.areas(salas.filter(s => s.reciente).map(s => s.id)); escena.ver(donde, true); }
  document.body.classList.remove("cargando");
  if (aviso.dataset.falla !== "1") aviso.textContent = "";
  traerDiario().catch(() => {});  // sin este dato la página sirve igual
}

arrancar().then(() => { window.bakerland = escena; });
