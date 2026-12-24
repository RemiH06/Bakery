// La casa de un proyecto: un puesto de pays con su luz y su chimenea, que cuentan el peor estado de sus monitos.
import * as T from "../../vendor/three-r186/three.module.min.js";
import { HOLLIN, bola, caja, liberar, malla, pay, pieza, techo, tubo } from "./masa.js";

const W = 2.2, D = 1.9, H = 1.5, CUMBRE = W * .5;
const CHIMENEA = [W * .27, H + CUMBRE * .72, -D * .2];
const BOCANADAS = 4, SUBE = 1.7, TARDA = 3.6;  // cuánto sube el humo y en cuántos segundos
const VENTANA = { corre: 1, espera: 1, atrasado: 1, fallo: 1, quieto: .12, descansa: .12, nadie: 0 };

export function crearCasa(masa, color) {
  const grupo = new T.Group();
  const muro = [
    [caja(W, H, D, .08), "#F6DFC4", [0, H / 2, 0]],
    [caja(W + .14, .18, D + .14), "#C98B4A", [0, .09, 0]],
    [techo(W + .4, CUMBRE, D + .4), color, [0, H - .02, 0]],
    [caja(.36, .95, .36, .14), "#8F5A2B", CHIMENEA],
    [caja(.44, .14, .44), "#C98B4A", [CHIMENEA[0], CHIMENEA[1] + .48, CHIMENEA[2]]],
    [caja(.52, .88, .1), "#8F4A3A", [-W * .2, .52, D / 2 + .03]],
    [bola(.045), "#F0CB98", [-W * .2 + .16, .5, D / 2 + .1]],
    [caja(.68, .62, .08), "#C98B4A", [W * .22, .82, D / 2 + .01]],
    [caja(.08, .62, .74), "#C98B4A", [W / 2 + .01, .82, 0]],
  ];
  // El glaseado que escurre del techo, a los lados
  for (let i = 0; i < 6; i++) for (const a of [-1, 1])
    muro.push([bola(.14 + (i % 2) * .05), color, [a * (W / 2 + .17), H - .03 - (i % 2) * .07, -D / 2 + .05 + i * (D - .1) / 5]]);
  for (let i = 0; i < 5; i++)
    muro.push([caja(W / 5, .1, .44), i % 2 ? "#FFF1E4" : color, [-W / 2 + W / 10 + i * W / 5, H * .82, D / 2 + .2], [.22, 0, 0]]);
  for (const [g, c, [x, y, z] = [0, 0, 0]] of pay("#F0566A", 1.25))
    muro.push([g, c, [x, H + CUMBRE * .42 - z, D / 2 + .24 + y], [Math.PI / 2, 0, 0]]);
  grupo.add(pieza(masa, muro));

  const encendida = masa.luz("#FFC56B", 0), apagada = new T.Color("#4A3340"), tibia = new T.Color("#FFC56B");
  const vidrios = [malla(caja(.54, .48, .1), encendida, [W * .22, .82, D / 2 + .03]), malla(caja(.1, .48, .6), encendida, [W / 2 + .03, .82, 0])];
  grupo.add(...vidrios);

  const claro = masa.luz("#FBEDE6", .12), negro = masa.luz(HOLLIN, .1);
  const humo = Array.from({ length: BOCANADAS }, () => malla(bola(.24), claro));
  grupo.add(...humo);

  let luz = 0, quiero = 0, humea = false;
  return {
    grupo,
    poner(animo) {
      quiero = VENTANA[animo];
      humea = animo === "corre" || animo === "fallo";
      for (const h of humo) h.material = animo === "fallo" ? negro : claro;
    },
    mover(t, k) {
      luz += (quiero - luz) * k;
      encendida.emissiveIntensity = luz * .8;
      encendida.color.lerpColors(apagada, tibia, luz);
      humo.forEach((h, i) => {
        const u = (t / TARDA + i / BOCANADAS) % 1;
        h.visible = humea;
        h.position.set(CHIMENEA[0] + Math.sin(u * 5 + i) * .12 * u, CHIMENEA[1] + .6 + u * SUBE, CHIMENEA[2]);
        h.scale.setScalar(Math.max(.01, Math.sin(Math.PI * Math.min(1, u * 1.15 + .12)) * (.6 + u)));
      });
    },
    liberar() { liberar(grupo); for (const m of [encendida, claro, negro]) m.dispose(); },
  };
}

// La charola del barrio con su camino
export function crearSuelo(masa, w = 5.2, d = 4.8) {
  return pieza(masa, [
    [caja(w, .5, d, .2), "#A9714A", [0, -.27, 0]],
    [caja(w + .3, .3, d + .3, .2), "#6A4152", [0, -.55, 0]],
    [caja(w - .1, .06, 1.15, .3), "#E8C79A", [0, .0, 1.55]],
    [tubo(.09, .12, .6), "#8F5A2B", [2.05, .3, -.55]],
    [bola(.5), "#8DBF4A", [2.05, .95, -.55]],
    [bola(.34), "#A5CF62", [2.15, 1.38, -.5]],
    ...[[2.4, .9, -.2], [1.95, 1.05, -.04], [2.52, 1.15, -.55]].map(p => [bola(.075), "#F0566A", p]),
  ]);
}
