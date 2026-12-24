// Ciudad Bakery, prototipo (plan 1.14): la casa de un proyecto y el monito de un proceso, con lo que dice /api/maquina.
// Cuál se ve va en la URL (?m=máquina&p=proyecto.proceso); sin eso, el que esté peor.
import { api, el, hora, listaMaquinas, poner } from "../util.js";
import { descripcion } from "../procesos.js";
import { animo, clave, peor, TEXTO, vecinos } from "./estados.js";

const CADA = 8000;     // ms entre consultas: un servicio que se cae no deja latido, así que /api/eventos no lo avisa
const ESPERA = 8000;   // lo que se espera a una máquina, igual que en la hoja «Máquinas»
const INTENTOS = 2;    // fallas seguidas antes de apagar el barrio: una sola puede ser la red
const COLORES = ["#F27BA6", "#A08CF0", "#8DBF4A", "#E6C93A", "#7DB8EE", "#F8B79A", "#F0566A", "#C9A27A"];

const $ = (id) => document.getElementById(id);
const ficha = $("ficha"), menu = $("proceso"), aviso = $("aviso"), lienzo = $("maqueta");
const ultimos = new Map();  // máquina -> su última respuesta
let maquinas = [], elegido = null, fallas = 0, fuente = null, reloj = 0, maqueta = null, dicho = "", enMenu = "";

const pedir = (m) => api(`${m.url}/api/maquina`, null, AbortSignal.timeout(ESPERA));
// El mismo proyecto, el mismo color en cualquier máquina
const colorDe = (proyecto) => COLORES[[...proyecto].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % COLORES.length];

async function montar() {
  const [{ crearEscena }, { crearCasa, crearSuelo }, { crearMonito }] = await Promise.all([import("./escena.js"), import("./casa.js"), import("./monito.js")]);
  const e = crearEscena(lienzo);
  e.escena.add(crearSuelo(e.masa));
  let casa = null, monito = null, color = null;
  return {
    pintar(proyecto, deLaCasa, delMonito) {
      if (color !== colorDe(proyecto)) {
        if (casa) { e.quitar(casa); e.quitar(monito); }
        color = colorDe(proyecto);
        casa = crearCasa(e.masa, color); monito = crearMonito(e.masa, color);
        casa.grupo.position.set(-.35, 0, -.75);
        e.agregar(casa); e.agregar(monito);
      }
      e.apagar(delMonito === "nadie");
      casa.poner(deLaCasa); monito.poner(delMonito);
      e.refrescar();
    },
  };
}

const vecinosDe = (m) => vecinos(ultimos.get(m.nombre)?.servicios ?? []);
const actual = () => maquinas.find(m => m.nombre === elegido?.m);
const servicioActual = () => vecinosDe(actual()).find(s => clave(s) === elegido.p);

function elegirPeor() {
  const todos = maquinas.flatMap(m => vecinosDe(m).map(s => ({ m: m.nombre, p: clave(s), a: animo(s.estado) })));
  const cual = peor(todos.map(x => x.a));
  return todos.find(x => x.a === cual) ?? { m: maquinas[0].nombre, p: "" };
}

function pintarMenu() {
  const firma = JSON.stringify(maquinas.map(m => [m.nombre, vecinosDe(m).map(s => [clave(s), s.estado])]));
  if (firma !== enMenu) armarMenu();  // rehacerlo en cada consulta lo cerraría mientras alguien elige
  enMenu = firma;
  menu.value = `${elegido.m} ${elegido.p}`;
}

function armarMenu() {
  poner(menu, maquinas.map(m => {
    const ss = vecinosDe(m).sort((a, b) => clave(a).localeCompare(clave(b), "es"));
    return el("optgroup", { label: m.nombre }, ss.length
      ? ss.map(s => el("option", { value: `${m.nombre} ${clave(s)}` }, `${clave(s)}: ${s.estado}`))
      : el("option", { value: `${m.nombre} ` }, "sin respuesta"));
  }));
}

function pintar() {
  const m = actual(), s = servicioActual(), muda = fallas >= INTENTOS || !ultimos.has(m.nombre);
  const proyecto = elegido.p.split(".")[0] || m.nombre;
  const suyo = muda ? "nadie" : s ? animo(s.estado) : "fallo";
  const casa = muda ? "nadie" : peor(vecinosDe(m).filter(x => x.proyecto === proyecto).map(x => animo(x.estado)));
  const visto = ultimos.get(m.nombre)?.hora;
  maqueta?.pintar(proyecto, casa, suyo);
  ficha.dataset.animo = suyo;
  poner(ficha,
    el("h2", {}, s ? s.proceso || s.nombre : elegido.p || m.nombre),
    el("p", { class: "tenue" }, `${proyecto}, en ${m.nombre}`),
    el("p", { class: "dice" }, TEXTO[suyo]),
    s && el("p", { class: "ayuda" }, descripcion(s)),
    muda ? el("p", { class: "ayuda" }, visto ? `Último dato: ${hora(visto)}` : "Sin datos desde que se abrió la página.")
      : s ? el("p", { class: "ayuda" }, [s.estado, s.detalle, s.desde && `${s.proceso ? "última" : "desde"} ${hora(s.desde)}`].filter(Boolean).join(" · "))
      : el("p", { class: "ayuda" }, "La máquina responde, pero ya no reporta este proceso."),
    !muda && casa !== suyo && el("p", { class: "ayuda" }, `En la casa hay algo más urgente: ${TEXTO[casa].toLowerCase()}.`),
    el("a", { href: `/#maquinas?${new URLSearchParams({ m: m.nombre })}` }, "Ver en Máquinas"));
  const frase = `${elegido.p || m.nombre}, en ${m.nombre}: ${TEXTO[suyo]}`;
  if (frase !== dicho) $("voz").textContent = dicho = frase;  // el lector de pantalla solo oye los cambios
}

async function consultar() {
  const m = actual();
  try {
    const d = await pedir(m);
    ultimos.set(m.nombre, d);
    if (m !== actual()) return;
    fallas = 0; aviso.textContent = "";
    pintarMenu();
  } catch {
    if (m !== actual()) return;
    fallas++;
    if (fallas >= INTENTOS) {  // ¿es esa máquina, o la red de quien mira?
      const otras = await Promise.allSettled(maquinas.filter(x => x !== m).map(pedir));
      if (m !== actual() || fallas < INTENTOS) return;
      aviso.textContent = otras.some(o => o.status === "fulfilled") ? "" : "Ninguna máquina contesta: puede ser la conexión de este dispositivo.";
    }
  }
  pintar();
}

// Una vuelta a la vez: la siguiente se agenda al terminar, para que una máquina lenta no junte consultas
async function vuelta() {
  clearTimeout(reloj);
  const m = actual();
  if (!document.hidden) await consultar();
  if (m !== actual()) return;
  clearTimeout(reloj);
  if (!document.hidden) reloj = setTimeout(vuelta, fallas === 1 ? 1000 : CADA);
}

function escuchar() {
  fuente?.close();
  if (document.hidden) return;
  fuente = new EventSource(`${actual().url}/api/eventos`);
  fuente.addEventListener("cambio", vuelta);
}

function elegir(m, p) {
  elegido = { m, p };
  fallas = ultimos.has(m) ? 0 : INTENTOS;
  aviso.textContent = "";
  history.replaceState(null, "", `?${new URLSearchParams(elegido)}`);
  pintar(); escuchar(); vuelta();
}

async function arrancar() {
  try { maqueta = await montar(); }
  catch (e) {
    console.warn("Sin maqueta 3D:", e);
    document.body.classList.add("sin-3d");
  }
  try {
    const d = await listaMaquinas();
    maquinas = [{ nombre: d.local, url: "" }, ...Object.entries(d.agentes).map(([nombre, url]) => ({ nombre, url }))];
  } catch (e) { aviso.textContent = `Sin lista de máquinas: ${e.message}`; return; }
  const q = new URLSearchParams(location.search), pedida = maquinas.find(m => m.nombre === q.get("m"));
  const llegan = maquinas.map(m => pedir(m).then(d => { ultimos.set(m.nombre, d); if (elegido) pintarMenu(); }, () => {}));
  // Si la URL ya dice cuál, no se espera a las demás: una apagada tarda 8 s en darse por muda
  await (pedida ? llegan[maquinas.indexOf(pedida)] : Promise.all(llegan));
  elegido = pedida && q.get("p") ? { m: pedida.nombre, p: q.get("p") } : elegirPeor();
  pintarMenu();
  menu.addEventListener("change", () => { const [m, p] = menu.value.split(" "); elegir(m, p); });
  document.addEventListener("visibilitychange", () => { escuchar(); vuelta(); });
  elegir(elegido.m, elegido.p);
}
arrancar();
