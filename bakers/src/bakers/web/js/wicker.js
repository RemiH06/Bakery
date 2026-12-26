// Wicker (63.Wicker): el turno y la marcha en vivo, el uso por cliente contra su cuota, y alta, cambio y baja de
// clientes. Todo pasa por el panel (`/api/wicker/...`); el navegador nunca ve el secreto de administración.
// Con un correo, el alta se vuelve entrega: la llave no pasa por aquí, la ve esa persona una vez en la página de
// entrega de Wicker tras iniciar sesión en Access. Con un floppy, la llave queda atada a esa colección de Doll.
import { api, el, hora, poner } from "./util.js";

const NIVELES = ["alto", "medio", "bajo"];
const RECHAZOS = { cuota_minuto: "cuota por minuto", cuota_dia: "cuota del día", modelo: "modelo no permitido",
  apagado: "horno apagado", ocupado: "GPU ocupada", espera: "fila llena", "llama-swap": "llama-swap",
  descargado: "modelo descargado", doll: "floppy sin respuesta", consulta: "pregunta muy larga" };
const n = (x) => (x ?? 0).toLocaleString("es-MX");

export function crear(raiz) {
  const ahora = el("div", { class: "indicadores" });
  const aviso = el("span", { role: "status" });
  const tabla = el("div", { class: "tabla" });
  const llaveCaja = el("div", { class: "pila", hidden: true });
  const pendientes = el("div", { class: "tabla" });
  let firma = null, celdas = {}, ultimoUso = null;

  const avisar = (t, error = false) => { aviso.textContent = t; aviso.className = error ? "error" : "tenue"; };
  const numero = (v) => (v === "" ? null : Number(v));
  // Doll no publica qué colecciones tiene: se sugieren las que ya usa algún cliente
  const floppies = el("datalist", { id: "w-floppies" });
  const campoFloppy = (props) => el("input", { list: "w-floppies", autocomplete: "off", spellcheck: "false", placeholder: "chat normal", ...props });

  // ── Alta: la llave se ve una sola vez ──
  const nombre = el("input", { id: "w-nombre", required: true, pattern: "[a-z0-9][a-z0-9_\\-]{0,39}", autocomplete: "off",
    placeholder: "minúsculas, cifras, - y _" });
  const nivel = el("select", { id: "w-nivel" }, ...NIVELES.map(x => el("option", { value: x, selected: x === "bajo" }, x)));
  const porMinuto = el("input", { id: "w-minuto", type: "number", min: 1, step: 1, inputmode: "numeric", placeholder: "sin límite" });
  const fichasDia = el("input", { id: "w-dia", type: "number", min: 1, step: 1, inputmode: "numeric", placeholder: "sin límite" });
  const floppy = campoFloppy({ id: "w-floppy" });
  const correo = el("input", { id: "w-correo", type: "email", autocomplete: "off", placeholder: "vacío: la llave sale aquí" });
  const accessId = el("input", { id: "w-access-id", autocomplete: "off", class: "mono", placeholder: "opcional" });
  const accessSecreto = el("input", { id: "w-access-secreto", type: "password", autocomplete: "new-password", class: "mono", placeholder: "opcional" });
  const campo = (id, texto, control) => el("div", {}, el("label", { for: id }, texto), control);
  const boton = el("button", { class: "boton primario", type: "submit" }, "Crear y dar llave");
  const revisarAlta = () => {
    boton.textContent = correo.value ? "Preparar entrega" : "Crear y dar llave";
    correo.setCustomValidity(correo.value && floppy.value.trim() ? "Una llave con floppy todavía no se entrega por correo: deja vacío uno de los dos." : "");
  };
  for (const x of [correo, floppy]) x.addEventListener("input", revisarAlta);
  const alta = el("form", { class: "pila", onsubmit: async (ev) => {
    ev.preventDefault();
    const datos = { nombre: nombre.value, nivel: nivel.value, por_minuto: numero(porMinuto.value), fichas_dia: numero(fichasDia.value),
      floppy: floppy.value.trim() || null };
    try {
      if (correo.value) {
        const r = await api("/api/wicker/entregar", { ...datos, correo: correo.value,
          access_id: accessId.value || null, access_secreto: accessSecreto.value || null });
        avisarAlta(`Entrega lista para ${r.entrega.correo}: la verá una vez en la página de entrega. Caduca ${hora(r.entrega.caduca * 1000)}.`);
        cargarEntregas();
      } else {
        const r = await api("/api/wicker/crear", datos);
        mostrarLlave(r.cliente.nombre, r.llave);
        cargarUso(true);
      }
      alta.reset();
      revisarAlta();
    } catch (e) { avisarAlta(e.message, true); }
  } },
    el("div", { class: "indicadores" }, campo("w-nombre", "Nombre", nombre), campo("w-nivel", "Nivel", nivel),
      campo("w-minuto", "Peticiones por minuto", porMinuto), campo("w-dia", "Fichas de salida al día", fichasDia),
      campo("w-floppy", "Floppy", floppy)),
    el("p", { class: "ayuda" }, "Con floppy, la llave contesta solo con citas de esa colección de Doll, nunca como chat libre. Escribe su nombre exacto: si no existe, cada pregunta recibe un error."),
    el("div", { class: "indicadores" }, campo("w-correo", "Entregar a un correo", correo),
      campo("w-access-id", "Token de Access: client id", accessId), campo("w-access-secreto", "Token de Access: secret", accessSecreto)),
    el("p", { class: "ayuda" }, "Con correo, nadie ve la llave aquí: esa persona la ve una sola vez en la página de entrega, tras iniciar sesión. Con token de Access, la página le arma también los archivos de Qwen Code. La entrega caduca a las 72 h."),
    el("div", { class: "fila" }, boton));
  const avisoAlta = el("span", { role: "status" });
  const avisarAlta = (t, error = false) => { avisoAlta.textContent = t; avisoAlta.className = error ? "error" : "tenue"; };

  function mostrarLlave(quien, llave) {
    const caja = el("input", { id: "w-llave", readonly: true, value: llave, class: "mono", onfocus: (ev) => ev.target.select() });
    poner(llaveCaja,
      el("label", { for: "w-llave" }, `Llave de ${quien}`),
      caja,
      el("p", { class: "ayuda" }, "Se muestra solo esta vez: Wicker guarda su hash, no la llave. Pásala por un canal privado."),
      el("div", { class: "fila" },
        el("button", { type: "button", class: "boton", onclick: async () => {
          try { await navigator.clipboard.writeText(llave); avisar("Llave copiada."); }
          catch { caja.select(); avisar("No se pudo copiar: está seleccionada, cópiala a mano.", true); }
        } }, "Copiar"),
        el("button", { type: "button", class: "boton", onclick: () => { poner(llaveCaja); llaveCaja.hidden = true; } }, "Ya la guardé")));
    llaveCaja.hidden = false;
    caja.focus();
  }

  raiz.append(
    el("section", { class: "tarjeta", "aria-labelledby": "t-w-ahora" }, el("h3", { id: "t-w-ahora" }, "Ahora"), ahora),
    el("section", { class: "tarjeta", "aria-labelledby": "t-w-clientes" }, el("h3", { id: "t-w-clientes" }, "Clientes"),
      el("p", { class: "ayuda" }, "Hoy es el día de Guadalajara, como las cuotas. Un cambio aplica desde la siguiente petición, sin reiniciar. Cuota vacía: sin límite. Floppy vacío: chat normal."),
      tabla, el("div", { class: "fila" }, aviso), floppies),
    el("section", { class: "tarjeta", "aria-labelledby": "t-w-alta" }, el("h3", { id: "t-w-alta" }, "Nuevo cliente"), alta,
      el("div", { class: "fila" }, avisoAlta), llaveCaja),
    el("section", { class: "tarjeta", "aria-labelledby": "t-w-entregas" }, el("h3", { id: "t-w-entregas" }, "Entregas pendientes"), pendientes));

  // ── Ahora: turno, filas y horno ──
  function indicador(rotulo, valor, sub) {
    return el("div", { class: "indicador" }, el("span", { class: "rotulo" }, rotulo), el("b", { class: "valor" }, valor),
      sub ? el("span", { class: "sub" }, sub) : null);
  }

  function pintarAhora(d) {
    const t = d.turno, h = d.horno;
    const quien = (x) => x ?? "sin llave";
    const fila = NIVELES.filter(x => t.filas[x].length).map(x => `${x}: ${t.filas[x].map(quien).join(", ")}`);
    poner(ahora,
      indicador("Turno", t.actual ? quien(t.actual.quien) : "libre",
        t.actual ? `nivel ${t.actual.nivel}` : t.reservado ? `guardado unos ms para ${t.reservado} o más alto` : null),
      indicador("En fila", String(NIVELES.reduce((s, x) => s + t.filas[x].length, 0)), fila.join(" · ") || "nadie espera"),
      h.error ? indicador("Horno", "sin respuesta", h.error)
        : indicador("Horno", `marcha ${h.marcha}`, h.cargados.length ? `cargado: ${h.cargados.join(", ")}` : "GPU vacía"));
  }

  // ── Clientes: la tabla se rehace solo si cambió su configuración, para no borrar lo que se está escribiendo ──
  function pintarClientes(d, forzar) {
    const nueva = JSON.stringify(d.clientes);
    if (forzar || nueva !== firma) {
      firma = nueva;
      celdas = {};
      const filas = d.clientes.map(fila);
      poner(floppies, [...new Set(d.clientes.map(c => c.floppy).filter(Boolean))].sort().map(x => el("option", { value: x })));
      poner(tabla, d.clientes.length ? el("table", {},
        el("thead", {}, el("tr", {}, ...["Cliente", "Nivel", "Floppy", "Por minuto", "Fichas al día", "Hoy", "7 días", ""].map(x => el("th", { scope: "col" }, x)))),
        el("tbody", {}, filas)) : el("p", { class: "aviso tenue" }, "Wicker corre sin clientes."));
    }
    for (const c of d.clientes) pintarUso(c, d.uso[c.nombre]);
  }

  function fila(c) {
    const selNivel = el("select", { "aria-label": `Nivel de ${c.nombre}` }, ...NIVELES.map(x => el("option", { value: x, selected: x === c.nivel }, x)));
    const cuota = (v, que) => el("input", { type: "number", min: 1, step: 1, inputmode: "numeric", value: v ?? "",
      placeholder: "sin límite", "aria-label": `${que} de ${c.nombre}` });
    const min = cuota(c.por_minuto, "Peticiones por minuto"), dia = cuota(c.fichas_dia, "Fichas de salida al día");
    const disco = campoFloppy({ value: c.floppy, "aria-label": `Floppy de ${c.nombre}` });
    celdas[c.nombre] = { hoy: el("td", {}), semana: el("td", {}), cliente: c };
    const guardar = el("button", { type: "button", class: "boton", onclick: async () => {
      const nuevo = disco.value.trim() || null;
      if (c.floppy && !nuevo && !confirm(`¿Quitar el floppy de ${c.nombre}? Su llave deja de estar atada a ${c.floppy} y pasa a ser chat normal, de cualquier tema.`)) {
        disco.value = c.floppy;
        return;
      }
      try {
        await api("/api/wicker/cambiar", { nombre: c.nombre, nivel: selNivel.value, por_minuto: numero(min.value), fichas_dia: numero(dia.value), floppy: nuevo });
        avisar(`${c.nombre}: guardado.`);
        cargarUso(true);
      } catch (e) { avisar(e.message, true); }
    } }, "Guardar");
    const revocar = el("button", { type: "button", class: "boton", onclick: async () => {
      if (!confirm(`¿Revocar a ${c.nombre}? Su llave deja de servir en la siguiente petición y no se puede recuperar.`)) return;
      try { await api("/api/wicker/revocar", { nombre: c.nombre }); avisar(`${c.nombre}: revocado.`); cargarUso(true); }
      catch (e) { avisar(e.message, true); }
    } }, "Revocar");
    return el("tr", {}, el("th", { scope: "row" }, c.nombre), el("td", {}, selNivel), el("td", {}, disco), el("td", {}, min), el("td", {}, dia),
      celdas[c.nombre].hoy, celdas[c.nombre].semana, el("td", {}, el("div", { class: "fila" }, guardar, revocar)));
  }

  function resumen(a, tope) {
    if (!a) return el("span", { class: "tenue" }, "sin uso");
    const rechazos = Object.entries(a.rechazos).map(([k, v]) => `${v} por ${RECHAZOS[k] || k}`).join(", ");
    let medidor = null;
    if (tope) {
      const pct = Math.min(100, Math.round(100 * a.fichas_salida / tope));
      medidor = el("span", { class: `medidor${pct >= 100 ? " lleno" : ""}`, role: "img", "aria-label": `${pct} % de la cuota del día` }, el("span", {}));
      medidor.firstChild.style.width = `${pct}%`;
    }
    return el("div", { class: "pila" },
      el("span", {}, `${n(a.peticiones)} peticiones`),
      el("span", { class: "tenue" }, `${n(a.fichas_salida)} fichas de salida${tope ? ` de ${n(tope)}` : ""}, ${n(a.fichas_entrada)} de entrada`),
      medidor,
      rechazos ? el("span", { class: "error" }, `Rechazos: ${rechazos}`) : null,
      a.ultima ? el("span", { class: "tenue" }, `Última: ${hora(a.ultima)}`) : null);
  }

  function pintarUso(c, u) {
    const x = celdas[c.nombre];
    if (!x) return;
    poner(x.hoy, resumen(u?.hoy, c.fichas_dia));
    poner(x.semana, resumen(u?.semana));
  }

  // ── Entregas: sin secretos; el token de Access solo se ve como "sí" ──
  function pintarEntregas(es) {
    poner(pendientes, es.length ? el("table", {},
      el("thead", {}, el("tr", {}, ...["Cliente", "Correo", "Nivel", "Access", "Caduca", ""].map(x => el("th", { scope: "col" }, x)))),
      el("tbody", {}, es.map(x => el("tr", {},
        el("th", { scope: "row" }, x.nombre), el("td", {}, x.correo), el("td", {}, x.nivel),
        el("td", {}, x.con_access ? "sí" : "no"), el("td", {}, hora(x.caduca * 1000)),
        el("td", {}, el("button", { type: "button", class: "boton", onclick: async () => {
          if (!confirm(`¿Cancelar la entrega de ${x.nombre}?`)) return;
          try { await api("/api/wicker/cancelar", { nombre: x.nombre }); cargarEntregas(); }
          catch (e) { poner(pendientes, el("p", { class: "aviso error" }, e.message)); }
        } }, "Cancelar")))))) : el("p", { class: "aviso tenue" }, "No hay entregas pendientes."));
  }

  async function cargarEntregas() {
    try { pintarEntregas((await api("/api/wicker/entregas")).entregas); }
    catch (e) { poner(pendientes, el("p", { class: "aviso error" }, e.message)); }
  }

  async function cargarEstado() {
    try { pintarAhora(await api("/api/wicker/estado")); }
    catch (e) { poner(ahora, indicador("Wicker", "sin respuesta", e.message)); }
  }

  async function cargarUso(forzar = false) {
    try { ultimoUso = await api("/api/wicker/uso"); pintarClientes(ultimoUso, forzar); }
    catch (e) { if (!ultimoUso) poner(tabla, el("p", { class: "aviso error" }, e.message)); else avisar(e.message, true); }
  }

  // El turno cambia en segundos; el uso, petición a petición. Solo mientras la hoja está a la vista.
  let vueltas = 0;
  setInterval(() => {
    if (raiz.hidden || document.hidden) return;
    cargarEstado();
    if (++vueltas % 6 === 0) { cargarUso(); cargarEntregas(); }
  }, 5000);

  return {
    mostrar() { cargarEstado(); cargarUso(); cargarEntregas(); },
  };
}
