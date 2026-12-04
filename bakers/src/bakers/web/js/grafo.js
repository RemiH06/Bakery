// Grafo de procesos y servicios: cada uno es una ficha que se arrastra (o se mueve con las flechas del teclado) y cada
// flecha va de lo que se usa a quien lo usa, según lo que declara el latido (`--usa`). Solo se ve: aquí no se edita
// lógica. Las fichas son botones de HTML sobre un SVG con las flechas, así el foco y el texto son los del navegador.
// Dónde quedó cada ficha se guarda en este navegador, como los colores: el teléfono y el escritorio no se acomodan igual.
// Cada proyecto es una caja que rodea a sus fichas (se recalcula al mover una), así se ve qué es de qué aunque no haya
// flechas. Los trabajos de una vez que ya terminaron bien se ocultan salvo que se pidan.
import { el, svg } from "./util.js";

const CLAVE = "bakery.grafo.2";  // .2: fichas más chicas y cajas; las posiciones de antes ya no caben
const ANCHO = 184, ALTO = 46;    // los de `.nodo-grafo` en panel.css
const PASO_X = 214, PASO_Y = 58, MARGEN = 16;
const RELLENO = 12, TITULO = 24, ENTRE_CAJAS = 28;  // de la caja de un proyecto
const MAX_FILAS = 5;             // una columna de una caja no pasa de esto: lo demás sigue en otra columna
const BASE = "bakery";
const REJILLA = 8;              // al soltar, la ficha cae en múltiplos de esto
const UMBRAL = 4;               // px: menos que esto es un clic con el pulso movido, no un arrastre
const FLECHAS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function leer() {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(CLAVE) || "{}"))
      .filter(([, p]) => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && v >= 0 && v < 20000)));
  } catch { return {}; }
}
function guardar(p) { try { localStorage.setItem(CLAVE, JSON.stringify(p)); } catch { /* sin almacenamiento: vale esta visita */ } }

// [{ de, a }] con las claves de las fichas; agrega a `nodos` una ficha hueca por cada dependencia que nadie reporta
export function aristas(nodos) {
  const res = [], huecas = new Map();
  for (const n of nodos) {
    for (const id of n.usa) {
      // El mismo servicio puede estar en dos máquinas: gana el de la suya
      const candidatos = nodos.filter(x => x.ids.includes(id));
      let de = candidatos.find(x => x.maquina === n.maquina) || candidatos[0] || huecas.get(id);
      if (!de) {
        de = { clave: `?/${id}`, ids: [id], maquina: "", proyecto: id.split(".")[0], titulo: id.split(".").slice(1).join("."),
          bajo: "nadie lo reporta", estado: "no se ve", clase: "e-pendiente", mal: true, usa: [] };
        huecas.set(id, de);
      }
      if (de !== n && !res.some(r => r.de === de.clave && r.a === n.clave)) res.push({ de: de.clave, a: n.clave });
    }
  }
  return { aristas: res, nodos: [...nodos, ...huecas.values()] };
}

// Acomodo inicial: una caja por proyecto (Bakery primero, luego las más grandes), acomodadas en renglones al ancho
// visible. Dentro de cada caja, lo conectado en columnas de lo que se usa a quien lo usa; lo suelto, al final.
export function acomodar(nodos, flechas, anchoVisible) {
  const ancho = Math.max(anchoVisible, 640);
  const grupos = new Map();
  for (const n of nodos) grupos.set(n.proyecto, [...(grupos.get(n.proyecto) || []), n]);
  const orden = [...grupos].sort(([a, xs], [b, ys]) => (b === BASE) - (a === BASE) || ys.length - xs.length || a.localeCompare(b, "es"));
  const pos = {};
  let x = MARGEN, y = MARGEN, altoRenglon = 0;
  for (const [, ns] of orden) {
    const claves = new Set(ns.map(n => n.clave));
    const dentro = flechas.filter(f => claves.has(f.de) && claves.has(f.a));
    const padres = new Map(ns.map(n => [n.clave, dentro.filter(f => f.a === n.clave).map(f => f.de)]));
    const unidos = new Set(dentro.flatMap(f => [f.de, f.a]));
    const nivel = new Map();
    const medir = (c, camino = new Set()) => {
      if (nivel.has(c)) return nivel.get(c);
      if (camino.has(c)) return 0;  // un ciclo declarado no cuelga la página
      nivel.set(c, Math.max(0, ...padres.get(c).map(p => medir(p, new Set([...camino, c])) + 1)));
      return nivel.get(c);
    };
    const porNivel = [];
    for (const n of ns) if (unidos.has(n.clave)) (porNivel[medir(n.clave)] ||= []).push(n.clave);
    const renglon = new Map(), columnas = [];
    for (const col of porNivel.filter(Boolean)) {
      const media = (c) => {
        const ys = padres.get(c).filter(p => renglon.has(p)).map(p => renglon.get(p));
        return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Infinity;
      };
      const orden_ = col.map(c => [c, media(c)]).sort((a, b) => (a[1] === b[1] ? 0 : a[1] - b[1])).map(([c]) => c);
      for (let i = 0; i < orden_.length; i += MAX_FILAS) {
        const tramo = orden_.slice(i, i + MAX_FILAS);
        tramo.forEach((c, k) => renglon.set(c, k));
        columnas.push(tramo);
      }
    }
    const sueltas = ns.filter(n => !unidos.has(n.clave)).map(n => n.clave);
    for (let i = 0; i < sueltas.length; i += MAX_FILAS) columnas.push(sueltas.slice(i, i + MAX_FILAS));
    const filas = Math.max(...columnas.map(c => c.length));
    const w = columnas.length * PASO_X - (PASO_X - ANCHO) + 2 * RELLENO;
    const h = filas * PASO_Y - (PASO_Y - ALTO) + 2 * RELLENO + TITULO;
    if (x > MARGEN && x + w > ancho - MARGEN) { x = MARGEN; y += altoRenglon + ENTRE_CAJAS; altoRenglon = 0; }
    columnas.forEach((col, cx) => col.forEach((c, cy) => { pos[c] = [x + RELLENO + cx * PASO_X, y + TITULO + RELLENO + cy * PASO_Y]; }));
    x += w + ENTRE_CAJAS;
    altoRenglon = Math.max(altoRenglon, h);
  }
  return pos;
}

// [proyecto, x, y, ancho, alto] de la caja de cada proyecto, alrededor de donde estén sus fichas
function cajas(nodos, pos) {
  const grupos = new Map();
  for (const n of nodos) grupos.set(n.proyecto, [...(grupos.get(n.proyecto) || []), pos[n.clave]]);
  return [...grupos].map(([p, ps]) => {
    const x = Math.min(...ps.map(q => q[0])) - RELLENO, y = Math.min(...ps.map(q => q[1])) - RELLENO - TITULO;
    return [p, x, y, Math.max(...ps.map(q => q[0])) + ANCHO + RELLENO - x, Math.max(...ps.map(q => q[1])) + ALTO + RELLENO - y];
  });
}

// La flecha sale del lado de la ficha que mira hacia la otra: de lado si están lejos en horizontal, si no, por abajo
// o por arriba. Así una flecha hacia la izquierda o hacia abajo no le da la vuelta a la ficha.
function curva([x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  if (Math.abs(dx) >= ANCHO * 0.8) {
    const s = Math.sign(dx);
    const a = [x1 + (s > 0 ? ANCHO : 0), y1 + ALTO / 2], b = [x2 + (s > 0 ? 0 : ANCHO), y2 + ALTO / 2];
    const t = Math.max(30, Math.abs(b[0] - a[0]) / 2);
    return `M${a[0]},${a[1]}C${a[0] + s * t},${a[1]} ${b[0] - s * t},${b[1]} ${b[0]},${b[1]}`;
  }
  const s = Math.sign(dy) || 1;
  const a = [x1 + ANCHO / 2, y1 + (s > 0 ? ALTO : 0)], b = [x2 + ANCHO / 2, y2 + (s > 0 ? 0 : ALTO)];
  const t = Math.max(20, Math.abs(b[1] - a[1]) / 2);
  return `M${a[0]},${a[1]}C${a[0]},${a[1] + s * t} ${b[0]},${b[1] - s * t} ${b[0]},${b[1]}`;
}

export function crear(alElegir) {
  let movidas = leer();      // solo lo que alguien movió; lo demás se acomoda solo
  let pos = {}, nodos = [], flechas = [], elegida = null, arrastre = null, pendiente = null;
  let conSueltos = false;    // los trabajos de una vez que ya terminaron bien, ocultos por defecto
  const fichas = new Map();  // clave -> botón: se reusan entre consultas para no perder el foco
  const punta = (id) => {
    const m = svg("marker", { id, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 8, markerHeight: 8, orient: "auto", markerUnits: "userSpaceOnUse" });
    m.append(svg("path", { d: "M0,0L8,4L0,8Z", class: id }));
    return m;
  };
  const defs = svg("defs");
  defs.append(punta("punta"), punta("punta-mal"), punta("punta-viva"));
  const capa = svg("svg", { class: "flechas", "aria-hidden": "true" });
  const plano = el("div", { class: "plano" }, capa);
  const marco = el("div", { class: "marco-grafo", role: "group", "aria-label": "Grafo de procesos y servicios", "aria-describedby": "grafo-ayuda" }, plano);
  const botonSueltos = el("button", { type: "button", class: "boton", "aria-pressed": "false",
    onclick: () => { conSueltos = !conSueltos; pintar(nodosDados); } });
  const raiz = el("div", { class: "pila" },
    el("div", { class: "fila" },
      el("p", { class: "ayuda", id: "grafo-ayuda" }, "Cada caja es un proyecto y la flecha va de lo que se usa a quien lo usa. Arrastra una ficha para moverla, o enfócala y usa las flechas del teclado (con Mayús, más lejos)."),
      botonSueltos,
      el("button", { type: "button", class: "boton", onclick: () => { movidas = {}; guardar(movidas); pintar(nodosDados); } }, "Acomodar solo")),
    marco);
  let nodosDados = [];

  function colocar(clave) {
    const b = fichas.get(clave), [x, y] = pos[clave];
    b.style.left = `${x}px`;  // por CSSOM: la CSP no deja atributos style
    b.style.top = `${y}px`;
  }

  function trazar() {
    const marcos = cajas(nodos, pos);
    const ancho = Math.max(0, ...marcos.map(c => c[1] + c[3])) + MARGEN;
    const alto = Math.max(0, ...marcos.map(c => c[2] + c[4])) + MARGEN;
    plano.style.width = `${ancho}px`;
    plano.style.height = `${alto}px`;
    capa.setAttribute("width", ancho);
    capa.setAttribute("height", alto);
    const mal = new Set(nodos.filter(n => n.mal).map(n => n.clave));
    const conMal = new Set(nodos.filter(n => n.mal).map(n => n.proyecto));
    capa.replaceChildren(defs, ...marcos.flatMap(([p, x, y, w, h]) => [
      svg("rect", { x, y, width: w, height: h, rx: 10, class: `caja-proyecto${conMal.has(p) ? " con-mal" : ""}` }),
      Object.assign(svg("text", { x: x + 12, y: y + 17, class: "titulo-caja" }), { textContent: p })]),
    ...flechas.map(({ de, a }) => {
      const tono = elegida === de || elegida === a ? "viva" : mal.has(de) ? "mal" : "";
      const ajena = nodo(de)?.proyecto !== nodo(a)?.proyecto;  // entre proyectos: tenue hasta elegir una de sus fichas
      return svg("path", { d: curva(pos[de], pos[a]), "marker-end": `url(#punta${tono ? `-${tono}` : ""})`,
        class: `flecha ${tono} ${mal.has(de) ? "cortada" : ""} ${ajena && !tono ? "ajena" : ""}` });
    }));
  }

  function mover(clave, x, y) {
    const r = (v) => Math.max(0, Math.round(v / REJILLA) * REJILLA);
    pos[clave] = [r(x), r(y)];
    movidas[clave] = pos[clave];
    colocar(clave);
    trazar();
  }

  function elegir(clave, enfocar = false) {
    elegida = clave;
    for (const [c, b] of fichas) b.setAttribute("aria-pressed", String(c === clave));
    trazar();
    avisar();
    if (enfocar) fichas.get(clave)?.focus();
  }

  const nodo = (c) => nodos.find(n => n.clave === c);
  function avisar() {
    const n = nodo(elegida);
    alElegir(n || null, n ? { usa: flechas.filter(f => f.a === n.clave).map(f => nodo(f.de)),
      loUsan: flechas.filter(f => f.de === n.clave).map(f => nodo(f.a)) } : null);
  }

  function ficha(clave) {
    const b = el("button", { type: "button", class: "nodo-grafo", "aria-pressed": "false" });
    let huboArrastre = false;
    b.addEventListener("click", () => { if (!huboArrastre) elegir(clave); huboArrastre = false; });
    b.addEventListener("pointerdown", (ev) => {
      huboArrastre = false;
      if (ev.button !== 0 || !ev.isPrimary) return;
      arrastre = { clave, x: ev.clientX, y: ev.clientY, base: pos[clave], desplazo: [marco.scrollLeft, marco.scrollTop] };
      b.setPointerCapture(ev.pointerId);
    });
    b.addEventListener("pointermove", (ev) => {
      if (arrastre?.clave !== clave) return;
      const dx = ev.clientX - arrastre.x + marco.scrollLeft - arrastre.desplazo[0], dy = ev.clientY - arrastre.y + marco.scrollTop - arrastre.desplazo[1];
      if (!huboArrastre && Math.hypot(dx, dy) < UMBRAL) return;
      huboArrastre = true;
      b.classList.add("en-mano");
      mover(clave, arrastre.base[0] + dx, arrastre.base[1] + dy);
    });
    b.addEventListener("lostpointercapture", () => {  // al soltar y también si el sistema cancela el gesto
      if (arrastre?.clave !== clave) return;
      arrastre = null;
      b.classList.remove("en-mano");
      if (huboArrastre) guardar(movidas);
      if (pendiente) { const p = pendiente; pendiente = null; pintar(p); }
    });
    b.addEventListener("keydown", (ev) => {
      const d = FLECHAS[ev.key];
      if (!d || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault();
      const paso = REJILLA * (ev.shiftKey ? 8 : 2);
      mover(clave, pos[clave][0] + d[0] * paso, pos[clave][1] + d[1] * paso);
      guardar(movidas);
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    fichas.set(clave, b);
    plano.append(b);
    return b;
  }

  function pintar(dados) {
    if (arrastre) { pendiente = dados; return; }  // una consulta a medio arrastre no le quita la ficha a nadie
    nodosDados = dados;
    const sueltos = dados.filter(n => n.suelto).length;
    botonSueltos.hidden = !sueltos;
    botonSueltos.setAttribute("aria-pressed", String(conSueltos));
    botonSueltos.textContent = `Trabajos de una vez (${sueltos})`;
    ({ aristas: flechas, nodos } = aristas(conSueltos ? dados : dados.filter(n => !n.suelto)));
    pos = { ...acomodar(nodos, flechas, marco.clientWidth) };
    for (const n of nodos) if (movidas[n.clave]) pos[n.clave] = movidas[n.clave];
    const vivas = new Set(nodos.map(n => n.clave));
    for (const [c, b] of fichas) if (!vivas.has(c)) { b.remove(); fichas.delete(c); }
    for (const n of nodos) {
      const b = fichas.get(n.clave) || ficha(n.clave);
      const usa = flechas.filter(f => f.a === n.clave).map(f => nodo(f.de).titulo);
      b.classList.toggle("con-mal", n.mal);
      b.classList.toggle("hueca", !n.maquina);
      b.title = `${n.titulo}: ${n.estado}`;
      b.setAttribute("aria-label", [n.titulo, n.bajo, n.estado, usa.length ? `usa ${usa.join(", ")}` : null].filter(Boolean).join(", "));
      if (n.desc) b.title = `${n.titulo}: ${n.desc} (${n.estado})`;
      b.replaceChildren(el("b", {}, n.titulo), el("span", { class: "estado" }, el("span", { class: n.clase }, n.estado), n.maquina ? ` · ${n.maquina}` : ""));
      colocar(n.clave);
    }
    if (elegida && !vivas.has(elegida)) elegida = null;
    elegir(elegida);
  }

  return { raiz, pintar, elegir };
}
