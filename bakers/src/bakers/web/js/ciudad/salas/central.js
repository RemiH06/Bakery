// La Central por dentro: un conmutador para los proyectos que todavía no tienen edificio, con un tablero para cada uno. Está enchufado a la
// torre si corre o se sirve algo suyo, y por el cable va una luz mientras todo le salga bien. Las carátulas de la torre dicen cuántos están bien.
import { edificioDe } from "../estados.js";
import { animoDe, donde, enlaces, MOTIVO, nombreEnlace, pared, responde, seccion, servicios, varios } from "./comun.js";

const LUGARES = 9, BIEN = ["quieto", "corre"];
const sinCasa = (p) => edificioDe({ proyecto: p, nombre: "" }) === "central";

export const PIDE = ["enlaces"], ALIAS = { estado: "torre", cables: "torre" }, LISTA = "Tableros";
export function leer(mundo) {
  const grupos = new Map(), de = (p) => { if (!grupos.has(p)) grupos.set(p, { nombre: p, procesos: [], ligas: [] }); return grupos.get(p); };
  for (const s of servicios(mundo, s => edificioDe(s) === "central")) de(s.proyecto || s.nombre).procesos.push(s);
  // Lo público sin proyecto anotado se conoce por su nombre; lo de la red privada sin anotar ya lo avisa la Garita
  for (const x of enlaces(mundo, x => x.proyecto ? sinCasa(x.proyecto) : x.alcance === "público")) de(x.proyecto || nombreEnlace(x)).ligas.push(x);
  const todos = [...grupos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")).map(g => { const cae = g.ligas.some(x => !responde(x)); return { ...g, cae, animo: cae ? "fallo" : g.procesos.length ? animoDe(g.procesos) : "corre" }; });
  const n = Math.min(todos.length, LUGARES), puestos = todos.slice(0, n).map((g, i) => ({ ...g, i: Math.floor(i * LUGARES / n) })), sobran = todos.slice(n), bien = todos.filter(g => BIEN.includes(g.animo)).length;
  const secciones = [
    seccion("torre", "La torre", "Lo que pasa por aquí", { eco: true, procesos: todos.flatMap(g => g.procesos), animo: todos.length ? bien === todos.length ? "corre" : undefined : "nadie", dice: todos.length ? `${bien} de ${todos.length} en orden` : "Sin dato", texto: [sobran.length && `Sin tablero: ${sobran.map(g => g.nombre).join(", ")}.`] }),
    ...puestos.map(g => seccion(`tablero${g.i}`, g.nombre, "", { procesos: g.procesos, animo: g.animo, aviso: g.cae ? "No responde" : undefined, dice: g.cae ? "No responde" : g.procesos.length ? undefined : "Responde",
      medidas: g.ligas.map(x => [`${nombreEnlace(x)}, ${x.alcance === "tailnet" ? "red privada" : "público"}`, MOTIVO[x.estado] ?? "Sin probar"]), ligas: g.ligas.map(x => [x.url, nombreEnlace(x)]) })),
  ];
  return { secciones, tableros: puestos.map(({ i, nombre, animo }) => ({ i, nombre, animo })), bien: todos.length ? bien / todos.length : 0,
    frase: !mundo.maquinas.some(m => m.servicios.length) ? "Preguntando a las máquinas…" : todos.length ? `${varios(todos.length, "proyecto", "proyectos")} sin edificio${bien === todos.length ? ", todos en orden" : ""}.` : "Todos los proyectos tienen ya su edificio." };
}

// ---------------------------------------------------------------- la escena

const PULSOS = 3;

export function vistas(A) {
  return { torre: { r: 0, z: 4.6, az: 0, el: 4, d: 8.6, angosta: 9.8 }, ...Object.fromEntries(A.marcos.tablero.map((m, i) => [`tablero${i}`, pared(donde(m).a, donde(m).r, 3.7, 5.8, 6.2, { giro: 12, el: 7, lejos: 7.4 })])) };
}

export function crearVida(t, A) {
  const { canal, marcos, FOCO, GRIS, TINTA } = t, nombres = marcos("nombre tablero"), relojes = marcos("reloj").map(m => t.reloj(m)), agujas = marcos("medidor").map(m => t.aguja(m, .72, "torre"));
  const tableros = nombres.map((m, i) => { const sec = `tablero${i}`;
    return { luces: t.fija(`tablero ${i}`), enchufes: t.fija(`enchufes ${i}`), cables: t.fija(`cables ${i}`), nombre: t.letrero(m, { alto: .36, ancho: 2.9, sec }), va: canal(A.cables[i]), pulsos: Array.from({ length: PULSOS }, () => t.pieza("pulso", { sec }).ver(false)), corre: false }; });

  return {
    datos(d) {
      tableros.forEach((x, i) => {
        const p = d.tableros.find(q => q.i === i); x.corre = BIEN.includes(p?.animo);
        x.luces.luz(p ? FOCO[p.animo] : GRIS); x.enchufes.ver(p && p.animo !== "fallo"); x.cables.ver(p); x.nombre.decir(p?.nombre ?? "LIBRE").color(p ? TINTA : GRIS); for (const q of x.pulsos) q.ver(x.corre);
      });
      for (const a of agujas) a.a(d.bien);
      t.apagar(s => d.tableros.some(p => p.animo === "nadie" && s === `tablero${p.i}`));
    },
    mover(reloj, dt, quieto) {
      for (const a of agujas) a.paso(dt, reloj, quieto); for (const r of relojes) r.paso();
      tableros.forEach((x, i) => { if (x.corre) x.pulsos.forEach((q, k) => q.poner(x.va(quieto ? (k + .5) / PULSOS : (reloj * .13 + k / PULSOS + i * .21) % 1), !quieto)); });
    },
  };
}
