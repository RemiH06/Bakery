// La maqueta: cámara isométrica fija, luz y reloj. Con movimiento reducido no hay reloj: se dibuja solo cuando algo cambia.
import * as T from "../../vendor/three-r186/three.module.min.js";
import { crearMasa } from "./masa.js";

const SUAVE = 7;          // qué tan rápido una figura llega a su pose nueva
const INSTANTE = 1.3;     // el segundo que se dibuja con movimiento reducido: ahí cada pose se lee bien
const TOPE_DT = .1;       // tras una pausa (pestaña oculta) no se da un salto

// Lanza si el navegador no tiene WebGL: quien la llama deja la versión en texto
export function crearEscena(lienzo, { ancho = 5.6, fondo = 5.2, alto = 3.7 } = {}) {
  const render = new T.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true });
  render.shadowMap.enabled = true;
  const escena = new T.Scene(), camara = new T.OrthographicCamera(), masa = crearMasa();
  camara.position.set(18, 16.7, 18);
  camara.lookAt(0, 0, 0);
  escena.add(new T.HemisphereLight("#FFE6D8", "#6B3F52", 1.7));
  const sol = new T.DirectionalLight("#FFD9B0", 2.6), radio = Math.hypot(ancho, fondo) / 2 + 1;
  sol.position.set(-9, 16, 10);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  Object.assign(sol.shadow.camera, { left: -radio, right: radio, top: radio, bottom: -radio, near: 1, far: 45 });
  sol.shadow.radius = 5;
  sol.shadow.normalBias = .03;
  escena.add(sol);

  const figuras = new Set(), reducido = matchMedia("(prefers-reduced-motion: reduce)");
  let gris = 0, antes = 0, pedido = 0;

  function cuadro(t, k) {
    masa.gris.value += (gris - masa.gris.value) * k;
    for (const f of figuras) f.mover(t, k);
    render.render(escena, camara);
  }
  function vuelta(ms) {
    pedido = requestAnimationFrame(vuelta);
    const dt = Math.min(TOPE_DT, Math.max(0, (ms - antes) / 1000));
    antes = ms;
    cuadro(ms / 1000, 1 - Math.exp(-dt * SUAVE));
  }
  function refrescar() {  // el navegador ya no llama a requestAnimationFrame con la pestaña oculta
    cancelAnimationFrame(pedido);
    if (reducido.matches) cuadro(INSTANTE, 1);
    else pedido = requestAnimationFrame(vuelta);
  }

  // La maqueta entera siempre cabe, en horizontal y en vertical
  const esquinas = [-1, 1].flatMap(x => [-1, 1].flatMap(z => [-.7, alto].map(y => [x * ancho / 2, y, z * fondo / 2])));
  function medir() {
    const w = lienzo.clientWidth, h = lienzo.clientHeight;
    if (!w || !h) return;
    camara.updateMatrixWorld();
    const ps = esquinas.map(p => new T.Vector3(...p).applyMatrix4(camara.matrixWorldInverse));
    const [x0, x1, y0, y1] = [Math.min(...ps.map(p => p.x)), Math.max(...ps.map(p => p.x)), Math.min(...ps.map(p => p.y)), Math.max(...ps.map(p => p.y))];
    const medio = Math.max((y1 - y0) / 2, (x1 - x0) / 2 * h / w) * 1.03, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    Object.assign(camara, { left: cx - medio * w / h, right: cx + medio * w / h, top: cy + medio, bottom: cy - medio, near: .1, far: 80 });
    camara.updateProjectionMatrix();
    render.setPixelRatio(Math.min(devicePixelRatio, 2));
    render.setSize(w, h, false);
    refrescar();
  }
  const ojo = new ResizeObserver(medir);
  ojo.observe(lienzo);
  reducido.addEventListener("change", refrescar);

  return {
    escena, masa, render,
    agregar(figura) { figuras.add(figura); escena.add(figura.grupo); refrescar(); },
    quitar(figura) { figuras.delete(figura); escena.remove(figura.grupo); figura.liberar(); refrescar(); },
    apagar(si) { gris = si ? 1 : 0; },
    refrescar,
  };
}
