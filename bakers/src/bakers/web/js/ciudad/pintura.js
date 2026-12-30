// La pintura de Bakerland: cada capa es una hoja de acuarela de 2048 x 2048 (`modelos/capas/`, en AVIF o WebP) y cada vértice sabe de qué parte de cuál toma su color.
import * as T from "../../vendor/three-r186/three.module.min.js";

const LADO = 2048;
const chica = () => Math.min(screen.width, screen.height) < 700;  // un teléfono: a la mitad se ve igual y ocupa la cuarta parte de la memoria

// Empieza a bajarlas; `subir(render)` las pone en la gráfica cuando ya hay lienzo
// `grano`: el del papel, que se repite; una sala se ve de tan cerca que sin él la pintura se vería borrosa
export function cargarPintura({ capas, media = [.5, .5, .5], grano }) {
  const lado = chica() ? LADO / 2 : LADO, abre = { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(lado < LADO && { resizeWidth: lado, resizeHeight: lado, resizeQuality: "high" }) };
  const hojas = capas.map(async (n) => { const r = await fetch(`/web/modelos/capas/${n}`); if (!r.ok) throw new Error(`${n}: ${r.status}`); return createImageBitmap(await r.blob(), abre); });
  const uPintura = { value: null }, uGrano = { value: null }, papel = grano && fetch(`/web/modelos/capas/${grano}`).then(r => r.blob()).then(createImageBitmap);
  async function subir(render) {
    if (papel) { const t = uGrano.value = new T.Texture(await papel); t.wrapS = t.wrapT = T.RepeatWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.needsUpdate = true; }
    const gl = render.getContext(), t = gl.createTexture(), A = gl.TEXTURE_2D_ARRAY, fina = gl.getExtension("EXT_texture_filter_anisotropic");
    const listo = () => { gl.bindTexture(A, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); };
    listo(); gl.texStorage3D(A, Math.log2(lado) + 1, gl.RGBA8, lado, lado, hojas.length);
    gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); if (fina) gl.texParameterf(A, fina.TEXTURE_MAX_ANISOTROPY_EXT, 1);
    render.resetState();
    for (let i = 0; i < hojas.length; i++) { const h = await hojas[i]; listo(); gl.texSubImage3D(A, 0, 0, 0, i, lado, lado, 1, gl.RGBA, gl.UNSIGNED_BYTE, h); h.close(); render.resetState(); }
    listo(); gl.generateMipmap(A); render.resetState();
    uPintura.value = Object.assign(new T.ExternalTexture(t), { isDataArrayTexture: true });
  }
  return { uPintura, uGrano, media, subir };
}
