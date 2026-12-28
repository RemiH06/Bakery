// Ryoko por dentro: la maleta que es aeropuerto. La torre de control es el despliegue y se pone ámbar si espera visto bueno; el equipaje da
// vueltas mientras el respaldo esté al día; los aviones vuelan mientras su revisión de salud salga bien. El tablero los junta.
import { animoDe, corta, dia, enlaces, MOTIVO, nombreEnlace, responde, seccion, servicios, varios, versiones } from "./comun.js";

const DICE = { fallo: "FALLÓ", atrasado: "TARDE", espera: "ESPERA", corre: "EN CURSO", quieto: "BIEN", descansa: "QUIETO", nadie: "SIN SEÑAL" }, RENGLONES = 5;
const VUELAN = ["quieto", "corre"], ZONAS = ["America/Mexico_City", "Asia/Tokyo", "Europe/Lisbon", "Asia/Seoul", "America/Mexico_City", "Asia/Tokyo"];  // en el orden de la pared
const PIEZAS = { despliegue: ["torre", "La torre de control", "La versión que corre"], respaldo: ["banda", "El equipaje", "La copia de sus datos: da vueltas si está al día"], salud: ["vuelos", "Los aviones", "La revisión de cada hora: vuelan si sale bien"] };

const aLas = (iso, ahora) => { const d = dia(iso, ahora); return d === "HOY" ? new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false }) : d; };

export const PIDE = ["enlaces"], LISTA = "Salidas";
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, s => s.proyecto === "ryoko"), de = (p) => todos.find(s => s.proceso === p), ligas = enlaces(mundo, x => x.proyecto === "ryoko"), mal = ligas.filter(x => !responde(x));
  const secciones = [
    seccion("tablero", "El tablero de salidas", "Todo lo de Ryoko, y por dónde se entra", { eco: !mal.length, procesos: todos, animo: mal.length ? "fallo" : todos.length ? animoDe(todos) : "nadie", aviso: mal.length ? "No responde" : undefined,
      dice: mal.length ? "No responde" : todos.length ? varios(todos.length, "proceso", "procesos") : "Sin dato", medidas: ligas.map(x => [nombreEnlace(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: ligas.map(x => [x.url, "Ryoko"]) }),
    ...Object.entries(PIEZAS).map(([p, [id, nombre, que]]) => { const s = de(p); return seccion(id, nombre, que, s ? { procesos: [s], ...(p === "despliegue" && versiones(s)) } : { animo: "nadie", dice: "Sin dato" }); }),
  ];
  const renglones = todos.map(s => [(s.proceso || s.nombre).toUpperCase(), s.proceso === "despliegue" ? corta(s.despliegue?.desplegado) || "-" : aLas(s.desde, ahora), DICE[s.animo], s.animo]);
  if (ligas.length) renglones.push(["SITIO", ligas[0].alcance === "tailnet" ? "PRIVADO" : "PÚBLICO", mal.length ? "CERRADO" : "ABIERTO", mal.length ? "fallo" : "corre"]);
  const animos = Object.fromEntries(secciones.map(s => [s.id, s.animo]));
  return { secciones, renglones: renglones.slice(0, RENGLONES), animos, sale: de("despliegue")?.estado === "desplegando",
    frase: !todos.length ? "Preguntando a las máquinas…" : `${varios(todos.length, "proceso", "procesos")}${secciones.some(s => ["fallo", "atrasado", "espera"].includes(s.animo)) ? "" : ", todos bien"}.` };
}

// ---------------------------------------------------------------- la escena

export function vistas() {
  return { tablero: { r: 0, z: 4.5, az: 0, el: 1, d: 5.6, angosta: 7.4 }, torre: { r: 0, z: 8.4, az: 22, el: -4, d: 8.6, angosta: 9.6 }, banda: { r: 0, z: 1, az: 45, el: 27, d: 8.6, angosta: 9.8 }, vuelos: { r: 0, z: 8.6, az: 135, el: -9, d: 10, angosta: 10 } };
}

export function crearVida(t) {
  const { por, en, giraZ, valor, marcos, AMBAR, ROJO, GRIS, ORO, GIS } = t, aviones = t.pieza("aviones", { sec: "vuelos", sombra: true }), equipaje = t.pieza("equipaje", { sec: "banda", sombra: true }), torre = t.fija("torre");
  const caras = marcos("tablero").map(m => Array.from({ length: RENGLONES }, (_, j) => [[-.92, .70], [.02, .82], [.98, .74]].map(([x, ancho]) => t.letrero(por(m, en(x, -.065, .455 - .36 * j)), { alto: .19, ancho, color: GIS, sec: "tablero" }))));
  const relojes = marcos("reloj").map((m, i) => t.reloj(m, { zona: ZONAS[i] })), vuela = valor(() => {}, .7), anda = valor(() => {}, 1.2);  // arrancan y frenan poco a poco
  let cielo = 0, banda = 0, puestos = "", torreDice = null, sale = false;

  return {
    datos(d) {
      sale = d.sale; vuela.a(VUELAN.includes(d.animos.vuelos) ? 1 : 0); anda.a(VUELAN.includes(d.animos.banda) ? 1 : 0);
      torreDice = { fallo: ROJO, atrasado: AMBAR, espera: AMBAR, nadie: GRIS }[d.animos.torre] ?? null; torre.luz(torreDice);
      for (const filas of caras) filas.forEach((ls, j) => { const r = d.renglones[j]; ls.forEach((l, k) => l.decir(r?.[k] ?? "").color(k < 2 || !r ? GIS : ["fallo"].includes(r[3]) ? ROJO : r[3] === "nadie" ? GRIS : ORO)); });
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
