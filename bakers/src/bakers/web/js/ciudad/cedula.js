// Los renglones de una cédula, iguales en la ciudad y en sus salas: un proceso con su estado y una medida con su barra.
import { el, hora } from "../util.js";
import { descripcion } from "../procesos.js";
import { TEXTO } from "./estados.js";

export const nombreDe = (s) => s.proceso || s.nombre;
export const quien = (s) => s.proyecto && s.proyecto !== "bakery" ? `${s.proyecto}, ${nombreDe(s)}` : nombreDe(s);  // lo de Bakery no lleva apellido
export const gb = (n) => n >= 100 ? Math.round(n).toLocaleString("es-MX") : (Math.round(n * 10) / 10).toLocaleString("es-MX");

export function medidor(nombre, usado, total) {
  return [el("dt", {}, nombre), el("dd", {}, `${gb(usado)} de ${gb(total)} GB`), el("dd", { class: "barra" }, el("meter", { min: 0, max: total, high: total * .9, value: usado, "aria-label": nombre }))];
}

// `deQuien`: con el nombre del proyecto por delante, donde se juntan de varios. `sigue`: con su próxima hora
export function fila(s, { deQuien = false, sigue = false } = {}) {
  const cuando = s.desde && `${s.proceso ? "última" : "desde"} ${hora(s.desde)}`, que = descripcion(s);
  return el("li", { "data-animo": s.animo },
    el("p", {}, el("strong", {}, deQuien ? quien(s) : nombreDe(s)), el("span", {}, TEXTO[s.animo])),
    que && el("p", {}, que),
    el("p", { class: "fuente" }, [s.maquina, s.detalle, cuando, sigue && s.siguiente && `sigue ${hora(s.siguiente)}`].filter(Boolean).join(" · ")));
}
