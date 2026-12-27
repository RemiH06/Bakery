// Bakers por dentro: el horno. Cada boca es un modelo, y la del que está cargado tiene la puerta abierta y lumbre; las charolas del
// riel son lo que falta de la cola; el pizarrón dice la marcha, y las doce hogazas son la memoria de la tarjeta: doradas las ocupadas.
import { centro, donde, lado, num, pared, seccion, servicios, varios, viva } from "./comun.js";

const MODELOS = {
  bonsai: ["Bonsai", "El principal: atiende con la marcha alta", ["bonsai"]],
  qwen: ["Qwen", "El de la marcha media, con casi todo en la memoria RAM", ["qwen", "qwen-gpu"]],
  gemma: ["Gemma", "Chat en español y hojas de compañía", ["gemma"]],
  vision: ["Visión", "Describe los fotogramas de los reels", ["vision"]],
  whisper: ["Whisper", "Pasa la voz a texto", ["whisper"]],
  embeddings: ["Embeddings", "Compara textos por sentido para Doll; corre en el procesador, sin tocar la tarjeta", ["embeddings"]],
  abliterado: ["Abliterado", "Qwen sin rechazos, para código y chats largos", ["abliterado", "abliterado-32k"]],
  visiona: ["Visión abliterado", "Describe lo que Visión se niega a ver", ["vision-abliterado"]],
};
const CONOCIDOS = new Set(Object.values(MODELOS).flatMap(m => m[2]));
const MARCHAS = { alta: "Atiende Bonsai, en la tarjeta de video.", media: "Atiende Qwen, casi todo en la memoria RAM, para dejar libre la tarjeta.", ninguna: "Los modelos descansan: Pixilate tiene otro uso." };

export const PIDE = ["estado"], LISTA = "Hornos";
export function leer(mundo) {
  const pix = lado(mundo, "meseta"), e = mundo.estado, cargados = Array.isArray(e?.cargados) ? e.cargados : null, calla = !cargados && e !== undefined;
  const marcha = Object.hasOwn(MARCHAS, e?.marcha ?? "") ? e.marcha : "", c = e?.resumen?.conteo, enFila = c ? (c.pendiente ?? 0) + (c.bajado ?? 0) + (c.clasificar ?? 0) : null;
  const deBakers = (...ps) => servicios(mundo, s => s.proyecto === "bakery" && ps.includes(s.proceso || s.nombre)), gpu = viva(pix) ? pix.recursos.gpu : null;
  const cola = deBakers("cola", "analizar"), otros = (cargados ?? []).filter(m => !CONOCIDOS.has(m)), listos = Object.keys(MODELOS).filter(k => MODELOS[k][2].some(m => cargados?.includes(m)));
  const secciones = [
    seccion("marcha", "La marcha", "Qué modelo atiende según lo ocupada que esté Pixilate", { dice: marcha ? `Marcha ${marcha}` : calla ? "Sin respuesta" : "Preguntando…", procesos: deBakers("bakers", "bakers-vigilante"),
      texto: [MARCHAS[marcha], calla && "Los modelos no contestan ahora mismo.", otros.length && `También está cargado ${otros.join(", ")}.`] }),
    seccion("cola", "La fila", "Reels y enlaces que faltan de bajar y analizar", { dice: enFila === null ? undefined : enFila ? `${num(enFila)} en la fila` : "Fila vacía", procesos: cola,
      medidas: c ? [["Por bajar", num(c.pendiente ?? 0)], ["Por analizar", num((c.bajado ?? 0) + (c.clasificar ?? 0))], ["Con su nota", num((c.analizado ?? 0) + (c.usado ?? 0))], ["No se pudieron bajar", num(c.fallido ?? 0)]] : [] }),
    seccion("memoria", "La memoria de video", "Lo que ocupan los modelos y los juegos en la tarjeta", gpu?.vram_total_gb
      ? { animo: "corre", dice: `${gpu.vram_usada_gb} de ${gpu.vram_total_gb} GB`, medidas: [["Memoria de video", gpu.vram_usada_gb, gpu.vram_total_gb]] } : { animo: "nadie", dice: "Sin dato" }),
    ...Object.entries(MODELOS).map(([id, [nombre, que]]) => { const si = listos.includes(id);
      return seccion(id, nombre, que, { animo: calla ? "nadie" : si ? "corre" : "descansa", dice: calla ? "Sin respuesta" : !cargados ? "Preguntando…" : si ? "Cargado" : "Apagado",
        texto: [si ? "Está cargado: contesta de inmediato." : cargados && "Se carga cuando alguien lo pide y se apaga solo tras 10 minutos sin uso."] }); }),
  ];
  return { secciones, marcha, enFila, cargados: listos, trabaja: cola.some(s => s.animo === "corre"), vram: gpu?.vram_total_gb ? [gpu.vram_usada_gb, gpu.vram_total_gb] : null, oscuro: calla || !!pix?.muda,
    frase: marcha ? `Marcha ${marcha}. ${listos.length ? varios(listos.length, "modelo cargado", "modelos cargados") : "Ningún modelo cargado"}.` : calla ? "Los modelos no contestan." : "Preguntando a los modelos…" };
}

// ---------------------------------------------------------------- la escena

const BOCAS = ["visiona", "bonsai", "qwen", "gemma", "vision", "whisper", "embeddings", "abliterado"];  // en el orden de la vuelta
const COLGADAS = 14, ABRE = -112 * Math.PI / 180;

export function vistas(A) {
  const m = donde(A.marcos.memoria[0]), p = donde(A.marcos.pizarron[0]);
  return { marcha: pared(p.a, p.r, p.z, 5, 3.3, { el: 3, lejos: 6 }), memoria: pared(m.a, 12.4, 2, 5, 4.2, { el: 5, lejos: 6.4 }), cola: centro(-20, 5, 4.4, 9, 4.4, { giro: 24, el: 5 }),
    ...Object.fromEntries(BOCAS.map((k, i) => [k, centro(45 * i, 4.4, 2, 4.2, 4, { giro: 14, el: 9 })])) };
}

export function crearVida(t, A) {
  const { mira, por, en, escala, giraY, giraZ, valor, marcos } = t, [RR, ZR] = A.riel, bocas = marcos("boca"), puertas = marcos("puerta horno"), agujas = marcos("aguja horno");
  const hornos = BOCAS.map((k, i) => {
    const puerta = t.pieza("puerta horno", { sec: k, sombra: true });
    return { k, fuego: t.pieza("boca prendida", { sec: k, m: bocas[i] }).ver(false), aguja: t.aguja(agujas[i], .24, k), abre: valor((v, anda) => puerta.poner(por(puertas[i], giraZ(ABRE * v)), anda)), si: false };
  });
  const charolas = Array.from({ length: COLGADAS }, (_, i) => t.pieza(`charola ${i % 3}`, { sec: "cola", sombra: true }).ver(false));
  const panes = marcos("hogaza").map(m => ({ dorada: t.pieza("hogaza dorada", { sec: "memoria", m }).ver(false), cruda: t.pieza("hogaza cruda", { sec: "memoria", m }) }));
  const gis = marcos("pizarron")[0], marcha = t.letrero(por(gis, en(0, -.03, -.46)), { alto: .95, ancho: 3.4, color: t.ORO, sec: "marcha" }), fila = t.letrero(por(gis, en(0, -.03, -1.08)), { alto: .38, ancho: 3.8, color: t.GIS, sec: "marcha" });
  const cuanta = t.letrero(marcos("memoria")[0], { alto: .30, ancho: 2.4, sec: "memoria" });
  let cuelgan = 0, trabaja = false, vuelta = -48, puestas = NaN;

  return {
    datos(d) {
      for (const h of hornos) { h.si = d.cargados.includes(h.k); h.fuego.ver(h.si); h.abre.a(h.si ? 1 : 0); h.aguja.a(h.si ? .74 : .06); }
      cuelgan = Math.min(COLGADAS, d.enFila ?? 0); trabaja = d.trabaja && cuelgan > 0; charolas.forEach((c, i) => c.ver(i < cuelgan)); puestas = NaN;
      marcha.decir(d.marcha || "- - -"); fila.decir(d.enFila === null ? "SIN DATO" : d.enFila ? `${d.enFila} EN LA FILA` : "FILA VACÍA");
      const llenos = d.vram ? Math.round(panes.length * d.vram[0] / d.vram[1]) : 0; panes.forEach((p, i) => { p.dorada.ver(i < llenos); p.cruda.ver(i >= llenos); });
      cuanta.decir(d.vram ? `${d.vram[0]} / ${d.vram[1]} GB` : "SIN DATO");
      t.apagar(s => d.oscuro && (BOCAS.includes(s) || s === "memoria" || s === "marcha"));
    },
    mover(reloj, dt, quieto) {
      for (const [i, h] of hornos.entries()) {
        h.abre.paso(dt, quieto); h.aguja.paso(dt, reloj, quieto);
        if (h.si && !quieto) h.fuego.poner(por(bocas[i], escala(1, 1, 1 + .035 * Math.sin(reloj * 7 + i) * Math.sin(reloj * 4.3))), true);
      }
      // Mientras la cola trabaja, las charolas dan la vuelta al horno meciéndose
      const anda = trabaja && !quieto; if (anda) vuelta += dt * 1.6;
      if (anda || vuelta !== puestas) { puestas = vuelta; for (let i = 0; i < cuelgan; i++) charolas[i].poner(por(mira(vuelta + i * 360 / COLGADAS, RR, ZR), giraY(anda ? .035 * Math.sin(reloj * 1.7 + i * 1.3) : 0)), anda); }
    },
  };
}
