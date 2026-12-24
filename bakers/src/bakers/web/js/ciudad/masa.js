// La masa: formas redondeadas con huellas, y cómo se juntan. Cada figura se funde en una sola malla con el color en los
// vértices, para que una casa entera sea una llamada de dibujo y no treinta (medido: 903 llamadas sin fundir).
import * as T from "../../vendor/three-r186/three.module.min.js";

const HUELLAS = 256;  // px de la textura

// Manchas suaves, siempre las mismas: el relieve de unos dedos
function huellas() {
  const c = document.createElement("canvas");
  c.width = c.height = HUELLAS;
  const x = c.getContext("2d");
  let n = 7;
  const azar = () => (n = (n * 16807) % 2147483647) / 2147483647;
  x.fillStyle = "#888"; x.fillRect(0, 0, HUELLAS, HUELLAS);
  for (let i = 0; i < 240; i++) {
    const a = azar() * HUELLAS, b = azar() * HUELLAS, g = x.createRadialGradient(a, b, 0, a, b, 6 + azar() * 22);
    g.addColorStop(0, azar() > .5 ? "#aaaaaa88" : "#66666688");
    g.addColorStop(1, "#88888800");
    x.fillStyle = g; x.fillRect(0, 0, HUELLAS, HUELLAS);
  }
  const t = new T.CanvasTexture(c);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
let relieve = null;

// Un juego por barrio: `gris` va de 0 a 1 y destiñe todo lo de esa máquina a la vez
export function crearMasa() {
  relieve ||= huellas();
  const gris = { value: 0 };
  const destenir = (m) => {
    m.onBeforeCompile = (s) => {
      s.uniforms.gris = gris;
      s.fragmentShader = `uniform float gris;\n${s.fragmentShader}`.replace("#include <color_fragment>",
        `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, dot(diffuseColor.rgb, vec3(.3, .59, .11)) * vec3(.34, .34, .42), gris);`);
    };
    return m;
  };
  return {
    gris,
    masa: destenir(new T.MeshStandardMaterial({ vertexColors: true, roughness: .62, bumpMap: relieve, bumpScale: 3 })),
    // Lo que brilla solo (ventanas, señales) lleva su propia intensidad
    luz: (color, intensidad) => destenir(new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensidad, roughness: .6 })),
  };
}

const extruir = (puntos, fondo, bisel) => {
  const g = new T.ExtrudeGeometry(new T.Shape(puntos.map(([x, y]) => new T.Vector2(x, y))),
    { depth: fondo - 2 * bisel, bevelEnabled: true, bevelSize: bisel, bevelThickness: bisel, bevelSegments: 3 });
  return g.translate(0, 0, bisel - fondo / 2);
};
export const caja = (w, h, d, redondez = .24) => {
  const b = Math.min(w, h, d) * redondez, x = w / 2 - b, y = h / 2 - b;
  return extruir([[-x, -y], [x, -y], [x, y], [-x, y]], d, b);
};
export const techo = (w, h, d) => extruir([[-w / 2, 0], [w / 2, 0], [0, h]], d, .1);
export const bola = (r) => new T.SphereGeometry(r, 18, 12);
export const tubo = (arriba, abajo, alto) => new T.CylinderGeometry(arriba, abajo, alto, 18);

// [geometría, color, posición, rotación]... -> una geometría con el color en cada vértice
export function fundir(piezas) {
  const ATRIBUTOS = { position: 3, normal: 3, uv: 2 };
  const partes = piezas.map(([g, color, pos = [0, 0, 0], rot = [0, 0, 0]]) => {
    const suelta = g.index ? g.toNonIndexed() : g;
    suelta.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot)).setPosition(...pos));
    if (suelta !== g) g.dispose();
    return [suelta, new T.Color(color)];
  });
  const total = partes.reduce((n, [g]) => n + g.attributes.position.count, 0);
  const res = new T.BufferGeometry();
  for (const [nombre, tam] of Object.entries(ATRIBUTOS)) {
    const datos = new Float32Array(total * tam);
    let i = 0;
    for (const [g] of partes) { datos.set(g.attributes[nombre].array, i); i += g.attributes[nombre].array.length; }
    res.setAttribute(nombre, new T.BufferAttribute(datos, tam));
  }
  const colores = new Float32Array(total * 3);
  let i = 0;
  for (const [g, c] of partes) {
    for (let v = 0; v < g.attributes.position.count; v++) { c.toArray(colores, i); i += 3; }
    g.dispose();
  }
  res.setAttribute("color", new T.BufferAttribute(colores, 3));
  return res;
}

// El humo malo: no tan negro como para perderse contra el fondo de la página
export const HOLLIN = "#6B5560";

export function malla(geometria, material, pos = [0, 0, 0]) {
  const m = new T.Mesh(geometria, material);
  m.position.set(...pos);
  m.castShadow = m.receiveShadow = true;
  return m;
}
export const pieza = (masa, piezas, pos) => malla(fundir(piezas), masa.masa, pos);

// Un pay con enrejado; quemado, todo del mismo carbón
export function pay(fruta, e = 1, quemado = false) {
  const c = (color) => quemado ? "#33242A" : color;
  const res = [[tubo(.3 * e, .22 * e, .16 * e), c("#C98B4A")], [tubo(.25 * e, .25 * e, .06 * e), c(fruta), [0, .09 * e, 0]]];
  for (const a of [-.1, .1]) {
    res.push([caja(.46 * e, .04 * e, .05 * e), c("#F0CB98"), [0, .14 * e, a * e]],
      [caja(.05 * e, .04 * e, .46 * e), c("#F0CB98"), [a * e, .15 * e, 0]]);
  }
  return res;
}

export const liberar = (grupo) => grupo.traverse(o => o.geometry?.dispose());
