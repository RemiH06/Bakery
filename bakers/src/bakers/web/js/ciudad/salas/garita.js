// La Garita por dentro: una carta por proyecto que se sirve. Abajo y de negro, lo que solo se abre en la red privada; en los balcones y de
// rojo, lo público. La que no responde está volteada. La ruleta es el DNS: las cartas que pasan y las que se van al bote. Arriba cuelga
// una ficha por máquina de la red privada.
import { animoDe, donde, num, pared, pct, seccion, servicios, varios } from "./comun.js";

const LUGARES = 12, MOTIVO = { responde: "Responde", "no responde": "No responde", falla: "Contesta con error" };

// Un grupo por proyecto, repartidos en toda la vuelta y no amontonados de un lado
function cartas(enlaces, alcance) {
  const grupos = new Map();
  for (const x of enlaces) if (x.alcance === alcance) { const k = x.proyecto || ""; grupos.set(k, [...(grupos.get(k) ?? []), x]); }
  const todas = [...grupos].sort(([a], [b]) => (a === "") - (b === "") || a.localeCompare(b, "es")).map(([p, xs]) => ({ nombre: p || "otros", enlaces: xs, bien: xs.every(x => !x.estado || x.estado === "responde") }));
  const n = Math.min(todas.length, LUGARES);
  return { puestas: todas.slice(0, n).map((c, i) => ({ ...c, i: Math.floor(i * LUGARES / n) })), sobran: todas.slice(n).map(c => c.nombre) };
}

const quien = (x) => { const u = new URL(x.url); return x.servicio || u.hostname.split(".")[0] + (u.port && `:${u.port}`); };

export const PIDE = ["red", "enlaces"], LISTA = "Puertas";
export function leer(mundo) {
  const vivas = mundo.maquinas.filter(m => !m.muda), enlaces = vivas.flatMap(m => m.enlaces?.enlaces ?? []), llego = vivas.some(m => m.enlaces);
  const negras = cartas(enlaces, "tailnet"), rojas = cartas(enlaces, "público"), dns = vivas.map(m => m.red?.dns).find(Boolean) ?? null, tapa = dns?.consultas ? dns.bloqueadas / dns.consultas : 0;
  const maquinas = [...new Map(vivas.flatMap(m => m.red?.maquinas ?? []).map(m => [m.nombre, m])).values()], prendidas = maquinas.filter(m => m.en_linea).length;
  const de = (...ps) => servicios(mundo, s => ps.includes(s.proceso || s.nombre)), adguard = de("adguardhome"), red = de("tailscaled", "ssh");
  const una = (tipo, que) => ({ nombre, enlaces: xs, bien, i }) => seccion(`${tipo}${i}`, nombre, que, { animo: bien ? "corre" : "fallo", dice: bien ? tipo === "puerta" ? "Privado" : "Público" : "No responde",
    medidas: xs.map(x => [quien(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: xs.map(x => [x.url, quien(x)]), texto: [nombre === "otros" && "Falta anotar de qué proyecto son."] });
  const sobran = [...negras.sobran, ...rojas.sobran], caidas = [...negras.puestas, ...rojas.puestas].some(c => !c.bien);
  const secciones = [
    seccion("adguard", "La ruleta", "Las consultas de DNS de la casa: lo que pasa y lo que se bloquea", { procesos: adguard, animo: adguard.length ? animoDe(adguard) : "nadie", dice: dns ? `${pct(100 * tapa)} bloqueado` : "Sin dato",
      medidas: dns ? [["Consultas", num(dns.consultas)], ["Bloqueadas", num(dns.bloqueadas)], ["Días que cuenta", num(dns.dias)]] : [], texto: [!dns && "Todavía no se sabe cuántas pasan."] }),
    seccion("tailscale", "La red privada", "Una ficha por máquina; la apagada no está conectada", { procesos: red, dice: maquinas.length ? `${prendidas} de ${maquinas.length} conectadas` : "Sin dato", medidas: maquinas.map(m => [m.nombre, m.en_linea ? "Conectada" : "Sin conexión"]) }),
    ...negras.puestas.map(una("puerta", "Solo se abre desde la red privada")), ...rojas.puestas.map(una("balcon", "Se abre desde cualquier parte")),
  ];
  return { secciones, negras: negras.puestas, rojas: rojas.puestas, dns: dns && { pasan: dns.consultas - dns.bloqueadas, bloqueadas: dns.bloqueadas, tapa }, maquinas,
    frase: !llego ? "Probando qué responde…" : `${varios(negras.puestas.length, "proyecto en la red privada", "proyectos en la red privada")} y ${varios(rojas.puestas.length, "público", "públicos")}${caidas ? "" : "; todos responden"}.${sobran.length ? ` Sin carta: ${sobran.join(", ")}.` : ""}` };
}

// ---------------------------------------------------------------- la escena

const PALOS = ["pt", "cd"], CADA = .75, RAPIDO = { pasa: .16, bloquea: .24 };  // segundos entre una carta y otra; cuánto avanzan en cada uno
const cuenta = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)} MIL` : num(n).replace(",", " ");

export function vistas(A) {
  const V = { adguard: { r: 0, z: 1.7, az: 148, el: 21, d: 8.4, angosta: 9.4 }, tailscale: { r: 0, z: A.zr - .5, az: 100, el: -8, d: 9, angosta: 9.4 } };
  A.marcos.puerta.forEach((m, i) => { V[`puerta${i}`] = pared(donde(m).a, 10.9, 2.7, 5, 5.8, { giro: 22, el: 4, lejos: 9 }); }); A.marcos.balcon.forEach((m, i) => { V[`balcon${i}`] = pared(donde(m).a, 9.6, 7.5, 4.8, 5.2, { giro: 22, el: -5, lejos: 9 }); });
  return V;
}

export function crearVida(t, A) {
  const { mira, afuera, por, en, giraZ, tramo, canal, marcos } = t;
  const filas = [["puerta", .62], ["balcon", .35]].map(([tipo, z], f) => marcos(tipo).map((m, i) => ({ luz: t.pieza(`luz ${PALOS[f][i % 2]}`, { sec: tipo + i, m }).ver(false), reves: t.pieza(`reves ${tipo}`, { sec: tipo + i, m }).ver(false), nombre: t.letrero(por(m, en(0, -.08, z)), { alto: .38, ancho: f ? 1.55 : 1.9, sec: tipo + i }) })));
  const ruleta = t.pieza("ruleta", { sec: "adguard" }), bolita = t.pieza("bolita", { sec: "adguard" }), pasan = marcos("cuenta pasan"), bloquean = marcos("cuenta bloqueadas"), cuentas = [pasan, bloquean].map(ms => ms.map(m => t.letrero(m, { alto: .38, ancho: 2.6, color: t.GIS, sec: "adguard" })));
  const lleva = { pasa: canal(A.pasa), bloquea: canal(A.bloquea) }, cartas_ = [..."cdtpcdtpc"].map(p => ({ en: "pasa", p: t.pieza(`cartita ${p}`, { sec: "adguard" }).ver(false), u: 2 })).concat(Array.from({ length: 5 }, () => ({ en: "bloquea", p: t.pieza("cartita reves", { sec: "adguard" }).ver(false), u: 2 })));
  const nodos = A.nodos.map(([a, r, z, c]) => { const m = mira(a, r, z), de = { sec: "tailscale", m };
    return { on: t.pieza(`nodo ${c}`, de).ver(false), off: t.pieza("nodo apagado", de).ver(false), hilo: t.pieza("hilo red", { sec: "tailscale", m: tramo([0, 0, A.zr], [r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180), z]) }).ver(false), placa: t.pieza("placa nodo", { sec: "tailscale", m: por(m, en(0, 0, -1.32)) }).ver(false), x: r * Math.sin(a * Math.PI / 180), y: -r * Math.cos(a * Math.PI / 180), r,
      caras: [mira, afuera].map(f => t.letrero(por(f(a, r, z), en(0, -.05, -1.44)), { alto: .30, ancho: 2.05, color: t.GIS, sec: "tailscale" })) }; });
  let dns = null, sigue = 0, junta = 0, giro = 0;

  return {
    datos(d) {
      [d.negras, d.rojas].forEach((cs, f) => filas[f].forEach((l, i) => { const c = cs.find(x => x.i === i); l.luz.ver(c?.bien); l.reves.ver(c && !c.bien); l.nombre.decir(c?.nombre ?? "").color(c && !c.bien ? t.ROJO : t.TINTA).mover(por(marcos(f ? "balcon" : "puerta")[i], en(0, c && !c.bien ? -.27 : -.08, f ? .35 : .62))); }));
      dns = d.dns; cuentas.forEach((ls, k) => ls.forEach(l => l.decir(dns ? cuenta(k ? dns.bloqueadas : dns.pasan) : "SIN DATO")));
      nodos.forEach((n, i) => { const m = d.maquinas[i]; n.on.ver(m?.en_linea); n.off.ver(m && !m.en_linea); n.hilo.ver(m); n.placa.ver(m); for (const x of n.caras) x.decir(m?.nombre ?? "").color(m?.en_linea ? t.GIS : t.GRIS); });
    },
    mover(reloj, dt, quieto) {
      const anda = dns && !quieto; if (anda) giro += dt;
      ruleta.poner(giraZ(giro * .5)); const q = 64 + giro * -58; bolita.poner(por(afuera(q, 1.62, 2.0)), !!anda);
      // De cada tantas consultas, las que de verdad se bloquean van al bote: `junta` lleva la cuenta
      if (anda && reloj > sigue) { sigue = reloj + CADA; junta += dns.tapa; const va = junta >= 1 ? (junta--, "bloquea") : "pasa", c = cartas_.find(x => x.en === va && x.u >= 1); if (c) c.u = 0; }
      if (quieto && dns) cartas_.forEach((c, i) => { c.u = c.en === "pasa" ? (i % 9 + .4) / 9 : .5 * (i - 9); });  // sin movimiento, puestas en la canal
      for (const c of cartas_) { if (c.u >= 1) { c.p.ver(false); continue; } c.p.ver(true).poner(por(lleva[c.en](Math.min(1, c.u)), en(0, 0, -.3)), !!anda); if (anda) c.u += dt * RAPIDO[c.en]; }
    },
  };
}
