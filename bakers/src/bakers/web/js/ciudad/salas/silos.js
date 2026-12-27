// Los Silos por dentro: el de vidrio es el disco de Pixilate, con una capa de maíz por carpeta; en los cuexcomates están la memoria RAM,
// la de video y lo de la Pi; y cada carreta es un respaldo, con costales si terminó bien y el día en que se hizo.
import { fecha } from "../../util.js";
import { gb } from "../cedula.js";
import { centro, donde, lado, pared, seccion, servicios, varios, viva } from "./comun.js";

const CAPAS = 5, DIAS = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
export function dia(iso, ahora) {
  if (!iso) return "NUNCA";
  const d = new Date(iso), h = new Date(ahora), pasan = Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return pasan <= 0 ? "HOY" : pasan === 1 ? "AYER" : pasan < 7 ? DIAS[d.getDay()] : `${pasan} D`;
}

export const PIDE = [], LISTA = "Graneros";
export function leer(mundo, ahora = Date.now()) {
  const pix = lado(mundo, "meseta"), pi = lado(mundo, "penon"), r = viva(pix) ? pix.recursos : null, q = viva(pi) ? pi.recursos : null, g = r?.gpu;
  const disco = (d) => d ? { usado: d.total_gb - d.libre_gb, total: d.total_gb } : null, ram = (x) => x && { usado: x.ram_total_gb - x.ram_libre_gb, total: x.ram_total_gb };
  const M = { disco: disco(r?.disco), memoria: ram(r), video: g?.vram_total_gb ? { usado: g.vram_usada_gb, total: g.vram_total_gb } : null, discopi: disco(q?.disco), memoriapi: ram(q) };
  // Las carpetas más grandes y, junto, lo que no se midió
  const carpetas = [...(r?.disco?.carpetas ?? [])].sort((a, b) => b.gb - a.gb), capas = carpetas.slice(0, CAPAS - 1).map(c => ({ nombre: c.nombre, gb: c.gb }));
  const resto = M.disco ? M.disco.usado - capas.reduce((s, c) => s + c.gb, 0) : 0; if (resto > 0) capas.push({ nombre: capas.length ? "Lo demás" : "Ocupado", gb: resto });
  const respaldos = servicios(mundo, s => s.proceso === "respaldo");
  const una = (id, nombre, que, mas = []) => { const m = M[id], lleno = !!m && m.usado / m.total > .95;
    return seccion(id, nombre, que, m ? { animo: lleno ? "atrasado" : "corre", aviso: lleno ? "Casi lleno" : undefined, dice: `${gb(m.usado)} de ${gb(m.total)} GB`, medidas: [["Ocupado", m.usado, m.total], ...mas], texto: [lleno && "Queda muy poco lugar."] } : { animo: "nadie", dice: "Sin dato" }); };
  const secciones = [
    una("disco", "El disco de Pixilate", "Una capa de maíz por carpeta", carpetas.length ? [...carpetas.map(c => [c.nombre, `${gb(c.gb)} GB`]), ["Medido", fecha(carpetas[0].medido)]] : []),
    seccion("respaldos", "Los respaldos", "Una carreta por proyecto, con el día en que se hizo", { procesos: respaldos, dice: varios(respaldos.length, "respaldo", "respaldos") }),
    una("memoria", "La memoria de Pixilate", "Lo que está abierto ahora mismo"), una("video", "La memoria de video", "Los modelos y los juegos"),
    una("discopi", "El disco de la Pi", "La máquina que no se apaga"), una("memoriapi", "La memoria de la Pi", "Lo que atiende día y noche"),
  ];
  return { secciones, medidas: M, capas, carretas: respaldos.map(s => ({ nombre: s.proyecto, animo: s.animo, dia: s.animo === "fallo" ? "FALLÓ" : dia(s.desde, ahora) })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    frase: M.disco ? `Quedan ${gb(M.disco.total - M.disco.usado)} GB en Pixilate${M.discopi ? ` y ${gb(M.discopi.total - M.discopi.usado)} en la Pi` : ""}.` : pix?.muda ? "Pixilate no contesta." : "Preguntando a las máquinas…" };
}

// ---------------------------------------------------------------- la escena

const CUEXCOMATES = ["memoria", "video", "discopi", "memoriapi"], MIRILLA = 2.5, LADOS = [215, 335, 95].map(a => a + 34);  // las etiquetas, junto a los números del silo

export function vistas(A) {
  const [, s0, s1] = A.silo;
  return { disco: centro(233, 2.4, (s0 + s1) / 2, 6.6, s1 - s0 + 1.4, { el: 2, lejos: 6.4 }), respaldos: pared(166, 8.4, 1, 8, 3.4, { giro: -8, el: 18, lejos: 5.6 }),
    ...Object.fromEntries(CUEXCOMATES.map((k, i) => { const { a } = donde(A.marcos.cuanto[i]); return [k, pared(a, 7.2, 2.1, 4, 5.4, { giro: k === "video" ? -30 : 30, el: 9, lejos: 6.6 })]; })) };
}

export function crearVida(t, A) {
  const { afuera, mira, por, en, escala, valor, marcos, FOCO, AMBAR } = t, [rs, s0, s1] = A.silo, H = s1 - s0;
  const vidrio = t.pieza("vidrio silo", { sec: "disco" }), pisos = Array.from({ length: CAPAS }, (_, k) => ({ maiz: t.pieza(`maiz ${k}`, { sec: "disco" }), marcas: LADOS.map(a => ({ a, tabla: t.pieza("etiqueta carpeta", { sec: "disco" }), texto: t.letrero(en(0, 0, 0), { alto: .19, ancho: 1.8, sec: "disco" }) })) }));
  let sucio = true; const altos = pisos.map(() => valor(() => { sucio = true; }, 1.4));
  const vacios = marcos("vacio").map((m, i) => { const p = t.pieza("vacio", { sec: CUEXCOMATES[i] }); return valor((v, anda) => p.poner(por(m, escala(1, 1, MIRILLA * Math.max(.001, 1 - v))), anda), 1.4); });
  const cuantos = marcos("cuanto").map((m, i) => t.letrero(m, { alto: .26, ancho: 1.45, color: t.VINO, sec: CUEXCOMATES[i] }));
  const carretas = A.carretas.map(([a, r, g], i) => { const m = mira(a, r, 0, g), de = { sec: "respaldos", m };
    return { todo: [t.pieza(`carreta ${i % 5}`, { ...de, sombra: true })], costales: t.pieza("costales", { ...de, sombra: true }), etiqueta: t.pieza("etiqueta dia", { sec: "respaldos", m: por(m, en(1.04, -.80, 1.02)) }),
      nombre: t.letrero(por(m, en(0, -.79, 1.01)), { alto: .22, ancho: 2, sec: "respaldos" }), dia: t.letrero(por(m, en(1.04, -.83, 1.02)), { alto: .17, ancho: .58, sec: "respaldos" }) }; });

  let mala = -1;

  return {
    // Los respaldos se abren viendo la carreta que falló
    vista: (s) => s === "respaldos" && A.carretas[mala] ? pared(A.carretas[mala][0], A.carretas[mala][1], 1, 4.4, 2.6, { giro: 14, el: 33, lejos: 4.6 }) : null,
    datos({ medidas: M, capas, carretas: C }) {
      altos.forEach((v, k) => v.a(M.disco && capas[k] ? H * capas[k].gb / M.disco.total : 0));
      pisos.forEach((p, k) => { for (const m of p.marcas) m.texto.decir(capas[k] ? `${capas[k].nombre}  ${gb(capas[k].gb)} GB` : ""); }); sucio = true;
      CUEXCOMATES.forEach((k, i) => { const m = M[k]; vacios[i].a(m ? m.usado / m.total : 0); cuantos[i].decir(m ? `${gb(m.usado)} / ${gb(m.total)} GB` : "SIN DATO"); });
      mala = C.findIndex(s => s.animo === "fallo" || s.animo === "atrasado");
      carretas.forEach((c, i) => { const s = C[i]; for (const x of [...c.todo, c.etiqueta, c.nombre, c.dia]) x.ver(s); c.costales.ver(s && (s.animo === "quieto" || s.animo === "corre")); if (!s) return; c.nombre.decir(s.nombre); c.dia.decir(s.dia); c.etiqueta.luz(s.animo === "quieto" ? AMBAR : FOCO[s.animo]); });
      t.apagar(s => s === "disco" ? !M.disco : CUEXCOMATES.includes(s) && !M[s]);
    },
    mover(reloj, dt, quieto) {
      const h = altos.map(v => v.paso(dt, quieto)); for (const v of vacios) v.paso(dt, quieto);
      if (!sucio) return;
      sucio = false; let z = s0;
      pisos.forEach((p, k) => {
        p.maiz.ver(h[k] > .01).poner(por(en(0, 0, z), escala(1, 1, Math.max(.01, h[k]))));
        for (const m of p.marcas) { const si = h[k] > .42; m.tabla.ver(si).poner(afuera(m.a, rs + .22, z + h[k] / 2)); m.texto.ver(si).mover(por(afuera(m.a, rs + .22, z + h[k] / 2), en(0, -.045, -.07))); }
        z += h[k];
      });
      vidrio.poner(por(en(0, 0, s1 + .15), escala(1, 1, Math.max(.01, s1 + .15 - z))));
    },
  };
}
