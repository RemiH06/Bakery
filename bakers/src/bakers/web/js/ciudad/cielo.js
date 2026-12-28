// Qué hay en el cielo de Bakerland a cada hora: todo sale de la fecha, sin preguntarle a nadie. Las fórmulas son las cortas de Meeus:
// la luna queda a menos de un grado de donde está, y aquí mide dos. Un vector es [x, y, z] de la ciudad: x al norte, y al poniente, z arriba.
const { sin, cos, tan, atan2, asin, hypot, PI } = Math, G = PI / 180, LAT = 20.72 * G, LON = -103.39;  // Zapopan
const OBLICUA = 23.439 * G;
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], entre = (x, a, b) => Math.min(b, Math.max(a, x));

const ANOCHECE = [18.5, 19.5], AMANECE = [6, 7];
// De 0 (de día) a 1 (de noche), con la hora del reloj de quien mira
export function noche(fecha) {
  const h = fecha.getHours() + fecha.getMinutes() / 60, va = ([a, b]) => entre((h - a) / (b - a), 0, 1);
  return h > 12 ? va(ANOCHECE) : 1 - va(AMANECE);
}

const dias = (fecha) => fecha / 864e5 - 10957.5;                                      // desde el 1 de enero de 2000 a mediodía
export const giro = (fecha) => (280.46061837 + 360.98564736629 * dias(fecha) + LON) * G;  // cuánto lleva girado el cielo (hora sideral)

// De ascensión recta y declinación a dónde se ve desde aquí
export function mirar(ra, dec, st) {
  const h = st - ra;
  return [sin(dec) * cos(LAT) - cos(dec) * cos(h) * sin(LAT), cos(dec) * sin(h), sin(dec) * sin(LAT) + cos(dec) * cos(h) * cos(LAT)];
}
const ecuador = (lon, lat) => [atan2(sin(lon) * cos(OBLICUA) - tan(lat) * sin(OBLICUA), cos(lon)), asin(sin(lat) * cos(OBLICUA) + cos(lat) * sin(OBLICUA) * sin(lon))];

// `luna` y `sol`: hacia dónde están. `luz` y `norte`: de qué lado le pega el sol a la luna y hacia dónde queda su polo, vistos de frente (derecha, arriba y hacia quien mira)
export function cielo(fecha) {
  const d = dias(fecha), st = giro(fecha), g = (357.529 + .98560028 * d) * G, medio = (280.459 + .98564736 * d) * G;
  const L = (218.316 + 13.176396 * d) * G, M = (134.963 + 13.064993 * d) * G, F = (93.272 + 13.229350 * d) * G, D = L - medio;
  const lon = L + (6.289 * sin(M) + 1.274 * sin(2 * D - M) + .658 * sin(2 * D) + .214 * sin(2 * M) - .186 * sin(g) - .114 * sin(2 * F)) * G;
  const lat = (5.128 * sin(F) + .281 * sin(M + F) + .278 * sin(M - F)) * G;
  const luna = mirar(...ecuador(lon, lat), st), sol = mirar(...ecuador(medio + (1.915 * sin(g) + .020 * sin(2 * g)) * G, 0), st);
  const [x, y, z] = luna, r = hypot(x, y) || 1, derecha = [y / r, -x / r, 0], arriba = [-x * z / r, -y * z / r, r], polo = [cos(LAT), 0, sin(LAT)];
  const nx = punto(polo, derecha), ny = punto(polo, arriba), n = hypot(nx, ny) || 1;
  return { luna, sol, luz: [punto(sol, derecha), punto(sol, arriba), -punto(sol, luna)], norte: [nx / n, ny / n], llena: (1 - punto(sol, luna)) / 2 };
}
