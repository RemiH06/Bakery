// Mapo por dentro: tres capas cuelgan sobre la mesa y cada una es una cosa que lo tiene en pie: la versión que corre, su dirección y su
// respaldo. La que falla se ladea y baja; la que espera visto bueno se mece. Por los caminos van carritos mientras el sitio responde.
import { animoDe, enlaces, MOTIVO, nombreEnlace, responde, seccion, servicios, versiones, corta, dia, varios } from "./comun.js";

const DESPLIEGUE = "despliegue", RESPALDO = "respaldo", CORTO = { fallo: "FALLÓ", atrasado: "TARDE", espera: "ESPERA", nadie: "SIN SEÑAL" };

export const PIDE = ["enlaces"], LISTA = "Capas";
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, s => s.proyecto === "mapo"), de = (p) => todos.filter(s => s.proceso === p), otros = todos.filter(s => s.proceso !== DESPLIEGUE && s.proceso !== RESPALDO);
  const [sale] = de(DESPLIEGUE), [guarda] = de(RESPALDO), ligas = enlaces(mundo, x => x.proyecto === "mapo"), mal = ligas.filter(x => !responde(x)), llego = mundo.maquinas.some(m => !m.muda && m.enlaces);
  const nada = { animo: "nadie", dice: "Sin dato" }, sitio = !ligas.length ? "nadie" : mal.length ? "fallo" : "corre";
  const secciones = [
    seccion("relieve", "La mesa", "Mapo completo", { eco: true, procesos: todos, animo: todos.length ? animoDe(todos) : "nadie", dice: todos.length ? varios(todos.length, "proceso", "procesos") : "Sin dato", texto: [otros.length && `Sin capa propia: ${otros.map(s => s.proceso || s.nombre).join(", ")}.`] }),
    seccion("capa2", "La versión", "La capa de los puntos: qué versión corre", sale ? { procesos: [sale], ...versiones(sale) } : nada),
    seccion("capa1", "El sitio", "La capa de los caminos: por dónde se entra", { animo: sitio, dice: !ligas.length ? llego ? "Sin dirección" : "Sin dato" : mal.length ? "No responde" : "Responde", aviso: "No responde",
      medidas: ligas.map(x => [`${nombreEnlace(x)}, ${x.alcance === "tailnet" ? "red privada" : "público"}`, MOTIVO[x.estado] ?? "Sin probar"]), ligas: ligas.map(x => [x.url, x.alcance === "tailnet" ? "por la red privada" : "el sitio público"]) }),
    seccion("capa0", "El respaldo", "La capa de los hexágonos: la copia de sus datos", guarda ? { procesos: [guarda] } : nada),
  ];
  return { secciones, animos: ["capa0", "capa1", "capa2"].map(id => secciones.find(s => s.id === id).animo), sale: sale?.estado === "desplegando",
    renglones: [`VERSIÓN ${corta(sale?.despliegue?.desplegado) || "-"}`, `SITIO ${sitio === "corre" ? "ABIERTO" : sitio === "fallo" ? "CAÍDO" : "-"}`, `RESPALDO ${guarda ? CORTO[guarda.animo] ?? dia(guarda.desde, ahora) : "-"}`],
    frase: !todos.length ? "Preguntando a las máquinas…" : [sale && `Corre la versión ${corta(sale.despliegue?.desplegado) || "sin nombre"}`, sitio === "corre" ? "el sitio responde" : sitio === "fallo" ? "el sitio no responde" : ""].filter(Boolean).join(" y ") + "." };
}

// ---------------------------------------------------------------- la escena

const POSTURA = { fallo: [.15, -.38], atrasado: [.07, -.12], espera: [.05, -.06] }, CARRITOS = 14;  // cuánto se ladea (radianes) y cuánto baja (metros)

export function vistas(A) {
  return { relieve: { r: 0, z: 2.3, az: -14, el: 38, d: 8.6, angosta: 9.6 }, ...Object.fromEntries(A.capas.map(([z], i) => [`capa${i}`, { r: 0, z: z - .2, az: [-20, 28, 70][i], el: [19, 19, 14][i], d: 9.2, angosta: 10 }])) };
}

export function crearVida(t, A) {
  const { por, en, giraY, tramo, punto, canal, valor, marcos, FOCO } = t, [AX, AY, ZP] = A.aro, ESQUINAS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const capas = A.capas.map(([z, k], i) => {
    const sec = `capa${i}`, p = t.pieza(`capa ${i}`, { sec }), ganchos = ESQUINAS.map(([a, b]) => ({ de: [AX * k * .74 * a, AY * k * .68 * b, 0], a: [AX * .6 * a, AY * .55 * b, ZP], hilo: t.pieza("hilo capa", { sec }), foco: t.pieza("foco capa", { sec }) }));
    const c = { animo: "nadie", m: en(0, 0, z), ladea: null, baja: null, foco: (color) => ganchos.forEach(g => g.foco.luz(color)), apagar: (si) => { p.apagar(si); }, meneo: 0, puesta: "",
      poner(anda) {
        const firma = `${ladeo} ${hunde} ${c.meneo}`; if (firma === c.puesta) return; c.puesta = firma;
        c.m = por(en(0, 0, z + hunde), giraY(ladeo + c.meneo)); p.poner(c.m, anda);
        for (const g of ganchos) { const q = punto(c.m, ...g.de); g.hilo.poner(tramo(q, g.a), anda); g.foco.poner(en(q[0], q[1], q[2] + .12), anda); }
      } };
    let ladeo = 0, hunde = 0; c.ladea = valor(v => { ladeo = v; }, 1.8); c.baja = valor(v => { hunde = v; }, 1.8);
    return c;
  });
  const caminos = A.caminos.map(canal), carros = Array.from({ length: CARRITOS }, (_, i) => ({ p: t.pieza("carrito", { sec: "capa1" }).ver(false), va: caminos[i * 5 % caminos.length], lado: i % 2 }));
  const textos = marcos("renglon capa").map(m => t.letrero(m, { alto: .21, ancho: 1.5, alinea: 0, sec: "relieve" })), focos = marcos("foco renglon").map(m => t.pieza("foco capa", { sec: "relieve", m }));
  let sale = false, abierto = false;

  return {
    datos(d) {
      sale = d.sale; abierto = d.animos[1] === "corre"; textos.forEach((x, j) => x.decir(d.renglones[j])); focos.forEach((f, j) => f.luz(FOCO[d.animos[2 - j]]));
      capas.forEach((c, i) => { const a = c.animo = d.animos[i], [ladea, baja] = POSTURA[a] ?? [0, 0]; c.ladea.a(ladea * (i % 2 ? -1 : 1)); c.baja.a(baja); c.foco(FOCO[a]); c.apagar(a === "nadie"); });
      for (const c of carros) c.p.ver(abierto);
    },
    mover(reloj, dt, quieto) {
      capas.forEach((c, i) => {
        const mece = !quieto && (c.animo === "espera" || i === 2 && sale); c.meneo = mece ? .035 * Math.sin(reloj * (sale ? 2.6 : 1.2)) : 0;
        c.ladea.paso(dt, quieto); c.baja.paso(dt, quieto); c.poner(!quieto && c.puesta !== "");
      });
      if (abierto) carros.forEach((c, i) => { const u = quieto ? .5 : (reloj * .09 + i * .29) % 2, w = u > 1 ? 2 - u : u; c.p.poner(por(capas[1].m, c.va(Math.min(1, Math.max(0, w)))), !quieto); });
    },
  };
}
