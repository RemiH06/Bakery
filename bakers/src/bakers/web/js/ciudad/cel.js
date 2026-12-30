// El dibujante de Bakerland: color plano con su sombra de un solo corte y línea de tinta, con las reglas del acabado de Blender.
// 1) La escena en dos texturas (color; pieza, clase y normal). 2) La tinta donde cambia la pieza, la distancia o la arista.
// 3) Se promedia con los cuadros anteriores moviendo la imagen menos de un pixel: así la línea sale lisa sin dibujar al doble.
import * as T from "../../vendor/three-r186/three.module.min.js";
import { CIELO, uniformes as delCielo } from "./fondo.js";
import { DE_NOCHE, crearFaroles, uniformes as deLaLuz } from "./faroles.js";

const VISTA = 40;                   // grados verticales: abierta, para que lo cercano y lo lejano se separen
export const QUIETO = 28;           // cuadros para que el promedio quede liso cuando nada se mueve
export const BICHOS = ["mariposa", "ave", "abeja", "pez", "hormiga"];
const LADO_SOMBRA = 2560, GIRO_LUZ = .2;
// Medidas de la escena en metros; LinNeo usa estas y la ciudad trae las suyas
const LUGAR = {
  cerca: 1, lejos: 120,               // lo que alcanza a ver la cámara
  lejania: 21,                        // desde dónde una pieza usa menos triángulos
  fondo: 0x3a5f5c,                    // el cuarto donde está la campana
  aire: [.905, .949, .905], bruma: { antes: 5, largo: 34, tope: .42 },  // hacia dónde se aclara lo lejano: empieza `antes` de lo que se mira
  sombra: { ancho: 25, alto: 21, centro: 4, dista: 55, hasta: 110 },
};
const MAXIMO = 2.3e6;               // pixeles de salida: un poco más de 1920 x 1080
const CORTE = .24, NUEVO = .14;     // dónde empieza la sombra; cuánto pesa el cuadro nuevo en el promedio
const AL_FINAL = { fondo: 1e3, campana: 1e4 }, SUELO = /^(terreno|campo|penon|calles|rio)\b/;  // lo demás va de adelante hacia atrás: lo tapado no se pinta
const SIN_SOMBRA = new Set(["fondo", "campana"]);  // la reciben o quedan detrás de todo, pero no la dan
const AFUERA = new Set(["mesa", "zocalo"]);  // lo que está fuera de la campana no se aclara
const f1 = (x) => x.toFixed(1), f5 = (x) => x.toFixed(5);

const COMUN = `precision highp float; precision highp int; precision highp sampler2DArray;
uniform highp sampler2D uClases;`;

const VERTICE = `${COMUN}
in vec4 position; in vec4 normal;
#ifdef PINTADO
in vec2 uv; in vec4 capa; out vec3 vUV; flat out int vModo;  // en qué parte de qué capa está su color; el modo: 1 mancha de follaje, 2 suelo, 3 campo, 5 bocanada de humo
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix, uSolar;
uniform float uK, uT, uAleteo; uniform int uBicho;
flat out ivec2 vQue; out vec3 vN; out vec3 vS;  // vQue: pieza y clase
#ifdef CAMPANA
uniform vec3 cameraPosition; out float vEnfrente;
#endif
#ifdef CIUDAD
out vec3 vP; uniform int uPieza;
#endif
#ifdef NOCHE
in float azar; flat out float vAzar;
#endif
void main() {
#ifdef PINTADO
  vUV = vec3(uv, capa.x); vModo = int(capa.y);
#endif
  int clase = int(normal.w) + 128, pieza = int(position.w), viento = pieza >> 12;
  vec3 p = position.xyz * uK, n = normal.xyz;
  int marcas = uBicho == 1 ? int(texelFetch(uClases, ivec2(clase, 2), 0).z * 255. + .5) : 4;
  if ((marcas & 4) == 0) {                                  // mariposa: las alas giran sobre el cuerpo (eje z)
    float r = length(p.xy), l = sign(p.x), c = cos(uAleteo), s = sin(uAleteo);
    n = vec3(-l * s, -c, 0.); p.xy = vec2(l * r * c, -r * s) + n.xy * ((marcas & 8) != 0 ? .03 : 0.);  // el dibujo del ala, por encima
  } else if (uBicho == 2 && abs(p.y) > .11 && p.x > -.2) {  // ave: desde el hombro
    float l = sign(p.y), a = abs(p.y) - .07, c = cos(uAleteo), s = sin(uAleteo);
    p.yz = vec2(l * (.07 + a * c - p.z * s), a * s + p.z * c);
  } else if (uBicho == 3 && p.z > .13) {                    // abeja: zumba
    p.z += abs(p.y) * uAleteo;
  } else if (uBicho == 4) {                                 // pez: colea
    p.y += sin(uAleteo + p.x * 5.) * .10 * max(0., .25 - p.x);
  }
  vec4 w = modelMatrix * vec4(p, 1.);
  if (viento == 3) w.x += sin(uT * 1.3 + w.z * 2.2 + w.x) * .05 * max(0., w.z - .5);                              // algas
  else if (viento == 2) w.xy += vec2(sin(uT * .9 + w.x * .7), cos(uT * .7 + w.x)) * .035 * max(0., 13.4 - w.z);  // lianas
  else if (viento == 1) w.xyz += vec3(sin(uT * .7 + w.x * .35 + w.z * .5), 0., cos(uT * .9 + w.x * .5)) * .045;    // copa
#ifdef CIUDAD
  vP = w.xyz;
#endif
#ifdef NOCHE
  vAzar = azar;
#endif
  vN = mat3(modelMatrix) * n;
#ifdef HOJA
  if (vModo == 5) {  // siempre da la cara: sus esquinas nacen de un punto y se abren hacia los lados de la pantalla
    vec3 abre = normal.xyz / 127.; mat3 m = transpose(mat3(viewMatrix)); vec3 d = m[0] * abre.x + m[1] * abre.y;
    w.xyz += d * abre.z * 4. * length(modelMatrix[0].xyz); vN = d + m[2] * .75; vP = w.xyz;
  }
#endif
  vQue = ivec2(pieza & 4095, clase);
#ifdef CIUDAD
  if (uPieza > 0) vQue.x = uPieza; else vQue.x -= uPieza;  // una copia es una pieza sola, o conserva las suyas en otro tramo de números
#endif
  vS = (uSolar * w).xyz * .5 + .5;
#ifdef CAMPANA
  // positivo del lado de quien mira; de lejos se deja la orilla, que dibuja el contorno del vidrio
  vEnfrente = dot(vec3(w.xy, max(0., w.z - 12.)), cameraPosition - w.xyz) - 40. * smoothstep(24., 40., length(cameraPosition.xy));
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const COLOR = (sesgo) => `${COMUN} precision highp sampler2DShadow;
uniform sampler2DShadow uMapa; uniform vec3 uSol, uMira; uniform float uToca; uniform int uBicho;
flat in ivec2 vQue; in vec3 vN; in vec3 vS;
#ifdef PINTADO
in vec3 vUV; flat in int vModo; uniform highp sampler2DArray uPintura; uniform vec3 uTinte, uVeladura, uVeladuraHoja, uOjo, uMedia; vec3 trama = vec3(1.);
#ifndef NOCHE
uniform sampler2D uGrano;
#endif
#endif
#ifdef CAMPANA
in float vEnfrente;
#endif
#ifdef CIUDAD
in vec3 vP; uniform float uT, uApaga; uniform vec4 uVentana;
#endif
#ifdef NOCHE
${DE_NOCHE}
#endif
layout(location = 0) out vec4 oColor; layout(location = 1) out vec4 oDato;
void main() {
#ifdef CAMPANA
  if (vEnfrente > 0.) discard;  // la campana se abre hacia donde estés
#endif
#ifdef VIDRIO
  if (gl_FrontFacing && int(texelFetch(uClases, ivec2(vQue.y, 2), 0).z * 255. + .5) >> 4 == 4) discard;  // el vidrio de este lado no estorba
#endif
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1. : -1.), claro = texelFetch(uClases, ivec2(vQue.y, 0), 0).rgb, c = claro;
#ifdef PINTADO
  // El color es el de su pintura, no el de su clase. La sombra es una veladura encima: deja ver lo pintado
  vec4 pinta = texture(uPintura, vUV, -.6); bool mancha = false; const vec3 GRIS = vec3(.30, .59, .11);
#ifdef HOJA
  mancha = vModo == 1 || vModo == 5;
  if (vModo == 5) { if (pinta.a < .5) discard; } else if (mancha) {
    vec3 hacia = normalize(uOjo - vP), plana = normalize(cross(dFdx(vP), dFdy(vP)));  // una mancha vista de filo no se dibuja: sería una raya
    if (pinta.a * smoothstep(.06, .34, abs(dot(hacia, plana))) < .5) discard;
    n = normalize(vN);
  }
#endif
#ifdef NOCHE
  vec3 dx = dFdx(vP), dy = dFdy(vP); vec2 ux = dFdx(vUV.xy), uy = dFdy(vUV.xy);
  if (vModo == 2 || vModo == 3) {  // el suelo: el plano pintado de la ciudad, y encima el pasto de cerca. Hacia afuera el plano se acaba y queda el pasto, manchado con él mismo a lo grande
    // Con textureGrad: una lectura normal dentro de un if obliga a ejecutarlo en todos los pixeles, también en los de las casas
    vec2 q = vP.xy / 14.; vec4 qd = vec4(dx.xy, dy.xy) / 22.;
    #define LEE(a, b, e) textureGrad(uPintura, vec3(a, b), (e) * qd.xy, (e) * qd.zw)
    float gris = dot(uMedia, GRIS), fuera = vModo == 3 ? 1. : smoothstep(36., 46., length(vP.xy)), lejos = 1., g = 1., pared = vModo == 3 ? 0. : smoothstep(.86, .54, abs(n.z)); vec4 pasto = pinta;
    if (vModo == 2 && pared < 1.) pasto = LEE(vec2(q.x, -q.y), 1., 1.);
    g = dot(pasto.rgb, GRIS) / gris;
    if (fuera > 0.) lejos = mix(1., dot(LEE(vec2(q.y * .17 + .3, q.x * .17), 1., .27).rgb, GRIS) / gris, .9);
    float cerca = pared < 1. ? smoothstep(.040, .012, length(abs(dx.xy) + abs(dy.xy))) : 0.;  // de cerca manda la pincelada: el grano del plano, ampliado, la ensuciaría
    if (cerca > 0.) { float f = dot(LEE(vec2(q.y * 2.3 + .2, q.x * 2.3), 1., 2.).rgb, GRIS) / gris; f = mix(1., clamp(pow(g, .9) * pow(f, 1.3), .5, 1.25), cerca); g = min(g * f, 1.3); pasto.rgb *= f; if (vModo == 2) pinta = mix(pinta, textureGrad(uPintura, vUV, 4. * ux, 4. * uy), cerca); }
    if (pared > 0.) {  // en lo empinado el plano saldría estirado: ahí se ve la tierra cortada, con sus capas a nivel
      if (pared < 1.) pared = smoothstep(.80, .60, abs(n.z) + (g - 1.) * .22);
      vec2 k = pow(abs(n.xy), vec2(4.)); k /= k.x + k.y; k = clamp((k - .06) / .88, 0., 1.); float alto = (10.7 - vP.z) / 18.4; vec4 tierra = vec4(0.);
      if (k.y > 0.) tierra += k.y * textureGrad(uPintura, vec3(vP.x / 18.4, alto, 2.), vec2(dx.x, -dx.z) / 28., vec2(dy.x, -dy.z) / 28.);
      if (k.x > 0.) tierra += k.x * textureGrad(uPintura, vec3(vP.y / 18.4 + .37, alto, 2.), vec2(dx.y, -dx.z) / 28., vec2(dy.y, -dy.z) / 28.);
      pinta = mix(pinta, tierra, pared); g = mix(g, 1., pared);
    }
    pinta.rgb = vModo == 3 ? pasto.rgb * lejos : pinta.rgb * mix(vec3(mix(1., g, .7)), pasto.rgb / uMedia * lejos, fuera); pinta.a = mix(pinta.a, pasto.a, .6);
  }
#endif
#ifndef NOCHE
  pinta.rgb = pow(max(pinta.rgb, .004), vec3(.72 + .56 * texture(uGrano, vUV.xy * 20.).r));  // el pigmento se junta en el grano del papel; de lejos no se nota
#endif
  claro = pinta.rgb * uTinte; c = claro;
#endif
  int marcas = int(texelFetch(uClases, ivec2(vQue.y, 2), 0).z * 255. + .5);  // 1: siempre a la luz; 2: con brillo
  float luz = 1., brillo = 0.;
  if ((marcas & 1) == 0) {
    float l = dot(n, uSol), a = max(fwidth(l), .004); luz = smoothstep(${CORTE} - a, ${CORTE} + a, l);
    if (luz > 0. && all(lessThan(abs(vS.xy - .5), vec2(.499)))) luz *= smoothstep(.2, .8, textureLod(uMapa, vec3(vS.xy, vS.z - ${f5(.0009 * sesgo)} - ${f5(.0012 * sesgo)} * (1. - l)), 0.));
#ifdef PINTADO
    if (mancha) { float g = dot(pinta.rgb, vec3(.3, .6, .1)); float s = l > -.9 ? smoothstep(-.12, .55, l + .5 * (g - .45)) : 0.; luz = s * mix(.45, 1., luz > 0. || l > ${CORTE} ? luz : 1.); }  // el paso a la sombra sigue las pinceladas
    // La sombra también está pintada: qué tan cargada va en cada punto lo dice el lavado que trae el objeto en su canal alfa
    c = claro * (mancha ? mix(uVeladuraHoja, vec3(1.), luz) : pow(mix(uVeladura, vec3(.80, .70, .68), smoothstep(.45, .20, pinta.a) * .7), vec3((1. - luz) * (.45 + 1.1 * pinta.a))));
#else
    c = mix(uBicho == 1 ? claro * .8 : texelFetch(uClases, ivec2(vQue.y, 1), 0).rgb, claro, luz);  // una mariposa no pierde su color a la sombra
#endif
#ifndef PINTADO
    if ((marcas & 2) != 0) c = mix(c, sqrt(c) * .75 + .24, luz * smoothstep(.968, .976, dot(n, normalize(uSol + uMira))));
#endif
  }
#ifdef CIUDAD
  int efecto = marcas >> 4;
#ifdef PINTADO
  if (efecto == 1) {  // un vidrio prendido sigue siendo de acuarela: la luz se asoma entre lo pintado. Los de las casas están pintados oscuros, con su marco claro
#ifdef NOCHE
    float g = dot(pinta.rgb, GRIS); bool casa = vAzar > 0.;
    trama = casa ? vec3(1.1 - .62 * smoothstep(.42, .74, g)) : pinta.rgb * pinta.rgb * 1.12; if (!casa) c = mix(c, uVentana.rgb * trama, uVentana.a);
#else
    trama = vec3(2. * pinta.a); c = mix(c, min(uVentana.rgb * trama, 1.), uVentana.a);  // en una sala, lo que cambia de color trae en el alfa qué tan cargado va el lavado en cada punto
#endif
  }
#else
  if (efecto == 1) c = mix(c, uVentana.rgb, uVentana.a);         // ventanas y focos: dicen cómo va lo de adentro
#endif
  if (efecto == 1) {}
  else if (efecto == 2 && fract(vP.z * .42 + uT * .55 + sin((vP.x + vP.y) * 3.1) * .22) < .16) c = mix(c, vec3(1., .93, .86), .55);  // el agua que cae
  else if (efecto == 3) {                                        // el río corre alrededor del peñón
    float a = atan(vP.x, -vP.y) * 15., r = length(vP.xy), o = sin(r * 5.3 + sin(a * .35) * 1.8);
    if (o > .9 && fract(a * .13 - uT * .06 + floor(r * .85) * .37) < .34) c = mix(c, vec3(1., .82, .70), .5);
  }
  vec3 apagado = vec3(.13, .10, .22) + c * .16;
#ifdef NOCHE
  if (uNoche > 0.) { float b; c = mix(c, deNoche(claro, luz, n, efecto, b), uNoche) * mix(vec3(1.), vec3(.97, .85, 1.), 4. * uNoche * (1. - uNoche)); brillo = b * uNoche * (1. - uApaga); }
  apagado = mix(vec3(.13, .10, .22) + c * .16, vec3(.055, .055, .115) + c * .30, uNoche);
#endif
  c = mix(c, apagado, uApaga);  // la máquina no contesta
#endif
  oColor = vec4(mix(c, vec3(1., .97, .86), uToca), brillo);  // cuánto resplandece
  vec3 o = n / (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 e = o.z >= 0. ? o.xy : (1. - abs(o.yx)) * vec2(o.x >= 0. ? 1. : -1., o.y >= 0. ? 1. : -1.);
  vec2 q = floor((e * .5 + .5) * 15. + .5);
  oDato = vec4(vQue.x & 255, (vQue.x >> 8) + (uBicho > 0 ? 16 : 0), vQue.y, q.x * 16. + q.y) / 255.;
}`;

const SOMBRA = `precision highp float; in vec4 position; uniform mat4 modelViewMatrix, projectionMatrix;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xyz, 1.); }`;
const SOMBRA_HOJA = `precision highp float; in vec4 position; in vec2 uv; in vec4 capa; out vec3 vUV; flat out int vModo; uniform mat4 modelViewMatrix, projectionMatrix;
void main() { vUV = vec3(uv, capa.x); vModo = int(capa.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xyz, 1.); }`;
const HOJA = `precision highp float; in vec3 vUV; flat in int vModo; uniform highp sampler2DArray uPintura; out vec4 o; void main() { if (vModo == 1 && texture(uPintura, vUV).a < .5) discard; o = vec4(1.); }`;
const NADA = `precision highp float; out vec4 o; void main() { o = vec4(1.); }`;
const PLANO = `precision highp float; in vec3 position; void main() { gl_Position = vec4(position, 1.); }`;

const ENTINTAR = (CERCA, LEJOS) => `${COMUN}
uniform sampler2D uColor, uDato, uPares; uniform highp sampler2D uZ; uniform float uPixel; uniform vec4 uBruma; uniform vec2 uAire;  // color del aire y desde dónde empieza; en cuántos metros llega a su tope
#ifdef CIUDAD
uniform mat3 uRayo; uniform vec2 uCuadro;
#ifdef NOCHE
${CIELO}
#else
uniform vec3 uCielo[4];
vec3 cielo(vec3 rayo, out float brillo) {  // el de una sala: cuatro tonos según qué tan alto se mira
  float e = rayo.z; brillo = 0.;
  return e < .06 ? mix(uCielo[0], uCielo[1], smoothstep(-.04, .06, e)) : e < .20 ? mix(uCielo[1], uCielo[2], smoothstep(.06, .20, e)) : mix(uCielo[2], uCielo[3], smoothstep(.20, .60, e));
}
#endif
#endif
layout(location = 0) out vec4 o;
ivec2 tope;
float lejos(ivec2 p) { float d = texelFetch(uZ, clamp(p, ivec2(0), tope), 0).r; return ${f1(2 * CERCA * LEJOS)} / (${f1(LEJOS + CERCA)} - (d * 2. - 1.) * ${f1(LEJOS - CERCA)}); }
vec3 abre(float b) {
  b = floor(b * 255. + .5); vec2 e = vec2(floor(b / 16.), mod(b, 16.)) / 7.5 - 1.; vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y));
  if (n.z < 0.) n.xy = (1. - abs(n.yx)) * vec2(n.x >= 0. ? 1. : -1., n.y >= 0. ? 1. : -1.);
  return normalize(n);
}
vec4 clase(float x) { return texelFetch(uClases, ivec2(int(x * 255. + .5), 2), 0); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); tope = textureSize(uDato, 0) - 1;
  vec4 c = texelFetch(uDato, p, 0), dc = clase(c.z), zs = vec4(lejos(p + ivec2(1, 0)), lejos(p - ivec2(1, 0)), lejos(p + ivec2(0, 1)), lejos(p - ivec2(0, 1)));
  float z = lejos(p), w = 0.;
  for (int i = 0; i < 4; i++) {
    float zn = zs[i];
    if (zn < z || (zn == z && i % 2 == 1)) continue;        // la línea la pone el de adelante: queda de un pixel
    ivec2 d = i == 0 ? ivec2(1, 0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(0, 1) : ivec2(0, -1);
    vec4 n = texelFetch(uDato, clamp(p + d, ivec2(0), tope), 0);
    if (n.xy != c.xy) {
      vec4 dn = clase(n.z);
      if (texelFetch(uPares, ivec2(int(dc.x * 255. + .5), int(dn.x * 255. + .5)), 0).r > .5) w = max(w, min(dc.y, dn.y));
    } else {
      float corte = max(.02, z * uPixel * 2.5);
      if (zn - z > corte && zn - z - max(abs(z - zs[i ^ 1]), abs(lejos(p + 2 * d) - zn)) > corte) w = max(w, .95 * dc.y);
      else if (n.w != c.w && dot(abre(n.w), abre(c.w)) < .70) w = max(w, .62 * dc.y);
    }
  }
  w = w > 0. ? clamp(.34 + .75 * w, 0., 1.) * clamp(1.25 - z / 110., .55, 1.) : 0.;
  float aire = z > ${f1(LEJOS * .97)} || dc.w > 0. ? 0. : uAire.y * smoothstep(uBruma.w, uBruma.w + uAire.x, z);  // lo lejano se aclara, tinta incluida
  vec4 cc = texelFetch(uColor, p, 0); vec3 color = cc.rgb, tinta = vec3(.092, .068, .110); float brillo = cc.a;
#ifdef NOCHE
  tinta = mix(tinta, vec3(.040, .038, .095), uNoche);
#endif
#ifdef CIUDAD
  if (z > ${f1(LEJOS * .97)}) color = cielo(normalize(uRayo * vec3((gl_FragCoord.xy / uCuadro) * 2. - 1., 1.)), brillo);
#endif
  o = vec4(mix(mix(color, tinta, w), uBruma.rgb, aire * (1. - .7 * brillo)), brillo);
}`;

const PROMEDIAR = `precision highp float;
uniform sampler2D uAhora, uAntes, uDato; uniform highp sampler2D uZ; uniform mat4 uVuelta; uniform vec2 uTam, uSale, uTiembla; uniform float uNuevo;
layout(location = 0) out vec4 o;
void main() {
  vec2 aqui = gl_FragCoord.xy / uSale, q = aqui * uTam - uTiembla;
  ivec2 p = ivec2(floor(q)), tope = ivec2(uTam) - 1;  // la muestra más cercana a este pixel
  vec3 c = texelFetch(uAhora, clamp(p, ivec2(0), tope), 0).rgb;
  vec4 h = uVuelta * vec4(vec3(aqui, texelFetch(uZ, clamp(p, ivec2(0), tope), 0).r) * 2. - 1., 1.);
  vec2 u = h.xy / h.w * .5 + .5, lejos = (q - vec2(p) - .5) * uSale / uTam;
  if (uNuevo >= 1. || any(lessThan(u, vec2(0.))) || any(greaterThan(u, vec2(1.)))) { o = vec4(c, 1.); return; }
  float animal = 0.;  // lo que se mueve solo no tiene cuadros anteriores que valgan: se suaviza con sus vecinos de ahora
  for (int i = 0; i < 5; i++) animal = max(animal, step(15.5, texelFetch(uDato, clamp(p + (i < 4 ? ivec2(i & 1, i >> 1) * 2 - 1 : ivec2(0)), ivec2(0), tope), 0).y * 255.));
  vec3 v = texture(uAntes, u).rgb;
  if (animal > 0.) { o = vec4(mix(v, texture(uAhora, q / uTam).rgb, .6), 1.); return; }
  vec3 lo = c, hi = c, e = abs(v - c);
  if (max(e.r, max(e.g, e.b)) < .012) { o = vec4(v + (c - v) * uNuevo, 1.); return; }  // color plano sin cambios: casi toda la imagen
  for (int i = 0; i < 9; i++) {  // lo que ya no se parece a sus vecinos se descarta: sin eso, un ave dejaría estela
    vec3 x = texelFetch(uAhora, clamp(p + ivec2(i % 3, i / 3) - 1, ivec2(0), tope), 0).rgb; lo = min(lo, x); hi = max(hi, x);
  }
  o = vec4(mix(clamp(v, lo, hi), c, uNuevo * exp(-1.6 * dot(lejos, lejos))), 1.);
}`;

// De noche, lo prendido resplandece: se junta en chico, se difumina a lo ancho y a lo alto, y se suma al final
const JUNTAR = `precision highp float; uniform sampler2D uAhora; uniform vec2 uTam; layout(location = 0) out vec4 o;
void main() { vec2 u = gl_FragCoord.xy / uTam; vec3 s = vec3(0.); for (int i = 0; i < 4; i++) { vec4 c = texture(uAhora, u + (vec2(i & 1, i >> 1) - .5) * .5 / uTam); s += c.rgb * c.a; } o = vec4(s * .25, 1.); }`;
const DIFUMINAR = `precision highp float; uniform sampler2D uAhora; uniform vec2 uTam, uPaso; layout(location = 0) out vec4 o;
void main() { vec3 s = vec3(0.); float t = 0.; for (int i = -8; i <= 8; i++) { float w = exp(-float(i * i) / 22.); s += texture(uAhora, (gl_FragCoord.xy + uPaso * float(i)) / uTam).rgb * w; t += w; } o = vec4(s / t, 1.); }`;

const COPIAR = `precision highp float; uniform sampler2D uAhora, uBrillo; uniform vec2 uTam; uniform float uNoche; out vec4 o;
void main() {
  vec3 c = texture(uAhora, gl_FragCoord.xy / uTam).rgb;
#ifdef NOCHE
  if (uNoche > 0.) c = 1. - (1. - c) * (1. - min(vec3(1.), texture(uBrillo, gl_FragCoord.xy / uTam).rgb * 1.5 * uNoche));
#endif
  o = vec4(c, 1.);
}`;

const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
const TEMBLOR = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - .5, halton(i + 1, 3) - .5]);

function texturaClases(modelo) {
  const n = 256, d = new Uint8Array(n * 3 * 4), rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  modelo.clases.forEach(([nombre, luz, sombra, plano, brilla, peso, efecto = 0], i) => {
    const n_ = modelo.nombres[nombre], ala = n_.startsWith("cuerpo") ? 4 : n_ === "lunar" ? 8 : 0;  // en la mariposa: lo que no aletea y el dibujo del ala
    d.set([...rgb(luz), 255], i * 4);
    d.set([...rgb(sombra), 255], (n + i) * 4);
    d.set([nombre, Math.round(Math.min(peso, 1) * 255), plano + 2 * brilla + ala + 16 * efecto, AFUERA.has(n_) ? 255 : 0], (2 * n + i) * 4);
  });
  const t = new T.DataTexture(d, n, 3); t.needsUpdate = true;
  return t;
}

function texturaPares(modelo) {  // 255 donde entre esos dos nombres sí va línea
  const n = modelo.nombres.length, d = new Uint8Array(n * n).fill(255);
  for (const [a, b] of modelo.sin) d[a * n + b] = d[b * n + a] = 0;
  const t = new T.DataTexture(d, n, n, T.RedFormat); t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

// Lanza si no hay WebGL 2: quien la llama deja la versión en texto
// `pintura`: las capas de `pintura.js`; con ellas cada cosa trae su color y sus líneas pintadas
export function crearCel(lienzo, modelo, lugar = LUGAR, pintura = null) {
  // Las salas también son `ciudad` (ventanas, piezas apagadas, su cielo de cuatro tonos); la noche es solo de Bakerland por fuera
  const deNoche = !!lugar.noche, ciudad = deNoche || !!lugar.cielo, defines = { ...(ciudad && { CIUDAD: 1 }), ...(deNoche && { NOCHE: 1 }) }, { sombra } = lugar;
  const render = new T.WebGLRenderer({ canvas: lienzo, antialias: false, alpha: false, powerPreference: "high-performance" });
  render.autoClear = false; render.setClearColor(lugar.fondo);
  const camara = new T.PerspectiveCamera(lugar.vista ?? VISTA, 1, lugar.cerca, lugar.lejos); camara.up.set(0, 0, 1);  // z arriba, como en Blender
  const quietas = new T.Scene(), sueltas = new T.Scene(), siluetas = new T.Scene(), lampara = new T.Vector3(...modelo.sol).normalize(), sol = lampara.clone();
  const comunes = { uClases: { value: texturaClases(modelo) }, uSolar: { value: new T.Matrix4() }, uSol: { value: sol },
    uMira: { value: new T.Vector3() }, uMapa: { value: null }, uT: { value: 0 }, ...(deNoche && deLaLuz()) };
  const v3 = (a) => ({ value: new T.Vector3(...a) }), dePintura = pintura && { uPintura: pintura.uPintura, uGrano: pintura.uGrano, uMedia: v3(pintura.media), uTinte: v3(lugar.tinte ?? [1, 1, 1]), uVeladura: v3(lugar.veladura ?? modelo.veladura), uVeladuraHoja: v3(lugar.hoja ?? modelo.veladura), uOjo: { value: camara.position } };
  if (pintura) Object.assign(comunes, dePintura);
  const faroles = deNoche ? crearFaroles(modelo) : null; if (faroles) comunes.uFaroles.value = faroles.textura;
  const piezas = new Map();  // clave de la malla -> { malla, sec, uToca, uAleteo }

  const tapar = new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: SOMBRA, fragmentShader: NADA, side: T.DoubleSide, colorWrite: false });
  const colorear = COLOR(110 / sombra.hasta), taparHoja = pintura && new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: SOMBRA_HOJA, fragmentShader: HOJA, uniforms: { uPintura: pintura.uPintura }, side: T.DoubleSide, colorWrite: false });

  // `clave` distinta de la de la malla: otra copia de lo mismo (los vagones, el humo). Si trae `sec`, cada copia es una pieza
  // aparte: lleva su línea y al tocarla se abre lo que diga su `sec` en ese momento. Con `partes` conserva además las líneas de adentro
  const copias = new Map(), usadas = modelo.piezas?.length ?? 0; let libre = 4095;
  function numerar(pieza, m, partes) {
    if (!partes) { copias.set(libre, pieza); return libre--; }
    const a = m.geometrias[0].attributes.position.array; let lo = 4095, hi = 0;
    for (let i = 3; i < a.length; i += 4) { const p = a[i] & 4095; lo = Math.min(lo, p); hi = Math.max(hi, p); }
    if (libre - (hi - lo) <= usadas) return numerar(pieza, m, false);  // ya no caben más números: queda como una sola pieza
    libre -= hi - lo + 1; for (let p = lo; p <= hi; p++) copias.set(libre + 1 + p - lo, pieza);
    return lo - libre - 1;
  }
  const chica = (pieza) => { const k = 1 / pieza.K; pieza.silueta.matrix.copy(pieza.malla.matrix).scale(new T.Vector3(k, k, k)); pieza.silueta.matrixWorldNeedsUpdate = true; };
  function darSombra(pieza) {  // la sombra la da su silueta, en la versión ligera
    const s = pieza.silueta = new T.Mesh(pieza.geometrias[1], pieza.hoja ? taparHoja : tapar);
    s.matrixAutoUpdate = s.frustumCulled = false; s.userData = pieza; chica(pieza); siluetas.add(s);
  }
  function agregar(m, clave = m.k, sec, partes = false) {
    const suelta = m.k.startsWith("bicho "), bicho = suelta ? BICHOS.indexOf(m.k.split(" ")[1]) + 1 || BICHOS.length : 0;
    const uniforms = { ...comunes, uK: { value: 1 / m.K }, uToca: { value: 0 }, uAleteo: { value: bicho === 1 ? .7 : 0 }, uBicho: { value: bicho } };
    if (ciudad) Object.assign(uniforms, { uVentana: { value: new T.Vector4() }, uApaga: { value: 0 }, uPieza: { value: 0 }, uCasas: { value: 0 }, uBrasa: { value: -99 } });
    const malla = new T.Mesh(m.geometrias[0], new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: VERTICE, fragmentShader: colorear, uniforms, side: T.DoubleSide, defines: { ...defines, ...(m.k === "campana" && { CAMPANA: 1 }), ...(m.k === lugar.vidrio && { VIDRIO: 1 }), ...(pintura && { PINTADO: 1, ...(m.hoja && { HOJA: 1 }) }) } }));
    malla.matrixAutoUpdate = false;
    if (m.pose) malla.matrix.fromArray(m.pose);
    (suelta ? sueltas : quietas).add(malla);
    const bola = m.geometrias[0].boundingSphere;
    const pieza = { malla, K: m.K, suelta, hoja: !!m.hoja, lejania: m.lejania ?? lugar.lejania, pared: ciudad ? 0 : m.k.startsWith("tierra ") ? -.45 : m.lo[2] < -4 && m.sec ? -.1 : 0, fijo: AL_FINAL[m.k] ?? (pintura && SUELO.test(m.k) ? 900 : undefined), geometrias: m.geometrias, sec: m.sec, pose: m.pose,
      centro: m.pose ? new T.Vector3(...m.pose.slice(12, 15)) : bola.center.clone(), radio: ciudad && !suelta ? bola.radius : 0,
      uToca: uniforms.uToca, uAleteo: uniforms.uAleteo, uVentana: uniforms.uVentana, uApaga: uniforms.uApaga, uCasas: uniforms.uCasas, uBrasa: uniforms.uBrasa, uBicho: uniforms.uBicho };
    if (!suelta && !SIN_SOMBRA.has(m.k) && !lugar.sinSombra?.test(m.k)) darSombra(pieza);
    if (sec !== undefined) { pieza.sec = sec; uniforms.uPieza.value = numerar(pieza, m, partes); }
    piezas.set(clave, pieza);
    return pieza;
  }
  for (const m of modelo.mallas) agregar(m);

  // La lámpara gira con quien mira, como si se volteara la campana sobre la mesa: ningún lado queda siempre a contraluz.
  // La sombra se vuelve a dibujar solo cuando el ángulo cambió de verdad, con las piezas en su versión ligera.
  const camaraSol = new T.OrthographicCamera(-sombra.ancho, sombra.ancho, sombra.alto, -sombra.alto, 1, sombra.hasta), ARRIBA = new T.Vector3(0, 0, 1); camaraSol.up.copy(ARRIBA);
  const profundo = new T.DepthTexture(LADO_SOMBRA, LADO_SOMBRA, T.UnsignedIntType); profundo.compareFunction = T.LessEqualCompare; profundo.magFilter = profundo.minFilter = T.LinearFilter;
  const mapa = new T.WebGLRenderTarget(LADO_SOMBRA, LADO_SOMBRA, { depthTexture: profundo });
  let grados = NaN, ultima = -9, movida = false;
  function alumbrar(az) {
    const espera = !(Math.abs(az - grados) < GIRO_LUZ) ? 3 : movida ? 10 : Infinity;  // en un vuelo, uno de cada tres cuadros: nadie lo nota y cuesta la mitad
    if (n - ultima < espera) return;
    grados = az; ultima = n; movida = false; sol.copy(lampara).applyAxisAngle(ARRIBA, az * Math.PI / 180);
    camaraSol.position.set(0, 0, sombra.centro).addScaledVector(sol, sombra.dista); camaraSol.lookAt(0, 0, sombra.centro); camaraSol.updateMatrixWorld();
    comunes.uSolar.value.multiplyMatrices(camaraSol.projectionMatrix, camaraSol.matrixWorldInverse);
    // Desde adentro la luz viene de atrás de quien mira: lo que queda de ese lado de la pared la taparía toda
    if (lugar.adentro) for (const s of siluetas.children) { const { centro: c, suelta, malla } = s.userData, r = Math.hypot(c.x, c.y); s.visible = (!suelta || malla.visible) && (r < lugar.adentro || c.x * camara.position.x + c.y * camara.position.y < .25 * r * Math.hypot(camara.position.x, camara.position.y)); }
    // Solo se limpia la profundidad: limpiar también el color costaba más que dibujar la sombra
    render.setRenderTarget(mapa); render.clear(false, true, false); render.render(siluetas, camaraSol);
    comunes.uMapa.value = profundo;
  }

  const plano = new T.Mesh(new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)));
  plano.frustumCulled = false;
  const pase = (fragmentShader, uniforms) => new T.RawShaderMaterial({ defines, glslVersion: T.GLSL3, vertexShader: PLANO, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const tam = { value: new T.Vector2() }, sale = { value: new T.Vector2() }, zs = { value: null };
  const entintar = pase(ENTINTAR(lugar.cerca, lugar.lejos), { uClases: comunes.uClases, uPares: { value: texturaPares(modelo) }, uColor: { value: null }, uDato: { value: null }, uZ: zs, uPixel: { value: 0 }, uBruma: { value: new T.Vector4(...lugar.aire, 30) }, uAire: { value: new T.Vector2(lugar.bruma.largo, lugar.bruma.tope) },
    ...(ciudad && { uRayo: { value: new T.Matrix3() }, uCuadro: tam }), ...(deNoche ? { uNoche: comunes.uNoche, ...delCielo(), uCam: { value: camara.position } } : ciudad && { uCielo: { value: lugar.cielo.map(c => new T.Vector3(...c)) } }) });
  const promediar = pase(PROMEDIAR, { uAhora: { value: null }, uAntes: { value: null }, uDato: { value: null }, uZ: zs, uVuelta: { value: new T.Matrix4() }, uTam: tam, uSale: sale, uTiembla: { value: new T.Vector2() }, uNuevo: { value: 1 } });
  const copiar = pase(COPIAR, { uAhora: { value: null }, uTam: sale, ...(deNoche && { uBrillo: { value: null }, uNoche: comunes.uNoche }) });
  const tamBrillo = { value: new T.Vector2() }, juntar = pase(JUNTAR, { uAhora: { value: null }, uTam: tamBrillo }), difuminar = pase(DIFUMINAR, { uAhora: { value: null }, uTam: tamBrillo, uPaso: { value: new T.Vector2() } });
  const sola = new T.Camera();
  const pasar = (material, destino) => { plano.material = material; render.setRenderTarget(destino); render.render(plano, sola); };

  let g = null, tinta = null, luego = null, antes = null, brillos = [], n = 0, fresca = true;
  const desvio = new T.Matrix3(), previa = new T.Matrix4(), ahora = new T.Matrix4();
  const textura = { minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false, depthBuffer: false };

  // Pixeles de CSS; `escala`: cuánto se dibuja de la resolución de salida. Lo que falta lo completa el promedio
  function medir(ancho, alto, escala) {
    const nitidez = Math.min(devicePixelRatio, 2, Math.sqrt(MAXIMO / (ancho * alto))), W = Math.round(ancho * nitidez), H = Math.round(alto * nitidez);
    render.setPixelRatio(1); render.setSize(W, H, false); sale.value.set(W, H);
    const w = Math.max(2, Math.round(W * escala)), h = Math.max(2, Math.round(H * escala));
    for (const x of [g, tinta, luego, antes, ...brillos]) x?.dispose();
    g = new T.WebGLRenderTarget(w, h, { ...textura, count: 2, depthBuffer: true, depthTexture: new T.DepthTexture(w, h, T.UnsignedIntType) });
    tinta = new T.WebGLRenderTarget(w, h, { ...textura, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
    [luego, antes] = [0, 1].map(() => new T.WebGLRenderTarget(W, H, { ...textura, minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBFormat, type: T.UnsignedInt101111Type }));
    if (deNoche) { tamBrillo.value.set(Math.ceil(W / 5), Math.ceil(H / 5)); brillos = [0, 1].map(() => new T.WebGLRenderTarget(tamBrillo.value.x, tamBrillo.value.y, { ...textura, minFilter: T.LinearFilter, magFilter: T.LinearFilter })); }
    tam.value.set(w, h); zs.value = g.depthTexture;
    entintar.uniforms.uColor.value = g.textures[0]; entintar.uniforms.uDato.value = promediar.uniforms.uDato.value = g.textures[1]; promediar.uniforms.uAhora.value = tinta.texture;
    fresca = true;
  }

  function resplandecer() {
    const [a, b] = brillos, pinta = (de, x, y, a_) => { difuminar.uniforms.uAhora.value = de.texture; difuminar.uniforms.uPaso.value.set(x, y); pasar(difuminar, a_); };
    juntar.uniforms.uAhora.value = tinta.texture; pasar(juntar, a);
    for (const k of [1, 2.4]) { pinta(a, k, 0, b); pinta(b, 0, k, a); }
    copiar.uniforms.uBrillo.value = a.texture;
  }

  // Qué tan de noche es (0 a 1), con qué fondo y de qué fecha. Los colores de cada hora son de `lugar`
  let fondo = null; const U = entintar.uniforms;
  function anochecer(k, suFondo, fecha) {
    const [a, b, t] = k < .5 ? [lugar, lugar.ocaso, 2 * k] : [lugar.ocaso, lugar.noche, 2 * k - 1], mezcla = (x, y) => x.map((v, i) => v + (y[i] - v) * t);  // directo de naranja a azul pasaría por café
    const poner = (v, x, y) => { [v.x, v.y, v.z] = mezcla(x, y); };
    comunes.uNoche.value = k; poner(U.uPapel.value, a.papel, b.papel); poner(U.uRaya.value, a.raya, b.raya); U.uMonte.value.forEach((v, i) => poner(v, a.monte[i], b.monte[i]));
    poner(U.uBruma.value, a.aire, b.aire);
    fondo = suFondo; fondo.poner(U, fecha);
  }

  // `vista`: hacia dónde ve la cámara (az, en grados) y a qué distancia está lo que mira (d). `abierta`: la sección que se mira, siempre con detalle
  function cuadro(t, vista, abierta) {
    alumbrar(vista.az); entintar.uniforms.uBruma.value.w = vista.d - lugar.bruma.antes;
    comunes.uT.value = t; camara.updateMatrixWorld(); camara.getWorldDirection(comunes.uMira.value).negate();
    if (ciudad) {  // de la pantalla al rayo de cada pixel, para el cielo
      fondo?.apuntar(U, camara.position);
      const a = Math.tan(camara.fov * Math.PI / 360), e = camara.matrixWorld.elements, P = camara.projectionMatrix.elements;
      entintar.uniforms.uRayo.value.set(e[0], e[4], -e[8], e[1], e[5], -e[9], e[2], e[6], -e[10]).multiply(desvio.set(a * camara.aspect, 0, P[8] / P[0], 0, a, P[9] / P[5], 0, 0, 1));
    }
    ahora.multiplyMatrices(camara.projectionMatrix, camara.matrixWorldInverse);
    const { x: w, y: h } = tam.value, P = camara.projectionMatrix, e8 = P.elements[8], e9 = P.elements[9], [dx, dy] = TEMBLOR[n++ % TEMBLOR.length];
    const vuelta = promediar.uniforms.uVuelta.value; vuelta.copy(ahora).invert().premultiply(previa); previa.copy(ahora);
    P.elements[8] += 2 * dx / w; P.elements[9] += 2 * dy / h; promediar.uniforms.uTiembla.value.set(dx, dy);
    for (const x of piezas.values()) {
      const d = x.centro.distanceTo(camara.position) - x.radio;
      // La tierra y sus cámaras solo se ven desde su lado: del otro las tapa el disco
      if (x.pared) x.malla.visible = x.centro.x * camara.position.x + x.centro.y * camara.position.y > x.pared * Math.hypot(x.centro.x, x.centro.y) * Math.hypot(camara.position.x, camara.position.y);
      x.malla.geometry = x.geometrias[+(d > x.lejania && !(x.sec && x.sec === abierta))]; x.malla.renderOrder = x.fijo ?? d;
    }
    entintar.uniforms.uPixel.value = 2 * Math.tan(camara.fov * Math.PI / 360) / h;
    render.setRenderTarget(g); render.clear(); render.render(quietas, camara); render.render(sueltas, camara);
    P.elements[8] = e8; P.elements[9] = e9;
    pasar(entintar, tinta);
    promediar.uniforms.uAntes.value = antes.texture; promediar.uniforms.uNuevo.value = fresca ? 1 : NUEVO; fresca = false;
    pasar(promediar, luego);
    if (comunes.uNoche?.value > 0) resplandecer();
    copiar.uniforms.uAhora.value = luego.texture; pasar(copiar, null);
    [luego, antes] = [antes, luego];
  }

  // A qué sección pertenece lo que se ve en ese punto (de 0 a 1, desde arriba a la izquierda); "" si a ninguna
  const secDe = modelo.piezas?.map(i => modelo.secs[i]) ?? [], leido = new Uint8Array(4);
  if (!modelo.piezas) for (const m of modelo.mallas) { const a = m.geometrias[0].attributes.position.array; for (let i = 3; i < a.length; i += 4) secDe[a[i] & 4095] = m.sec; }
  async function tocar(x, y) {
    if (!g || !(x >= 0 && y >= 0 && x < 1 && y < 1)) return "";
    await render.readRenderTargetPixelsAsync(g, Math.floor(x * tam.value.x), Math.floor((1 - y) * tam.value.y), 1, 1, leido, undefined, 1);
    const id = leido[0] + 256 * (leido[1] & 15);
    return copias.get(id)?.sec || secDe[id] || "";
  }

  // Cambia de lugar una pieza suelta. Si `anda`, no se promedia con sus cuadros anteriores; quieta sí, y queda igual de lisa que lo demás
  function mover(pieza, matriz, anda) {
    pieza.malla.matrix.copy(matriz); pieza.malla.matrixWorldNeedsUpdate = true; pieza.centro.setFromMatrixPosition(matriz); pieza.uBicho.value = anda ? BICHOS.length : 0;
    if (pieza.silueta) { chica(pieza); movida = true; }
  }

  return { render, camara, piezas, faroles, faro: comunes.uFaro?.value, anochecer, agregar, copiar: (k, clave, sec, partes) => agregar(modelo.mallas.find(m => m.k === k), clave, sec, partes), mover, darSombra, medir, cuadro, tocar, tam: tam.value };
}
