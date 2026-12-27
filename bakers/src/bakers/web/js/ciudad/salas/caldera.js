// La Caldera por dentro: la grande es Pixilate y la chica roja, la Pi. La lumbre y los manómetros son la tarjeta de video; los pistones,
// los núcleos del procesador, que van más rápido mientras más trabaja; los tinacos, la memoria; cada foco del tablero, un proceso.
import { repartir } from "../estados.js";
import { centro, donde, lado, pared, pct, seccion, varios, viva } from "./comun.js";

export const PIDE = [], LISTA = "Máquinas";
export function leer(mundo) {
  const pix = lado(mundo, "meseta"), pi = lado(mundo, "penon"), r = viva(pix) ? pix.recursos : null, q = viva(pi) ? pi.recursos : null, g = r?.gpu;
  const trabajos = repartir(mundo.maquinas).caldera.procesos, nada = { animo: "nadie", dice: "Sin dato" }, usada = (x) => x.ram_total_gb - x.ram_libre_gb, grados = (x) => x == null ? "" : `${Math.round(x)} °C`;
  const secciones = [
    seccion("gpu", "La tarjeta de video", "La lumbre crece con su trabajo", g ? { animo: g.uso > 5 ? "corre" : "quieto", dice: `${pct(g.uso)}, ${grados(g.temperatura)}`, texto: [g.nombre],
      medidas: [["Trabajo", pct(g.uso)], ["Temperatura", grados(g.temperatura)], ["Memoria de video", g.vram_usada_gb, g.vram_total_gb]] } : nada),
    seccion("cpu", "El procesador", "Un pistón por núcleo", r ? { animo: "corre", dice: pct(r.cpu), medidas: [["Trabajo", pct(r.cpu)], ["Núcleos", String(r.nucleos ?? "?")]] } : nada),
    seccion("ram", "La memoria", "El tinaco azul", r ? { animo: "corre", dice: `${Math.round(usada(r))} de ${Math.round(r.ram_total_gb)} GB`, medidas: [["Memoria de Pixilate", usada(r), r.ram_total_gb]] } : nada),
    seccion("pi", "La Pi", "La caldera roja, con sus cuatro pistones y su tinaco", q ? { animo: "corre", dice: [pct(q.cpu), grados(q.temperatura)].filter(Boolean).join(", "), medidas: [["Trabajo", pct(q.cpu)], ["Temperatura", grados(q.temperatura) || "sin dato"], ["Memoria de la Pi", usada(q), q.ram_total_gb]] } : nada),
    seccion("trabajos", "Los trabajos", "Contenedores y procesos pesados: un foco cada uno", { procesos: trabajos, dice: varios(trabajos.length, "proceso", "procesos") }),
  ];
  return { secciones, trabajos: [...trabajos].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")).map(s => s.animo),
    pix: r && { cpu: r.cpu / 100, uso: (g?.uso ?? 0) / 100, grados: (g?.temperatura ?? 0) / 100, video: g?.vram_total_gb ? g.vram_usada_gb / g.vram_total_gb : 0, ram: usada(r) / r.ram_total_gb, total: r.ram_total_gb },
    pi: q && { cpu: q.cpu / 100, grados: (q.temperatura ?? 0) / 100, ram: usada(q) / q.ram_total_gb, total: q.ram_total_gb },
    frase: r ? `Pixilate al ${pct(r.cpu)}${g ? ` y su tarjeta al ${pct(g.uso)}` : ""}.` : pix?.muda ? "Pixilate no contesta." : "Preguntando a las máquinas…" };
}

// ---------------------------------------------------------------- la escena

export function vistas(A) {
  const { fuego, "total ram": ram, "fuego pi": pi, "foco tablero": focos } = A.marcos, r = donde(ram[0]), p = donde(pi[0]), f = donde(focos[4]);
  return { gpu: { r: 0, z: 1.3, az: donde(fuego[2]).a + 14, el: 25, d: 12, angosta: 12 }, cpu: { r: 0, z: -1.6, az: 200, el: 38, d: 10.4, angosta: 10.4 }, ram: pared(r.a, 8.6, r.z, 6, 7, { giro: -24, el: 12, lejos: 9 }),
    pi: pared(p.a + 4, 8.2, -.7, 7, 6.6, { giro: 24, el: 14, lejos: 9.6 }), trabajos: pared(f.a, 11.2, f.z + .2, 6.4, 4.4, { giro: 10, el: 19, lejos: 8 }) };
}

export function crearVida(t, A) {
  const { por, en, escala, giraY, valor, marcos, FOCO, GRIS } = t;
  const [cpu, video, gpu, grados] = marcos("manometro").map((m, i) => t.aguja(m, 1.12, i ? "gpu" : "cpu")), cpuPi = t.aguja(marcos("manometro pi")[0], .48, "pi");
  const nivel = (n, sec) => { const [h, r] = A.niveles[n]; return marcos(`nivel ${n}`).map(m => { const p = t.pieza("nivel", { sec }); return valor((v, anda) => p.poner(por(m, escala(r, r, Math.max(.02, v) * h)), anda), 1.6); }); };
  const niveles = { video: nivel("video", "gpu"), ram: nivel("ram", "ram"), ramPi: nivel("ram pi", "pi"), gradosPi: nivel("grados pi", "pi") };
  const total = t.letrero(marcos("total ram")[0], { alto: .36, ancho: 1.3, color: t.GIS, sec: "ram" }), totalPi = t.letrero(marcos("total ram pi")[0], { alto: .24, ancho: .7, color: t.GIS, sec: "pi" });
  const fuegos = marcos("fuego").map(m => [m, t.pieza("fuego", { sec: "gpu" }).ver(false), 1]).concat(marcos("fuego pi").map(m => [m, t.pieza("fuego", { sec: "pi" }).ver(false), .56]));
  const pistones = marcos("piston").map(m => [m, t.pieza("piston", { sec: "cpu", sombra: true })]), pistonesPi = marcos("piston pi").map(m => [m, t.pieza("piston", { sec: "pi" })]);
  const grande = [marcos("volante")[0], t.pieza("volante", { sec: "cpu" })], chico = [marcos("volante chico")[0], t.pieza("volante chico", { sec: "cpu" })], focos = marcos("foco tablero").map(m => t.pieza("foco tablero", { sec: "trabajos", m }).luz(GRIS));
  let pix = null, pi = null, va = 0, vaPi = 0;
  // La carrera de un pistón: sube y baja a su tiempo, y mientras más trabaja el procesador, más rápido
  const mueve = (ps, fase, anda) => ps.forEach(([m, p], k) => p.poner(por(m, en(0, 0, .55 + .45 * Math.sin(fase + k * 2.4))), anda));
  mueve(pistones, 0, false); mueve(pistonesPi, 0, false); grande[1].poner(grande[0]); chico[1].poner(chico[0]);

  return {
    datos(d) {
      ({ pix, pi } = d); const P = pix ?? {}, Q = pi ?? {};
      cpu.a(P.cpu); video.a(P.video); gpu.a(P.uso); grados.a(P.grados); cpuPi.a(Q.cpu);
      for (const x of niveles.video) x.a(P.video); for (const x of niveles.ram) x.a(P.ram); for (const x of niveles.ramPi) x.a(Q.ram); for (const x of niveles.gradosPi) x.a(Q.grados);
      total.decir(P.total ? `${Math.round(P.total)} GB` : ""); totalPi.decir(Q.total ? `${Math.round(Q.total)} GB` : "");
      focos.forEach((f, i) => f.luz(d.trabajos[i] ? FOCO[d.trabajos[i]] : GRIS)); fuegos.forEach(([, p], i) => p.ver(i < 4 ? pix : pi));
      t.apagar(s => !pix && ["gpu", "cpu", "ram"].includes(s) || !pi && s === "pi");
    },
    mover(reloj, dt, quieto) {
      for (const a of [cpu, video, gpu, grados, cpuPi]) a.paso(dt, reloj, quieto);
      for (const n of Object.values(niveles)) for (const x of n) x.paso(dt, quieto);
      fuegos.forEach(([m, p, e], i) => { const uso = i < 4 ? pix?.uso ?? 0 : pi?.cpu ?? 0, k = (.42 + .58 * uso) * e, late = quieto ? 0 : .06 * Math.sin(reloj * (6 + 6 * uso) + i * 1.9) * Math.sin(reloj * 3.7 + i); p.poner(por(m, escala(k * (1 - late * .4), e, k * (1 + late))), !quieto); });
      if (quieto) return;
      if (pix) { va += dt * (.5 + 8 * pix.cpu); mueve(pistones, va, true); grande[1].poner(por(grande[0], giraY(va * .35)), true); chico[1].poner(por(chico[0], giraY(-va * .35 * 2.5)), true); }
      if (pi) { vaPi += dt * (.5 + 8 * pi.cpu); mueve(pistonesPi, vaPi, true); }
    },
  };
}
