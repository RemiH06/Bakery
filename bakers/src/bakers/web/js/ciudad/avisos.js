// Los avisos de Bakerland que se oyen: qué suena con cada cambio, cuándo se repite y cómo se dice por escrito. Aquí no hay audio, eso es de
// `sonido.js`: son las reglas que deciden si lo que se oye es verdad, y se prueban solas (tests/test_sonido.py).
import { clave, edificioDe } from "./estados.js";

export const OTRA_VEZ = 10 * 60_000;  // lo que sigue sin atenderse suena una vez más, y ya
const FIRME = 30_000;                 // lo que tiene que durar un arreglo para decir que ya quedó: lo que se cae y se levanta no repica cada vez
const AVISO = { fallo: "rebato", espera: "camotero" };
const REPOSO = ["detenido", "deshabilitado", "sin latido"];
const ORDEN = ["rebato", "camotero", "campanada", "tren"];  // si llegan juntos

export const NOMBRE = { rebato: "Campana a rebato", camotero: "Chiflido del camotero", campanada: "Una campanada", tren: "Pasa el tren" };
const DICE = {  // uno, varios; y lo mismo al repetirse
  rebato: ["falló", "fallaron", "sigue fallando", "siguen fallando"],
  camotero: ["espera tu visto bueno", "esperan tu visto bueno", "todavía espera tu visto bueno", "todavía esperan tu visto bueno"],
  campanada: ["ya quedó", "ya quedaron"], tren: ["se está desplegando", "se están desplegando"],
};

// Lo que corre a sus horas solo está bien cuando termina bien: que vaya corriendo otra vez no dice nada todavía
const sano = (s) => s.estado === "bien" || (s.estado === "activo" && !/^cada /.test(s.detalle || ""));

// `antes`: lo que regresó la vez pasada, {} para empezar (lo que ya estaba mal suena de una vez). `ciudad`: la de `repartir`.
// Regresa la memoria nueva y lo que toca sonar: [{ que, procesos, edificio, otra }]. Varios del mismo aviso son un solo sonido
export function oir(antes, maquinas, ciudad, ahora) {
  const contestan = new Set(maquinas.filter(m => m.visto && !m.muda).map(m => m.nombre)), tocan = {};
  const toca = (que, s, otra = false) => { const t = tocan[que] ??= { que, procesos: [], otra: true }; t.procesos.push(s); t.otra &&= otra; };
  // De la máquina que se calló no se sabe nada nuevo: se guarda lo último
  const memoria = Object.fromEntries(Object.entries(antes).filter(([, m]) => !contestan.has(m.maquina)));
  for (const e of Object.values(ciudad)) for (const p of e.procesos) {
    if (edificioDe(p) !== e.id || !contestan.has(p.maquina)) continue;  // la estación y la torre repiten los de otros
    const s = { ...p, edificio: e.id }, k = `${s.maquina} ${clave(s)}`, m = antes[k] ?? {}, que = AVISO[s.animo], va = s.estado === "desplegando";
    let n = {};
    if (va && !m.va) toca("tren", s);
    if (que) {
      n = m.que === que ? { que, desde: m.desde, otra: m.otra } : { que, desde: ahora };
      if (m.que !== que) toca(que, s);
      else if (!n.otra && ahora - n.desde >= OTRA_VEZ) { toca(que, s, true); n.otra = true; }
    } else if (m.que === "rebato" && !REPOSO.includes(s.estado)) {  // detenerlo a mano no es que ya haya quedado
      const sana = sano(s) ? m.sana ?? ahora : undefined;
      if (sana !== undefined && ahora - sana >= FIRME) toca("campanada", s);
      else n = { que: m.que, desde: m.desde, otra: m.otra, sana };
    }
    if (n.que || va) memoria[k] = { ...n, va, maquina: s.maquina };
  }
  return { memoria, suenan: ORDEN.filter(q => tocan[q]).map(q => ({ ...tocan[q], edificio: tocan[q].procesos[0].edificio })) };
}

// Un despliegue se dice con el nombre del proyecto: lo que espera o va pasando es él
const quien = (que, s) => s.proceso === "despliegue" && (que === "camotero" || que === "tren") ? s.proyecto : (s.proceso || s.nombre) + (s.proyecto && s.proyecto !== "bakery" ? ` de ${s.proyecto}` : "");
export function frase({ que, procesos, otra }) {
  const n = procesos.length, quienes = procesos.slice(0, 2).map(s => quien(que, s));
  return `${n > 2 ? `${quienes.join(", ")} y ${n - 2} más` : quienes.join(" y ")} ${DICE[que][(otra ? 2 : 0) + (n > 1)]}`;
}
