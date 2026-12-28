// Correos por dentro: el buzón. Las cartas bajan y la banda anda mientras corre el servicio que manda los avisos. Cada casillero es un
// proyecto: si algo suyo pide atención levanta su bandera y le llega una cápsula por el tubo, y la campana suena mientras quede algo.
// Las cartas de su mostrador son los avisos que mandó en tres días: cuántos y cuándo, nunca lo que dicen.
import { hora } from "../../util.js";
import { cuenta, donde, num, pared, seccion, servicios, varios } from "./comun.js";

const CASILLEROS = { linneo: "LinNeo", mapo: "Mapo", proun: "Proun", ryoko: "Ryoko", senku: "Senku", tabularium: "Tabularium", bakery: "Bakery" };
const PIDEN = ["fallo", "atrasado", "espera"];

export const PIDE = ["cuentas"], ALIAS = { banda: "ranura", tubos: "ranura" }, LISTA = "Casilleros";
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, () => true), mudas = mundo.maquinas.filter(m => m.muda), piden = (ps) => ps.filter(s => PIDEN.includes(s.animo));
  const ntfy = todos.filter(s => s.proyecto === "bakery" && (s.proceso || s.nombre) === "ntfy"), reparte = ntfy.some(s => s.animo === "corre"), urgen = piden(todos), n = urgen.length + mudas.length, avisos = cuenta(mundo, "avisos", ahora);
  const suma = (temas) => temas && { dia: temas.reduce((s, t) => s + t.dia, 0), tres: temas.reduce((s, t) => s + t.tres_dias, 0), ultimo: temas.map(t => t.ultimo).sort((a, b) => Date.parse(b) - Date.parse(a))[0] };
  const cuantos_ = (c) => c ? [["Avisos en 24 horas", num(c.dia)], ["En tres días", num(c.tres)], c.ultimo && ["El último", hora(c.ultimo)]].filter(Boolean) : [];
  const casillas = [...Object.entries(CASILLEROS), ["", "Lo demás"]].map(([p, nombre]) => {
    const suyos = todos.filter(s => p ? s.proyecto === p : !Object.hasOwn(CASILLEROS, s.proyecto ?? "")), callan = p ? [] : mudas, cuantos = piden(suyos).length + callan.length;
    const temas = avisos?.temas.filter(t => p ? t.tema === p : !Object.hasOwn(CASILLEROS, t.tema)), cartas = suma(temas);
    return { nombre, suyos, callan, cuantos, cartas, medidas: [...cuantos_(cartas), ...(p ? [] : (temas ?? []).map(t => [t.tema, varios(t.tres_dias, "aviso", "avisos")]))] };
  });
  const secciones = [
    seccion("ranura", "La ranura", "El servicio que manda los avisos al teléfono", { procesos: ntfy, animo: ntfy.length ? undefined : "nadie", dice: ntfy.length ? undefined : "Sin dato", medidas: cuantos_(suma(avisos?.temas)),
      texto: [ntfy.length && (reparte ? "Las cartas bajan mientras el servicio corre." : "Sin este servicio no llega ningún aviso."), avisos ? "Las de cada mostrador sí se cuentan: son los avisos de ese proyecto en tres días." : "Nadie ha contado los avisos.", avisos?.vieja] }),
    seccion("campana", "La campana", "Suena mientras algo pida atención", { eco: true, procesos: urgen, animo: n ? undefined : "quieto", dice: n ? varios(n, "cosa por atender", "cosas por atender") : "En silencio", texto: mudas.map(m => `${m.nombre} no contesta.`) }),
    ...casillas.map(({ nombre, suyos, callan, cuantos, medidas }, i) => seccion(`casillero${i}`, nombre, i < casillas.length - 1 ? "Lo que pide este proyecto" : "Las máquinas y los proyectos sin casillero", { procesos: suyos, medidas, animo: callan.length ? "fallo" : undefined,
      dice: cuantos ? varios(cuantos, "pendiente", "pendientes") : suyos.length ? "Nada pendiente" : "Sin procesos", aviso: callan.length ? "Sin respuesta" : undefined, texto: callan.map(m => `${m.nombre} no contesta.`) })),
  ];
  const calla = ntfy.length > 0 && ntfy.every(s => s.animo === "nadie");
  return { secciones, reparte, calla, casillas: casillas.map((c, i) => ({ cuantos: c.cuantos, animo: secciones[i + 2].animo, avisos: c.cartas ? c.cartas.tres : null })), suena: n > 0,
    frase: !todos.length ? "Preguntando a las máquinas…" : `${reparte ? "Los avisos salen" : calla || !ntfy.length ? "No se sabe si salen los avisos" : "Los avisos no están saliendo"}; ${n ? varios(n, "cosa por atender", "cosas por atender") : "nada por atender"}.` };
}

// ---------------------------------------------------------------- la escena

const CARTAS = 9, GUARDADA = 1.9, FAJO = 8;  // cuánto cae la bandera de quien no pide nada, en radianes; las cartas que caben en un mostrador

export function vistas(A) {
  return { ranura: pared(178, 10.4, 5.7, 8, 5.4, { giro: -22, el: 4, lejos: 8.4 }), campana: { r: 0, z: 10.8, az: 40, el: -17, d: 9.6, angosta: 9.6 },
    ...Object.fromEntries(A.marcos["foco casillero"].map((m, i) => [`casillero${i}`, /* el cuarto queda junto a la resbaladilla */ pared(19.5 + 45 * i, donde(m).r, 3.3, 8.6, 6.2, { giro: i === 3 ? 34 : 6, el: 7, lejos: 8.4 })])) };
}

export function crearVida(t, A) {
  const { por, giraY, giraZ, valor, canal, marcos, FOCO } = t, baja = canal(A.baja), [yugo] = marcos("campana"), banderas = marcos("bandera"), fajos = marcos("fajo"), rotulos = marcos("avisos");
  const cartas = Array.from({ length: CARTAS }, (_, i) => t.pieza(`carta ${i % 3}`, { sec: "ranura" }).ver(false)), cosas = t.pieza("cosas banda", { sec: "banda", sombra: true }), campana = t.pieza("campana", { sec: "campana" });
  const casillas = marcos("foco casillero").map((m, i) => {
    const sec = `casillero${i}`, bandera = t.pieza("bandera", { sec }), rotulo = t.letrero(rotulos[i], { alto: .25, ancho: 1.14, sec }), montones = {}; let hay = 0;
    const cartas = (n) => { rotulo.decir(n === null ? "SIN DATO" : n ? varios(n, "aviso", "avisos") : "SIN AVISOS"); montones[hay]?.ver(false); hay = Math.min(n ?? 0, FAJO); if (hay) (montones[hay] ??= t.pieza(`fajo ${hay}`, { sec, m: fajos[i] })).ver(true); };
    return { cartas, va: canal(A.tubos[i]), foco: t.pieza("foco casillero", { sec, m }), capsula: t.pieza("capsula", { sec }).ver(false), sube: valor((v, anda) => bandera.poner(por(banderas[i], giraY(GUARDADA * (1 - v))), anda), 3), pide: false };
  });
  const fuerza = valor(() => {}, 1.5); let reparte = false, giro = 0, puesta = NaN;

  return {
    datos(d) {
      reparte = d.reparte; fuerza.a(d.suena ? 1 : 0); for (const c of cartas) c.ver(reparte);
      d.casillas.forEach((c, i) => { const x = casillas[i]; x.pide = c.cuantos > 0; x.sube.a(x.pide ? 1 : 0); x.foco.luz(FOCO[c.animo]); x.capsula.ver(x.pide); x.cartas(c.avisos); });
      t.apagar(s => d.calla && (s === "ranura" || s === "banda"));
    },
    mover(reloj, dt, quieto) {
      const anda = reparte && !quieto;
      if (reparte) cartas.forEach((c, i) => c.poner(por(baja(quieto ? (i + .5) / CARTAS : (reloj * .085 + i / CARTAS) % 1), giraY(.5 * Math.sin(i * 2.3))), anda));
      if (anda) giro += dt * .1; if (giro !== puesta) { puesta = giro; cosas.poner(giraZ(giro), anda); }
      casillas.forEach((c, i) => { c.sube.paso(dt, quieto); if (c.pide) c.capsula.poner(c.va(quieto ? .5 : .06 + .92 * ((reloj * .14 + i * .37) % 1)), !quieto); });
      const f = quieto ? 0 : fuerza.paso(dt, false); campana.poner(por(yugo, giraY(.34 * f * Math.sin(reloj * 3.1))), f > 0);
    },
  };
}
