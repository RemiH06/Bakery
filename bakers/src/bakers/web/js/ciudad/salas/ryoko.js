// Ryoko por dentro: la maleta que es aeropuerto. La torre de control es el despliegue y se pone ámbar si espera visto bueno; el equipaje da
// vueltas mientras el respaldo esté al día; los aviones vuelan mientras su revisión de salud salga bien. El tablero los junta al frente, y en
// sus otras tres caras van las rutas que vigila con su mejor precio: a la derecha y atrás las de viaje redondo, a la izquierda las de solo ida.
import { animoDe, corta, cuenta, dia, enlaces, MOTIVO, nombreEnlace, num, responde, seccion, servicios, varios, versiones } from "./comun.js";

const DICE = { fallo: "FALLÓ", atrasado: "TARDE", espera: "ESPERA", corre: "EN CURSO", quieto: "BIEN", descansa: "QUIETO", nadie: "SIN SEÑAL" }, RENGLONES = 5;
const VUELAN = ["quieto", "corre"], ZONAS = ["America/Mexico_City", "Asia/Tokyo", "Europe/Lisbon", "Asia/Seoul", "America/Mexico_City", "Asia/Tokyo"];  // en el orden de la pared
const PIEZAS = { despliegue: ["torre", "La torre de control", "La versión que corre"], respaldo: ["banda", "El equipaje", "La copia de sus datos: da vueltas si está al día"], salud: ["vuelos", "Los aviones", "La revisión de cada hora: vuelan si sale bien"] };

const aLas = (iso, ahora) => { const d = dia(iso, ahora); return d === "HOY" ? new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false }) : d; };

const MESES = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"], pesos = (n) => `$${num(n)}`;
const cuando = ({ salida, regreso }) => {
  const [s, r] = [salida, regreso ?? ""].map(x => { const [, m, d] = x.split("-").map(Number); return [d, MESES[m - 1]]; });
  return !regreso ? `${s[0]} ${s[1]} IDA` : salida.slice(0, 7) === regreso.slice(0, 7) ? `${s[0]}-${r[0]} ${s[1]}` : `${s.join(" ")}-${r.join(" ")}`;
};
// «Guadalajara → Tokio» cabe como «GDL-Tokio»: de cada ciudad de donde sale alguna ruta se sabe la clave de su aeropuerto
const extremos = ({ nombre }) => nombre.split("→").map(x => x.trim());
const claves = (rutas) => Object.fromEntries(rutas.map(r => [extremos(r)[0], /^[A-Z]{3}(?![A-Z])/.exec(r.origen)?.[0]]));
// `rango` es entre cuánto y cuánto suele costar, según Google
const juicio = ({ precio, rango }) => !rango ? "" : precio < rango[0] ? "barato" : precio > rango[1] ? "caro" : "";
const RUTAS = [["redondos", "Viaje redondo", false, 2 * RENGLONES], ["sencillos", "Solo ida", true, RENGLONES]];  // y cuántas caben en sus caras

export const PIDE = ["enlaces", "cuentas"], LISTA = "Salidas";
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, s => s.proyecto === "ryoko"), de = (p) => todos.find(s => s.proceso === p), ligas = enlaces(mundo, x => x.proyecto === "ryoko"), mal = ligas.filter(x => !responde(x));
  const secciones = [
    seccion("tablero", "El tablero de salidas", "Todo lo de Ryoko, y por dónde se entra", { eco: !mal.length, procesos: todos, animo: mal.length ? "fallo" : todos.length ? animoDe(todos) : "nadie", aviso: mal.length ? "No responde" : undefined,
      dice: mal.length ? "No responde" : todos.length ? varios(todos.length, "proceso", "procesos") : "Sin dato", medidas: ligas.map(x => [nombreEnlace(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: ligas.map(x => [x.url, "Ryoko"]) }),
    ...Object.entries(PIEZAS).map(([p, [id, nombre, que]]) => { const s = de(p); return seccion(id, nombre, que, s ? { procesos: [s], ...(p === "despliegue" && versiones(s)) } : { animo: "nadie", dice: "Sin dato" }); }),
  ];
  const c = cuenta(mundo, "ryoko", ahora), clave = claves(c?.rutas ?? []), rutas = Object.fromEntries(RUTAS.map(([id, , ida]) => [id, c?.rutas.filter(r => r.ida === ida) ?? null]));
  secciones.splice(1, 0, ...RUTAS.map(([id, nombre, , caben]) => { const rs = rutas[id]; return seccion(id, nombre, "El mejor precio de cada ruta que vigila", !rs ? { animo: "nadie", dice: "Sin dato" } : {
    animo: "quieto", dice: rs.length ? varios(rs.length, "ruta", "rutas") : "Ninguna ruta", medidas: rs.map(r => [`${r.nombre}, ${cuando(r).toLowerCase()}`, [pesos(r.precio), juicio(r)].filter(Boolean).join(", ")]),
    texto: [rs.length && "En pesos, el viaje más barato que sigue a la venta. En dorado, los que cuestan menos de lo usual.", rs.length > caben && `En el tablero caben ${caben}.`, c.vieja] }); }));
  const renglones = todos.map(s => [(s.proceso || s.nombre).toUpperCase(), s.proceso === "despliegue" ? corta(s.despliegue?.desplegado) || "-" : aLas(s.desde, ahora), DICE[s.animo], s.animo]);
  if (ligas.length) renglones.push(["SITIO", ligas[0].alcance === "tailnet" ? "PRIVADO" : "PÚBLICO", mal.length ? "CERRADO" : "ABIERTO", mal.length ? "fallo" : "corre"]);
  const animos = Object.fromEntries(secciones.map(s => [s.id, s.animo]));
  return { secciones, renglones: renglones.slice(0, RENGLONES), animos, rutas: rutas.redondos && Object.fromEntries(RUTAS.map(([id, , , caben]) => [id, rutas[id].slice(0, caben).map(r => [extremos(r).map(x => clave[x] ?? x).join("-"), cuando(r), pesos(r.precio), juicio(r) === "barato"])])), sale: de("despliegue")?.estado === "desplegando",
    frase: !todos.length ? "Preguntando a las máquinas…" : `${varios(todos.length, "proceso", "procesos")}${secciones.some(s => ["fallo", "atrasado", "espera"].includes(s.animo)) ? "" : ", todos bien"}.` };
}

// ---------------------------------------------------------------- la escena

export function vistas() {
  const cara = (a) => ({ a, r: 0, z: 4.5, el: 1, d: 5.6, angosta: 7.4 });
  return { tablero: cara(0), redondos: cara(90), sencillos: cara(270), torre: { r: 0, z: 8.4, az: 22, el: -4, d: 8.6, angosta: 9.6 }, banda: { r: 0, z: 1, az: 45, el: 27, d: 8.6, angosta: 9.8 }, vuelos: { r: 0, z: 8.6, az: 135, el: -9, d: 10, angosta: 10 } };
}

export function crearVida(t) {
  const { por, en, giraZ, valor, marcos, AMBAR, ROJO, GRIS, ORO, GIS } = t, aviones = t.pieza("aviones", { sec: "vuelos", sombra: true }), equipaje = t.pieza("equipaje", { sec: "banda", sombra: true }), torre = t.fija("torre");
  const [frente, ...lados] = marcos("tablero").map((m, i) => Array.from({ length: RENGLONES }, (_, j) => [[-.83, 1.02], [.18, .72], [1.01, .66]].map(([x, ancho]) => t.letrero(por(m, en(x, -.065, .455 - .36 * j)), { alto: .19, ancho, color: GIS, sec: ["tablero", "redondos", "redondos", "sencillos"][i] }))));
  const relojes = marcos("reloj").map((m, i) => t.reloj(m, { zona: ZONAS[i] })), vuela = valor(() => {}, .7), anda = valor(() => {}, 1.2);  // arrancan y frenan poco a poco
  let cielo = 0, banda = 0, puestos = "", torreDice = null, sale = false;

  return {
    datos(d) {
      sale = d.sale; vuela.a(VUELAN.includes(d.animos.vuelos) ? 1 : 0); anda.a(VUELAN.includes(d.animos.banda) ? 1 : 0);
      torreDice = { fallo: ROJO, atrasado: AMBAR, espera: AMBAR, nadie: GRIS }[d.animos.torre] ?? null; torre.luz(torreDice);
      frente.forEach((ls, j) => { const r = d.renglones[j]; ls.forEach((l, k) => l.decir(r?.[k] ?? "").color(k < 2 || !r ? GIS : ["fallo"].includes(r[3]) ? ROJO : r[3] === "nadie" ? GRIS : ORO)); });
      const rs = d.rutas ? [...d.rutas.redondos, ...Array(2 * RENGLONES - d.rutas.redondos.length).fill([]), ...d.rutas.sencillos] : [0, 1, 2].flatMap(() => [["SIN DATO"], ...Array(RENGLONES - 1).fill([])]);
      lados.flat().forEach((ls, j) => ls.forEach((l, k) => l.decir(rs[j]?.[k] ?? "").color(k === 2 && rs[j]?.[3] ? ORO : GIS)));
      t.apagar(s => ["torre", "banda", "vuelos"].includes(s) && d.animos[s] === "nadie");
    },
    mover(reloj, dt, quieto) {
      const v = vuela.paso(dt, quieto), b = anda.paso(dt, quieto);
      if (!quieto) { cielo += dt * .13 * v; banda -= dt * .16 * b; if (sale) torre.luz(Math.sin(reloj * 5) > 0 ? AMBAR : null); }
      const firma = `${cielo} ${banda}`; if (firma !== puestos) { puestos = firma; aviones.poner(giraZ(cielo), !quieto && v > 0); equipaje.poner(giraZ(banda), !quieto && b > 0); }
      for (const r of relojes) r.paso();
    },
  };
}
