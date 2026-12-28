// Lo que rodea a Bakerland: el horizonte de verdad de Zapopan, entintado, y el cielo de esa hora (cielo.js). Se pinta en un cilindro
// lejano: +y es el poniente, con el volcán de Tequila al fondo. El tono del cielo lo hacen líneas de tinta, como en un grabado.
// `horizonte.png` sale del relieve SRTM (rojo: qué tan lejos, 255 es cielo; verde: la cara sin sol; azul: tinta), `luna.png` del mapa
// de la NASA (los dos, de dominio público) y `estrellas.json` del catálogo de d3-celestial (BSD): [ascensión recta, declinación, magnitud, ...].
import * as T from "../../vendor/three-r186/three.module.min.js";
import { cielo, giro, mirar } from "./cielo.js";

const { sin, cos, tan, atan2, asin, exp, floor, min, max, PI } = Math, G = PI / 180;
const RADIO = 230, PIE = 13;                    // metros del cilindro y altura a la que queda el horizonte
const CASILLA = 1.5, COLS = 240, FILAS = 60;    // las estrellas, en casillas de grado y medio: a lo mucho una en cada una
const LUNA = .019;                              // su radio, en radianes: unas cuatro veces el de verdad
const f = (x) => x.toFixed(2);

export const CIELO = `
uniform vec3 uCam, uPapel, uRaya, uMonte[3], uSolLuna; uniform vec4 uLuna; uniform vec2 uNorteLuna; uniform float uNoche;
uniform sampler2D uHorizonte, uEstrellas, uMapaLuna;
float azar(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ruido(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(azar(i), azar(i + vec2(1, 0)), f.x), mix(azar(i + vec2(0, 1)), azar(i + 1.), f.x), f.y);
}
vec3 cielo(vec3 rayo, out float brillo) {  // color hacia donde se mira, y cuánto resplandece
  float A = dot(rayo.xy, rayo.xy), B = dot(uCam.xy, rayo.xy), t = (-B + sqrt(B * B - A * (dot(uCam.xy, uCam.xy) - ${f(RADIO * RADIO)}))) / A;
  vec3 P = uCam + rayo * t;
  float fi = atan(P.x, P.y), sube = P.z - ${f(PIE)}, lat = sube / 5.2, alt = 57.2958 * atan(sube / ${f(RADIO)});
  // Papel parejo y líneas que engordan hacia arriba; donde hay nube, adelgazan
  vec2 v = vec2(cos(fi), sin(fi));
  float q = alt / .31 + .55 * sin(fi * 7. + alt * .35) + .25 * sin(fi * 23. + 1.7);
  float nube = ruido(v * 3.2 + vec2(0., alt * .42)) * .6 + ruido(v * 8. + vec2(alt * .9, 3.)) * .4;
  float peso = clamp(.10 + alt * .115, 0., .78) * (1. - .80 * smoothstep(.50, .60, nube));
  vec2 ce = vec2(mod(fi * 57.2958 + 360., 360.), alt) / ${f(CASILLA)};
  vec4 E = alt > 0. ? texelFetch(uEstrellas, ivec2(ce), 0) : vec4(0.);
  float tamano = mix(.035, .125, E.b * E.b), de = length((fract(ce) - E.rg) * ${f(CASILLA)});
  if (E.a > 0.) peso *= mix(1., smoothstep(tamano * 1.5, tamano * 4., de), uNoche);
  // Junto a la luna las líneas se adelgazan: así se dibuja un resplandor en grabado
  vec3 lado = normalize(vec3(uLuna.y, -uLuna.x, 0.)), arriba = cross(lado, uLuna.xyz);
  vec2 l = vec2(dot(rayo, lado), dot(rayo, arriba)) / uLuna.w; float r = dot(rayo, uLuna.xyz) > 0. ? length(l) : 99., viva = 0.;
  peso *= mix(1., smoothstep(1.3, 5.5, r), uNoche);
  float aa = max(fwidth(q) * 1.1, .02);
  vec3 c = mix(uPapel, uRaya, peso < .02 ? 0. : 1. - smoothstep(peso - aa, peso + aa, abs(fract(q) - .5) * 2.));
  if (E.a > 0.) c = mix(c, vec3(.95, .92, .82), (1. - smoothstep(tamano * .7, tamano * 1.15, de)) * uNoche);
  if (r < 1.1) {  // una esfera con el sol de su lado: la fase sale sola
    float s = max(fwidth(r), .01); viva = smoothstep(-.02, .05, dot(vec3(l, sqrt(max(0., 1. - r * r))), uSolLuna)) * (1. - smoothstep(1. - s, 1. + s, r));
    vec2 m = vec2(l.x * uNorteLuna.y - l.y * uNorteLuna.x, l.x * uNorteLuna.x + l.y * uNorteLuna.y);
    float mar = texture(uMapaLuna, vec2(.5 + m.x / 2.04, .5 - m.y / 2.04)).r, sm = max(fwidth(mar), .03);
    vec3 cara = mix(mix(vec3(.690, .680, .640), vec3(.850, .820, .735), smoothstep(.30 - sm, .30 + sm, mar)), vec3(.965, .925, .800), smoothstep(.52 - sm, .52 + sm, mar));
    c = mix(c, cara, viva * mix(.45, 1., uNoche));
  }
  vec4 h = lat < 5.4 ? texture(uHorizonte, vec2(fi / 6.2831853 + .75, clamp((5.5 - lat) / 13., 0., .998))) : vec4(1., 0., 0., 1.);
  float tierra = 1. - smoothstep(.90, .96, h.r);
  vec3 monte = mix(uMonte[0], uMonte[1], clamp(floor(h.r / .882 * 6. + .35) / 6., 0., 1.)) * (1. - .15 * h.g);
  brillo = viva * (1. - tierra) * .16 * uNoche;
  return mix(c, mix(monte, uMonte[2], h.b), tierra);
}`;

export const uniformes = () => ({ uCam: { value: null }, uPapel: { value: new T.Vector3() }, uRaya: { value: new T.Vector3() }, uMonte: { value: [0, 1, 2].map(() => new T.Vector3()) },
  uLuna: { value: new T.Vector4(0, 1, -1, LUNA) }, uSolLuna: { value: new T.Vector3() }, uNorteLuna: { value: new T.Vector2(0, 1) }, uHorizonte: { value: null }, uEstrellas: { value: null }, uMapaLuna: { value: null } });

export async function cargarFondo(base = "/web/modelos/") {
  const imagen = (x, wrapS) => new T.TextureLoader().loadAsync(base + x).then(t => Object.assign(t, { flipY: false, wrapS, generateMipmaps: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, colorSpace: T.NoColorSpace, needsUpdate: true }));
  const [horizonte, mapa, lista] = await Promise.all([imagen("horizonte.png", T.RepeatWrapping), imagen("luna.png", T.ClampToEdgeWrapping),
    fetch(base + "estrellas.json").then(r => { if (!r.ok) throw new Error(`estrellas.json: ${r.status}`); return r.json(); })]);
  const px = new Uint8Array(COLS * FILAS * 4), estrellas = new T.DataTexture(px, COLS, FILAS), mira = new T.Vector3();
  let luna = [0, 1, -1];

  return {
    // Pone el cielo de esa fecha en los uniformes
    poner(u, fecha) {
      const c = cielo(+fecha), st = giro(+fecha); luna = c.luna; px.fill(0);
      for (let i = 0; i < lista.length; i += 3) {
        const [x, y, z] = mirar(lista[i] * G, lista[i + 1] * G, st); if (z < 0) continue;
        const a = ((atan2(x, y) / G + 360) % 360) / CASILLA, b = asin(z) / G / CASILLA, o = (min(FILAS - 1, floor(b)) * COLS + floor(a) % COLS) * 4, claro = max(1, floor(255 * min(1, (5.8 - lista[i + 2]) / 6)));
        if (claro > px[o + 2]) px.set([255 * (.12 + .76 * (a % 1)), 255 * (.12 + .76 * (b % 1)), claro, 255], o);
      }
      estrellas.needsUpdate = true;
      u.uHorizonte.value = horizonte; u.uMapaLuna.value = mapa; u.uEstrellas.value = estrellas; u.uSolLuna.value.set(...c.luz); u.uNorteLuna.value.set(...c.norte);
    },
    // La luna, desde donde está la cámara: en su rumbo, y más baja de lo que está para que quepa en el cuadro
    apuntar(u, camara) {
      const [x, y, z] = luna, alt = asin(z) / G, a = ((alt > 0 ? 3.7 * (1 - exp(-alt / 5)) : alt) - .9) * G, fi = atan2(x, y);
      mira.set(RADIO * sin(fi), RADIO * cos(fi), PIE + RADIO * tan(max(a, -1))).sub(camara).normalize(); u.uLuna.value.set(mira.x, mira.y, mira.z, LUNA);
    },
  };
}
