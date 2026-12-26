// LinNeo por dentro: el zoológico alrededor del árbol de la vida. Tocar una sección lleva ahí la cámara y abre su cédula,
// con conteos y especies de verdad. En la URL va lo que se ve (?s=sección&e=especie), así el botón de atrás funciona.
import { api, el, enlace, listaMaquinas, poner } from "../util.js";

// Hacia dónde mira la cámara en cada sección (`camara.js` explica las medidas; `caja` es lo que tiene que caber: ancho y alto).
// El ángulo es el del pabellón en el anillo, así que cada sección se ve con el árbol y el otro lado del zoológico atrás
const GENERAL = { r: 0, z: 2.8, az: -16, el: 16, d: 43, angosta: 50 };
const VISTAS = {
  acuario: { a: 40, r: 12.4, z: 1.9, az: 4, el: 15, caja: [8.6, 5], fondo: 1.5 },
  herpetario: { a: 86, r: 12.6, z: 1.3, az: -6, el: 21, caja: [9.4, 4.8], fondo: 1.5 },
  sabana: { a: 153, r: 12, z: 1.7, az: -10, el: 17, caja: [13, 6], fondo: 1 },
  moluscos: { a: 215, r: 12.6, z: 1.1, az: -4, el: 25, caja: [8.8, 4.4], fondo: 1 },
  cactario: { a: 260, r: 12.6, z: 1.4, az: 4, el: 18, caja: [9.4, 4.8], fondo: 1.5 },
  botanico: { a: 313, r: 12.4, z: 1.7, az: -8, el: 18, caja: [9.6, 5], fondo: 1.5 },
  orquidario: { a: 213.6, r: 9, z: 4.8, az: -12, el: 12, caja: [7, 4.6], fondo: 2 },
  insectario: { a: 303.6, r: 9.6, z: 7.3, az: -10, el: 5, caja: [6.4, 6.2], fondo: 1.5 },
  mariposario: { a: 33.6, r: 9, z: 8.4, az: 10, el: 9, caja: [7.6, 6], fondo: 2.5 },
  aviario: { a: 123.6, r: 9, z: 10.4, az: -10, el: 6, caja: [6.4, 6.6], fondo: 2 },
  laboratorio: { a: 86, r: 16.4, z: -2.9, az: -9, el: 7, caja: [11.4, 5], fondo: 1 },
  hormiguero: { a: 0, r: 17.5, z: -2.6, az: 7, el: 8, caja: [9.8, 6], fondo: .5 },
  hongos: { a: 260, r: 16.4, z: -2.9, az: 9, el: 7, caja: [11.2, 5], fondo: 1 },
};
const ESTADO = { LC: "Preocupación menor", NT: "Casi amenazada", VU: "Vulnerable", EN: "En peligro", CR: "En peligro crítico",
  EW: "Extinta en vida silvestre", EX: "Extinta", DD: "Datos insuficientes" };
const ESCALAS = [.5, .6, .75, 1];  // cuánto de la resolución de salida se dibuja; el promedio completa el resto
const LENTO = 18.6, HOLGADO = 17.2;  // ms por cuadro: menos de 54 por segundo baja la escala; 58 o más deja probar la siguiente

const $ = (id) => document.getElementById(id);
const lienzo = $("escena"), cedula = $("cedula"), nav = $("secciones"), abrir = $("abrir"), aviso = $("aviso");
const num = (n) => n.toLocaleString("es-MX");
const reducido = matchMedia("(prefers-reduced-motion: reduce)");
let secciones = [], seccion = "", especie = "", escena = null, base = "", turno = 0;

// ---------------------------------------------------------------- lo que se lee

const foto = (f, w) => `${base}/api/linneo/foto?${new URLSearchParams({ f, w })}`;
const datos = (id) => secciones.find(s => s.id === id);

function pintarNav() {
  poner(nav.firstElementChild, secciones.map(s => el("li", {},
    el("button", { type: "button", "aria-current": s.id === seccion && "true", onclick: () => ir(s.id) },
      el("span", {}, s.nombre), el("span", {}, s.conteos ? num(s.conteos.especies) : "")))));
}

function cuentas(c) {
  const filas = [["especies", c.especies], ["con foto", c.fotos], ["con descripción", c.descritas], ["con sonido", c.sonidos]].filter(([, n]) => n);
  const dl = el("dl", { class: "cuentas" }, filas.map(([t, n]) => [el("dt", {}, t), el("dd", {}, num(n))]));
  [...dl.children].forEach((x, i) => x.style.setProperty("--r", (i >> 1) + 1));
  return dl;
}

// Las fotos que venían en camino se cancelan: si no, ocupan las conexiones y lo siguiente espera
function vaciar() { for (const i of cedula.querySelectorAll("img")) i.removeAttribute("src"); }

async function pintarSeccion() {
  const s = datos(seccion), mio = ++turno;
  const lista = el("ul", { class: "muestras" }, Array.from({ length: 9 }, () => el("li", {}, el("span", { class: "vacia" }))));
  const otras = el("button", { type: "button", onclick: () => llenar() }, "Ver otras nueve");
  const i = secciones.indexOf(s), sigue = secciones[(i + 1) % secciones.length], cuenta = el("div", {}, s.conteos && cuentas(s.conteos));
  vaciar();
  poner(cedula,
    el("button", { type: "button", class: "volver", onclick: () => ir("") }, "Volver al árbol"),
    el("div", {}, el("h2", { tabindex: "-1" }, s.nombre), el("p", { class: "que" }, s.que, ", ", el("em", { lang: "la" }, s.latin))),
    cuenta, lista,
    el("div", { class: "pie" }, otras, el("button", { type: "button", onclick: () => ir(sigue.id) }, `Seguir a ${sigue.nombre}`)));
  cedula.scrollTop = 0;

  async function llenar() {
    otras.disabled = true;
    try {
      const { especies } = await api(`/api/linneo/especies?${new URLSearchParams({ s: s.id })}`);
      if (mio !== turno) return;
      poner(lista, especies.map(e => el("li", {}, el("button", { type: "button", onclick: () => ir(s.id, e.clave) },
        el("img", { src: foto(e.foto, 330), alt: "", loading: "lazy", width: 110, height: 110, onerror: (ev) => ev.target.replaceWith(el("span", { class: "vacia" })) }), e.nombre))));
      if (!especies.length) poner(lista, el("li", {}, "No llegó ninguna con foto."));
    } catch (e) { if (mio === turno) lista.replaceWith(el("p", {}, `Sin especies por ahora: ${e.message}`)); }
    otras.disabled = false;
  }
  llenar();  // sin esperarla: el foco pasa a la cédula de inmediato
}

async function pintarEspecie() {
  const s = datos(seccion), mio = ++turno, volver = el("button", { type: "button", class: "volver", onclick: () => ir(s.id) }, `Volver a ${s.nombre}`);
  vaciar();
  poner(cedula, volver, el("p", {}, "Buscando la ficha…"));
  let d;
  try { d = await api(`/api/linneo/especie?${new URLSearchParams({ clave: especie })}`); }
  catch (e) { if (mio === turno) poner(cedula, volver, el("p", {}, `No se pudo abrir la ficha: ${e.message}`)); return; }
  if (mio !== turno) return;
  const comunes = d.nombres.join(", "), filas = [["Familia", d.familia], ["Orden", d.orden], ["Estado", ESTADO[d.estado]], ["Países", d.paises && num(d.paises)]].filter(([, v]) => v);
  poner(cedula, volver,
    el("div", {}, el("h2", { class: "especie", tabindex: "-1", lang: "la" }, d.nombre), el("p", { class: "que" }, comunes || d.autor)),
    d.foto && el("img", { class: "retrato", src: foto(d.foto, 500), alt: `Foto de ${d.nombre}`, onerror: (ev) => ev.target.remove() }),
    filas.length > 0 && el("dl", { class: "datos" }, filas.map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    d.texto && el("p", { class: "texto", tabindex: "0", lang: d.lengua }, d.texto),
    d.fuente && el("p", { class: "fuente" }, `Texto de ${d.fuente === "wikipedia" ? "Wikipedia" : d.fuente}${d.foto ? "; foto de Wikimedia Commons" : ""}.`),
    el("div", { class: "pie" }, enlace(d.enlace, "Abrir en LinNeo", { class: "boton" })));
  cedula.scrollTop = 0;
}

// ---------------------------------------------------------------- dónde se está

function mostrar({ instante = false, foco = false } = {}) {
  const hay = !!datos(seccion);
  if (!hay) { seccion = especie = ""; turno++; }
  cedula.hidden = !hay; document.body.classList.toggle("con-cedula", hay);
  document.title = hay ? `${datos(seccion).nombre}, LinNeo en Bakerland` : "LinNeo, en Bakerland";
  if (hay) (especie ? pintarEspecie : pintarSeccion)().then(() => foco && cedula.querySelector("h2")?.focus({ preventScroll: true }));
  else {
    if (document.body.classList.contains("sin-3d")) desplegar(true);  // sin escena, la lista es la página
    if (foco) abrir.focus();
  }
  pintarNav();
  escena?.ver(seccion, instante);
}

function ir(s, e = "") {
  if (s === seccion && String(e) === especie) return;
  const desdeTeclado = document.activeElement !== document.body;
  seccion = s; especie = String(e);
  const q = new URLSearchParams({ ...(s && { s }), ...(especie && { e: especie }) });
  history.pushState(null, "", q.size ? `?${q}` : location.pathname);
  desplegar(false);
  mostrar({ foco: desdeTeclado });
}

function leerURL() {
  const q = new URLSearchParams(location.search);
  seccion = q.get("s") ?? ""; especie = /^\d+$/.test(q.get("e") ?? "") ? q.get("e") : "";
}

function desplegar(si) { nav.hidden = !si; abrir.setAttribute("aria-expanded", si); }

// ---------------------------------------------------------------- la escena

async function montar() {
  const [{ cargarModelo }, { crearCel, QUIETO }, { crearCamara }, { crearAnimales }] = await Promise.all(["modelo", "cel", "camara", "animales"].map(x => import(`./${x}.js`)));
  const modelo = await cargarModelo("/web/modelos/linneo.bin"), cel = crearCel(lienzo, modelo), camara = crearCamara(cel.camara), mover = crearAnimales(cel, modelo);
  let pedido = 0, antes = 0, reloj = 0, pendientes = 0, escala = 2, techo = ESCALAS.length - 1, tiempos = [], encima = "", mirando = false;

  function medir() {
    const w = lienzo.clientWidth, h = lienzo.clientHeight, vertical = h > w, r = cedula.hidden ? null : cedula.getBoundingClientRect();
    if (!w || !h) return;
    camara.medir(w, h, r && !vertical ? w - r.left : 0, r && vertical ? h - r.top : 0);
    cel.medir(w, h, ESCALAS[escala]);
    despertar();
  }

  // Baja la resolución si no alcanza; la sube una vez si sobra, y si con esa se traba ya no insiste
  function vigilar(ms) {
    if (ms > 90) return;  // la pestaña volvió o el navegador se detuvo: no cuenta
    if (camara.volando) { tiempos = []; techo = ESCALAS.length - 1; return; }  // un vuelo dura poco; al llegar se vuelve a medir
    tiempos.push(ms);
    if (tiempos.length < 60) return;
    const medio = tiempos.reduce((a, b) => a + b) / tiempos.length;
    if (medio > LENTO && escala > 0) { techo = --escala; tiempos = []; medir(); }
    else if (tiempos.length >= 240) { const cabe = medio < HOLGADO && escala < techo; tiempos = []; if (cabe) { escala++; medir(); } }
  }

  function vuelta(ms) {
    const dt = Math.min(.1, Math.max(0, (ms - antes) / 1000)), quieto = reducido.matches;
    vigilar(ms - antes); antes = ms;
    if (!quieto) { reloj += dt; mover(reloj, dt); }
    const cambio = camara.paso(dt, quieto);
    for (const [, p] of cel.piezas) { const va = p.sec && p.sec === encima && encima !== seccion ? .16 : 0; p.uToca.value += (va - p.uToca.value) * (quieto ? 1 : Math.min(1, dt * 12)); }
    cel.cuadro(reloj, camara.ahora);
    if (cambio) pendientes = QUIETO;
    // Con movimiento reducido se dibuja hasta que la imagen queda lisa y se detiene
    pedido = !quieto || pendientes-- > 0 ? requestAnimationFrame(vuelta) : 0;
  }
  function despertar() { pendientes = QUIETO; if (!pedido && !document.hidden) { antes = performance.now(); pedido = requestAnimationFrame(vuelta); } }
  document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelAnimationFrame(pedido); pedido = 0; } else despertar(); });
  reducido.addEventListener("change", despertar);
  new ResizeObserver(medir).observe(lienzo);

  // ---- tocar, arrastrar y acercar
  const dedos = new Map();
  let recorrido = 0, abierto = 0;
  const donde = (ev) => { const r = lienzo.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height]; };
  const separacion = () => { const [a, b] = [...dedos.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  async function mirar(ev) {  // una lectura a la vez: el mouse manda muchas más de las que hacen falta
    if (mirando) return;
    mirando = true;
    try { encima = camara.volando ? "" : await cel.tocar(...donde(ev)); } finally { mirando = false; }
    lienzo.classList.toggle("toca", !!encima && encima !== seccion); despertar();
  }
  lienzo.addEventListener("pointerdown", (ev) => { lienzo.setPointerCapture(ev.pointerId); dedos.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); recorrido = 0; if (dedos.size === 2) abierto = separacion(); });
  lienzo.addEventListener("pointermove", (ev) => {
    const d = dedos.get(ev.pointerId);
    if (!d) { if (ev.pointerType === "mouse") mirar(ev); return; }
    const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
    d.x = ev.clientX; d.y = ev.clientY; recorrido += Math.abs(dx) + Math.abs(dy);
    if (dedos.size === 2) { const s = separacion(); camara.acercar(abierto / s); abierto = s; } else camara.girar(dx, dy);
    despertar();
  });
  const soltar = async (ev) => {
    if (!dedos.delete(ev.pointerId) || ev.type !== "pointerup" || recorrido > 8 || dedos.size) return;
    const s = await cel.tocar(...donde(ev));
    if (s) ir(s);
  };
  for (const t of ["pointerup", "pointercancel"]) lienzo.addEventListener(t, soltar);
  lienzo.addEventListener("pointerleave", () => { encima = ""; despertar(); });
  lienzo.addEventListener("wheel", (ev) => { ev.preventDefault(); camara.acercar(Math.exp(ev.deltaY * .0011)); despertar(); }, { passive: false });
  lienzo.addEventListener("webglcontextlost", (ev) => { ev.preventDefault(); cancelAnimationFrame(pedido); pedido = 0; sinEscena(); });

  if (!reducido.matches) mover(0, 0);
  return {
    ver(s, instante) { camara.ver(VISTAS[s] ?? GENERAL, { instante: instante || reducido.matches }); encima = ""; medir(); },
    girar(dx) { camara.girar(dx, 0); despertar(); },
    estado: () => ({ az: Math.round(camara.ahora.az), escala: ESCALAS[escala], ancho: cel.tam.x, alto: cel.tam.y }),
  };
}

function sinEscena() { escena = null; document.body.classList.add("sin-3d"); desplegar(true); }

async function arrancar() {
  leerURL();
  abrir.addEventListener("click", () => desplegar(nav.hidden));
  addEventListener("popstate", () => { leerURL(); mostrar(); });
  addEventListener("keydown", (ev) => {
    const flecha = { ArrowLeft: 1, ArrowRight: -1 }[ev.key];
    if (flecha && escena && !ev.altKey && !ev.ctrlKey && !ev.metaKey) escena.girar(flecha * 70);  // dar la vuelta sin ratón
    if (ev.key !== "Escape") return;
    if (!nav.hidden) { desplegar(false); abrir.focus(); } else if (especie) ir(seccion); else if (seccion) ir("");
  });
  // Servida por el agente de la Pi, los datos de LinNeo salen del panel de Pixilate
  listaMaquinas().then(d => { base = d.panel || ""; }).catch(() => {}).finally(contar);
  try { escena = await montar(); }
  catch (e) { console.warn("Sin escena 3D:", e); sinEscena(); }
  if (escena) escena.ver(datos(seccion) || !secciones.length ? seccion : "", true);
  document.body.classList.remove("cargando");
  if (aviso.dataset.falla !== "1") aviso.textContent = "";
}

async function contar(intento = 0) {
  try {
    const d = await api("/api/linneo/secciones"), primera = !secciones.length;
    secciones = d.secciones;
    if (d.total) $("total").textContent = `${num(d.total)} especies`;
    if (primera) mostrar({ instante: true });
    else { pintarNav(); const c = datos(seccion)?.conteos, hueco = cedula.querySelector("h2")?.parentElement.nextElementSibling; if (c && !especie && hueco && !hueco.children.length) poner(hueco, cuentas(c)); }
    if (!d.listo && intento < 20) setTimeout(contar, 2500, intento + 1);
  } catch (e) { aviso.dataset.falla = "1"; aviso.textContent = `Sin datos de LinNeo: ${e.message}`; }
}

arrancar().then(() => { window.bakerland = escena; });
