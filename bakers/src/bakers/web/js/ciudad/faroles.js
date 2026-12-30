// De noche Bakerland se alumbra con lo que está trabajando. Un plano de la ciudad vista desde arriba dice cuánta luz artificial llega a
// cada punto, de qué color y a qué altura está la lámpara: postes (la máquina contesta) y edificios (su estado).
import * as T from "../../vendor/three-r186/three.module.min.js";

const { abs, floor, max, min, sin, round } = Math, LADO = 88, N = 512;  // metros y puntos por lado del plano
const POSTE = { r: 1.55, f: .62, color: [1, .72, .40] };

// Color de noche de un punto: la luna pinta de azul y cada lámpara le devuelve su color a lo que alcanza. `luz`: 1 donde da la luna
export const DE_NOCHE = `
uniform float uNoche, uCasas, uBrasa; uniform vec4 uFaro[2]; uniform sampler2D uFaroles; flat in float vAzar;
vec3 alumbrado(vec3 claro, float luz, vec3 n, int efecto) {
  vec3 c = mix(vec3(dot(claro, vec3(.30, .55, .15))), claro, .62);
  c = mix(c * vec3(.11, .175, .30) + vec3(.008, .018, .040), c * vec3(.25, .42, .60) + vec3(.010, .030, .062), luz);
  vec4 F = textureLod(uFaroles, vP.xy / ${LADO}. + .5, 0.); float h = vP.z - F.a, m = max(F.r, max(F.g, F.b));
  float q = m * (h > 0. ? 1. - smoothstep(1.3, 4.4, h) : 1. - smoothstep(2.6, 7., -h)) * (n.z > .45 && h > -.35 ? .22 : 1.);  // un techo no ve la lámpara de abajo
  float s = max(fwidth(q), .01); q = .42 * smoothstep(.13 - s, .13 + s, q) + .50 * smoothstep(.42 - s, .42 + s, q);
  vec3 tinte = m > 0. ? F.rgb / m : vec3(1.);
  if (efecto == 5 && m > .10) q = max(q, .85);                   // los letreros tienen su propia lámpara
  for (int i = 0; i < 2; i++) {                                  // el faro de cada locomotora: dónde va, y hacia dónde y cuánto alumbra
    float llega = length(uFaro[i].zw); vec2 d = vP.xy - uFaro[i].xy, u = uFaro[i].zw / max(llega, .001); float largo = dot(d, u), lado = abs(d.x * u.y - d.y * u.x), r = length(d) / max(llega, .001);
    if (largo > .1 && r < 1. && lado < .22 + largo * .30 && vP.z < 2.6) { q = max(q, r < .58 ? .85 : .42); tinte = vec3(1., .88, .62); }
  }
  c = mix(c, claro * mix(vec3(1.), tinte, .72) * vec3(1.02, 1.06, 1.06), q);
  if (efecto == 2) c = mix(c, vec3(.60, .72, .98), .45);         // el agua que cae
  if (efecto == 3) {                                             // el río repite, en rayas, la luz de sus orillas
    vec3 r = vec3(0.); for (int i = 1; i < 6; i++) { float k = float(i) * .045; r += textureLod(uFaroles, vP.xy * (1. + k) / ${LADO}. + .5, 0.).rgb + textureLod(uFaroles, vP.xy * (1. - k) / ${LADO}. + .5, 0.).rgb; }
    float a = atan(vP.x, -vP.y), o = sin(length(vP.xy) * 9. + sin(a * 21. + uT * .5) * 1.4), t = max(r.r, max(r.g, r.b));
    if (o > .35) c = mix(c, r / max(.001, t) * vec3(1., .88, .70), min(.85, t * .9));
    if (o < -.95 && fract(a * 9. - uT * .05) < .22) c = vec3(.42, .56, .80);
  }
  return c;
}
vec3 deNoche(vec3 claro, float luz, vec3 n, int efecto, out float brillo) {
  vec3 c; brillo = 0.;
  if (uBrasa > -90.) {                                           // el humo de una falla, alumbrado por su propia lumbre
    float k = (vP.z - uBrasa) / 15. + .05 * sin(vP.x * 2. + vP.y);
    brillo = k < .16 ? .75 : k < .34 ? .4 : 0.;
    c = (k < .16 ? vec3(1., .47, .16) : k < .34 ? vec3(.88, .21, .13) : k < .60 ? vec3(.52, .13, .18) : vec3(.30, .14, .25)) * (luz > .5 ? 1. : .70);
  } else if (efecto == 1) {                                      // ventanas y focos; las de las casas, según cuánto trabaja su máquina
    float va = vAzar > 0. ? step(vAzar, uCasas) : uVentana.a; brillo = va * (vAzar > 0. ? .55 : va);
    c = mix(vec3(.105, .115, .235), uVentana.rgb, va);
#ifdef PINTADO
    c *= trama;
#endif
  } else if (efecto == 4) {                                      // la campana
    brillo = uVentana.a * uVentana.a * .50; c = mix(vec3(.13, .19, .30), min(vec3(1.), uVentana.rgb * vec3(1.05, 1.20, 1.22)), uVentana.a);
  } else c = alumbrado(claro, luz, n, efecto);
#ifdef PINTADO
  // Donde el color lo pone la luz y no la pintura, el lavado se nota igual: más hondo donde hay más pigmento
  float papel = dot(claro, vec3(.30, .59, .11));
  if (uBrasa > -90.) c *= mix(.62, 1.55, smoothstep(.02, .42, papel));
  else if (efecto == 4) c *= mix(vec3(1.), claro * claro * 1.45, .62);
  else if (efecto == 2) c *= mix(.45, 1.12, smoothstep(.42, .86, papel));
#endif
  return c;
}`;

export const uniformes = () => ({ uNoche: { value: 0 }, uFaroles: { value: null }, uFaro: { value: [0, 1].map(() => new T.Vector4()) } });

// Cada lámpara o ventana por separado: los triángulos que comparten vértices, solo los de las clases que se prenden
function sueltas(m, clases) {
  const g = m.geometrias[0], p = g.attributes.position.array, q = g.attributes.normal.array, ix = g.index.array, n = p.length / 4, padre = Int32Array.from({ length: n }, (_, i) => i);
  const raiz = (i) => { while (padre[i] !== i) i = padre[i] = padre[padre[i]]; return i; }, prende = (i) => clases[q[i * 4 + 3] + 128]?.[6] === 1;
  for (let i = 0; i < ix.length; i += 3) if (prende(ix[i])) { const a = raiz(ix[i]); padre[raiz(ix[i + 1])] = a; padre[raiz(ix[i + 2])] = a; }
  const sale = new Map();
  for (let i = 0; i < n; i++) if (prende(i)) { const r = raiz(i); let s = sale.get(r); if (!s) sale.set(r, s = { x: 0, y: 0, z: 0, vs: [] }); s.x += p[i * 4]; s.y += p[i * 4 + 1]; s.z += p[i * 4 + 2]; s.vs.push(i); }
  return [...sale.values()].map(s => { const k = s.vs.length * m.K; return { x: s.x / k, y: s.y / k, z: s.z / k, vs: s.vs }; });
}

export function crearFaroles(modelo) {
  const postes = [];
  for (const m of modelo.mallas) {
    if (/^faroles/.test(m.k)) for (const { x, y, z } of sueltas(m, modelo.clases)) postes.push({ ...POSTE, x, y, z, lado: m.k.includes("penon") ? "penon" : "meseta" });
    if (/^barrio/.test(m.k) && !m.azar) {  // a cada ventana le toca un número, siempre el mismo: se prende si su máquina trabaja más que eso
      const azar = new Float32Array(m.geometrias[0].attributes.position.count);
      for (const { x, y, z, vs } of sueltas(m, modelo.clases)) { const v = max(.001, abs(sin(round(x * 9) * 12.9898 + round(y * 9) * 78.233 + round(z * 9) * 37.7) * 43758.5453) % 1); for (const i of vs) azar[i] = v; }
      for (const g of m.geometrias) g.setAttribute("azar", new T.BufferAttribute(azar, 1));
    }
  }
  const datos = new Uint16Array(N * N * 4), textura = new T.DataTexture(datos, N, N, T.RGBAFormat, T.HalfFloatType), mitad = T.DataUtils.toHalfFloat;
  textura.minFilter = textura.magFilter = T.LinearFilter; textura.needsUpdate = true;
  let pintado = "";

  // `viva(lado)`: si esa máquina contesta. `edificios`: [{ x, y, z, r, f, color }], alcance en metros, fuerza y color. Solo se rehace si algo cambió
  function pintar(viva, edificios) {
    const luces = [...postes.filter(l => viva(l.lado)), ...edificios], firma = JSON.stringify([luces.length, edificios]);
    if (firma === pintado) return;
    pintado = firma;
    const s = new Float32Array(N * N * 5), k = N / LADO;
    for (const { x, y, z, r, f, color } of luces) {
      const cx = (x / LADO + .5) * N, cy = (y / LADO + .5) * N, R = r * k;
      for (let j = max(0, floor(cy - R)); j <= min(N - 1, cy + R); j++) for (let i = max(0, floor(cx - R)); i <= min(N - 1, cx + R); i++) {
        const d = ((i + .5 - cx) ** 2 + (j + .5 - cy) ** 2) / (R * R); if (d >= 1) continue;
        const w = (1 - d) ** 2 * f, o = (j * N + i) * 5; for (let c = 0; c < 3; c++) s[o + c] += color[c] * w; s[o + 3] += z * w; s[o + 4] += w;
      }
    }
    datos.fill(0);
    for (let i = 0; i < N * N; i++) { const w = s[i * 5 + 4]; if (!w) continue; for (let c = 0; c < 3; c++) datos[i * 4 + c] = mitad(s[i * 5 + c]); datos[i * 4 + 3] = mitad(s[i * 5 + 3] / w); }
    textura.needsUpdate = true;
  }
  return { textura, pintar };
}
