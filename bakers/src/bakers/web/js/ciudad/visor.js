// Lo que comparten la ciudad y sus interiores: el ciclo de dibujo, la resolución que se ajusta sola y los gestos.
import { QUIETO } from "./cel.js";

const ESCALAS = [.5, .6, .75, 1];    // cuánto de la resolución de salida se dibuja; el promedio completa el resto
const LENTO = 18.6, HOLGADO = 17.2;  // ms por cuadro: menos de 54 por segundo baja la escala; 58 o más deja probar la siguiente

const FIJA = new URLSearchParams(location.search).get("escala")?.match(/^[0-3]$/)?.[0];  // `?escala=0..3`: resolución fija, para medir

// `reducido`: la consulta de prefers-reduced-motion. `tapa()`: el rectángulo de la cédula, o null. `actual()`: lo que ya está abierto.
// `mover(reloj, dt, quieto, vista)`: lo que se anima; `vista.az` es desde dónde se mira. `tocar(sección)`: un toque sobre algo. `perder()`: el navegador quitó WebGL. `lento`: otro tope de ms por cuadro.
export function crearVisor(lienzo, { cel, camara, reducido, tapa, actual, mover, tocar, perder, lento = LENTO }) {
  let pedido = 0, antes = 0, reloj = 0, pendientes = 0, escala = FIJA ? +FIJA : 2, techo = ESCALAS.length - 1, tiempos = [], encima = "", mirando = false;

  function medir() {
    const w = lienzo.clientWidth, h = lienzo.clientHeight, vertical = h > w, r = tapa();
    if (!w || !h) return;
    camara.medir(w, h, r && !vertical ? w - r.left : 0, r && vertical ? h - r.top : 0);
    cel.medir(w, h, ESCALAS[escala]);
    despertar();
  }

  // Baja la resolución si no alcanza; la sube una vez si sobra, y si con esa se traba ya no insiste
  function vigilar(ms) {
    if (ms > 90) return;  // la pestaña volvió o el navegador se detuvo: no cuenta
    if (camara.volando) { tiempos = []; techo = ESCALAS.length - 1; return; }  // un vuelo dura poco; al llegar se vuelve a medir
    tiempos.push(ms);
    if (tiempos.length < 60) return;
    const medio = tiempos.reduce((a, b) => a + b) / tiempos.length;
    if (FIJA) return;
    if (medio > lento && escala > 0) { techo = --escala; tiempos = []; medir(); }
    else if (tiempos.length >= 240) { const cabe = medio < HOLGADO && escala < techo; tiempos = []; if (cabe) { escala++; medir(); } }
  }

  function vuelta(ms) {
    const dt = Math.min(.1, Math.max(0, (ms - antes) / 1000)), quieto = reducido.matches;
    vigilar(ms - antes); antes = ms;
    if (!quieto) reloj += dt;
    mover(reloj, dt, quieto, camara.ahora);
    const cambio = camara.paso(dt, quieto);
    for (const p of cel.piezas.values()) { const va = p.sec && p.sec === encima && encima !== actual() ? .16 : 0; p.uToca.value += (va - p.uToca.value) * (quieto ? 1 : Math.min(1, dt * 12)); }
    cel.cuadro(reloj, camara.ahora, actual());
    if (cambio) pendientes = QUIETO;
    // Con movimiento reducido se dibuja hasta que la imagen queda lisa y se detiene
    pedido = !quieto || pendientes-- > 0 ? requestAnimationFrame(vuelta) : 0;
  }
  // Los datos pueden llegar después que el modelo: el ciclo arranca con la primera vista, no antes
  function despertar() { pendientes = QUIETO; if (!pedido && camara.lista && !document.hidden) { antes = performance.now(); pedido = requestAnimationFrame(vuelta); } }
  document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelAnimationFrame(pedido); pedido = 0; } else despertar(); });
  reducido.addEventListener("change", despertar);
  new ResizeObserver(medir).observe(lienzo);

  // ---- tocar, arrastrar y acercar
  const dedos = new Map();
  let recorrido = 0, abierto = 0;
  const donde = (ev) => { const r = lienzo.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height]; };
  const separacion = () => { const [a, b] = [...dedos.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  async function mirar(ev) {  // una lectura a la vez: el mouse manda muchas más de las que hacen falta
    if (mirando) return;
    mirando = true;
    try { encima = camara.volando ? "" : await cel.tocar(...donde(ev)); } finally { mirando = false; }
    lienzo.classList.toggle("toca", !!encima && encima !== actual()); despertar();
  }
  lienzo.addEventListener("pointerdown", (ev) => { lienzo.setPointerCapture(ev.pointerId); dedos.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); recorrido = 0; if (dedos.size === 2) abierto = separacion(); });
  lienzo.addEventListener("pointermove", (ev) => {
    const d = dedos.get(ev.pointerId);
    if (!d) { if (ev.pointerType === "mouse") mirar(ev); return; }
    const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
    d.x = ev.clientX; d.y = ev.clientY; recorrido += Math.abs(dx) + Math.abs(dy);
    if (dedos.size === 2) { const s = separacion(); camara.acercar(abierto / s); abierto = s; } else camara.girar(dx, dy);
    despertar();
  });
  const soltar = async (ev) => {
    if (!dedos.delete(ev.pointerId) || ev.type !== "pointerup" || recorrido > 8 || dedos.size) return;
    // Si no le atinó, lo que esté cerca: un edificio lejano mide menos que un dedo
    for (const [r, n] of ev.pointerType === "mouse" ? [[0, 1], [5, 6]] : [[0, 1], [9, 6], [18, 8]]) for (let i = 0; i < n; i++) {
      const g = i / n * 2 * Math.PI, s = await cel.tocar(...donde({ clientX: ev.clientX + r * Math.cos(g), clientY: ev.clientY + r * Math.sin(g) }));
      if (s) return tocar(s);
    }
  };
  for (const t of ["pointerup", "pointercancel"]) lienzo.addEventListener(t, soltar);
  lienzo.addEventListener("pointerleave", () => { encima = ""; despertar(); });
  lienzo.addEventListener("wheel", (ev) => { ev.preventDefault(); camara.acercar(Math.exp(ev.deltaY * .0011)); despertar(); }, { passive: false });
  lienzo.addEventListener("webglcontextlost", (ev) => { ev.preventDefault(); cancelAnimationFrame(pedido); pedido = 0; perder(); });
  // La gráfica se cae si la máquina está muy ocupada, y regresa en segundos: la página se vuelve a abrir, y la URL dice dónde iba.
  // A lo mucho una vez por minuto, para no quedarse dando vueltas, y nunca mientras alguien escribe
  lienzo.addEventListener("webglcontextrestored", () => {
    if (Date.now() - (sessionStorage.regreso ?? 0) < 60_000 || document.activeElement?.matches("input, textarea")) return;
    sessionStorage.regreso = Date.now(); location.reload();
  });

  return {
    ver(vista, instante) { camara.ver(vista, { instante: instante || reducido.matches }); encima = ""; medir(); },
    girar(dx) { camara.girar(dx, 0); despertar(); },
    despertar,
    estado: () => ({ az: Math.round(camara.ahora.az), escala: ESCALAS[escala], ancho: cel.tam.x, alto: cel.tam.y }),
  };
}
