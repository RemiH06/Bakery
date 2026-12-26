"""Puente del panel a LinNeo (`35.LinNeo`), para su interior en Bakerland (`web/linneo.html`): conteos por sección,
especies al azar, la ficha de una y sus fotos.

El navegador solo habla con el panel (su CSP no lo deja salir) y el panel, con la API pública de LinNeo;
`BAKERS_LINNEO` cambia la URL. Las fotos pasan por la caché de miniaturas de LinNeo, solo las de Wikimedia Commons:
no es un proxy abierto.
"""
import json
import os
import random
import re
import threading
import time
from urllib import error, request
from urllib.parse import quote, unquote

from .core import BakerError

URL = "https://linneo.remlam.dev"
VIGENCIA = 24 * 3600  # s: los conteos solo cambian cuando se recargan los datos de LinNeo
REINTENTO = 60        # s entre intentos si LinNeo no contesta
MUESTRA = 9
MAX_FOTO = 4_000_000
ANCHOS = ("330", "500")  # de los que LinNeo ya guarda
FOTOS = ("image/jpeg", "image/png", "image/webp", "image/gif")
COMMONS = re.compile(r"https://upload\.wikimedia\.org/wikipedia/commons/([0-9a-f])/([0-9a-f]{2})/([^/?#]+)")
ARCHIVO = re.compile(r"([0-9a-f])/(\1[0-9a-f])/([^/\\\x00-\x1f\x7f]{1,240}\.(?:jpe?g|png|gif|webp))", re.I)
BINOMIO = re.compile(r"[A-Z][a-z-]+ (?:[x×] ?)?[a-z-]{2,}")  # «Aqu» o «Kazan», sin epíteto, traen fotos de otra cosa

# Peces: el backbone de GBIF no tiene clase para los óseos, sus órdenes cuelgan directo de Chordata
_PECES = {587: "Perciformes", 1153: "Cypriniformes", 708: "Siluriformes", 537: "Characiformes", 590: "Scorpaeniformes",
          547: "Cyprinodontiformes", 495: "Anguilliformes", 588: "Pleuronectiformes", 549: "Gadiformes",
          772: "Tetraodontiformes", 1308: "Ophidiiformes", 538: "Clupeiformes", 774: "Stomiiformes", 1305: "Lophiiformes",
          773: "Syngnathiformes", 1306: "Myctophiformes", 497: "Aulopiformes", 496: "Atheriniformes", 1313: "Salmoniformes",
          1068: "Osmeriformes", 498: "Beloniformes", 499: "Beryciformes", 1069: "Osteoglossiformes", 1165: "Gymnotiformes",
          1163: "Gobiesociformes", 1067: "Mugiliformes", 889: "Synbranchiformes", 1103: "Acipenseriformes",
          494: "Amiiformes", 1106: "Batrachoidiformes", 1162: "Elopiformes", 890: "Stephanoberyciformes",
          550: "Gasterosteiformes", 1104: "Albuliformes", 888: "Zeiformes", 548: "Esociformes", 1164: "Gonorynchiformes",
          1167: "Lepisosteiformes", 1166: "Lampriformes", 1307: "Notacanthiformes", 1311: "Polypteriformes",
          589: "Polymixiiformes", 1107: "Cetomimiformes", 1312: "Saccopharyngiformes", 1310: "Percopsiformes",
          1105: "Ateleopodiformes", 121: "Elasmobranchii", 120: "Holocephali", 11733052: "Coelacanthi",
          11500725: "Dipneusti", 119: "Myxini", 11881065: "Petromyzonti"}
CORDADOS = 44  # una sola consulta a sus hijos cuenta aves, mamíferos, reptiles, anfibios y peces

# id (el del modelo 3D) -> nombre, qué hay, grupo en latín y taxones de GBIF. En el orden del recorrido: la vuelta al anillo,
# la espiral de terrazas y, bajo tierra, la vuelta de regreso
SECCIONES = {
    "acuario": ("Acuario", "Peces", "Actinopterygii, Elasmobranchii y otros", _PECES),
    "herpetario": ("Herpetario", "Reptiles y anfibios", "Squamata, Testudines, Crocodylia, Amphibia",
                   {11592253: "Squamata", 11418114: "Testudines", 11493978: "Crocodylia", 131: "Amphibia"}),
    "sabana": ("Sabana", "Mamíferos", "Mammalia", {359: "Mammalia"}),
    "moluscos": ("Moluscos", "Caracoles, pulpos y bivalvos", "Mollusca", {52: "Mollusca"}),
    "cactario": ("Cactario", "Cactus", "Cactaceae", {2519: "Cactaceae"}),
    "botanico": ("Jardín botánico", "Plantas", "Plantae", {6: "Plantae"}),
    "insectario": ("Insectario", "Insectos y arácnidos", "Insecta, Arachnida", {216: "Insecta", 367: "Arachnida"}),
    "mariposario": ("Mariposario", "Mariposas y polillas", "Lepidoptera", {797: "Lepidoptera"}),
    "aviario": ("Aviario", "De colibríes a avestruces", "Aves", {212: "Aves"}),
    "orquidario": ("Orquidario", "Orquídeas", "Orchidaceae", {7689: "Orchidaceae"}),
    "hongos": ("Hongos", "Hongos y líquenes", "Fungi", {5: "Fungi"}),
    "hormiguero": ("Hormiguero", "Hormigas", "Formicidae", {4342: "Formicidae"}),
    "laboratorio": ("Laboratorio", "Bacterias", "Bacteria", {3: "Bacteria"}),
}
CAMPOS = {"especies": "species", "fotos": "images", "descritas": "descriptions", "sonidos": "sounds"}


class Ocupado(BakerError):
    """Wikimedia frenó a LinNeo: la misma foto suele salir unos segundos después."""


class _SinRedirigir(request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None  # llega como HTTPError con su 302


_ABRIR = request.build_opener(_SinRedirigir).open
_FILA = threading.BoundedSemaphore(3)  # fotos a la vez: nueve de golpe hacen que Wikimedia conteste 429
ESPERAS = (1.5, 4, 8)                  # s antes de volver a pedir una foto frenada


def _traer(ruta: str, tope: int, espera: float = 20) -> tuple[str, bytes]:
    """(tipo, contenido) de una ruta de LinNeo."""
    peticion = request.Request(os.environ.get("BAKERS_LINNEO", URL).rstrip("/") + ruta, headers={"User-Agent": "bakery-panel"})
    try:
        with _ABRIR(peticion, timeout=espera) as r:
            datos = r.read(tope + 1)
            tipo = r.headers.get_content_type()
    except error.HTTPError as err:
        # Cuando Wikimedia lo frena, LinNeo redirige al original; desde aquí se toparía con el mismo freno
        raise (Ocupado if err.code in (302, 429) else BakerError)(f"LinNeo respondió {err.code}") from None
    except OSError as err:  # URLError y los cortes a media respuesta
        raise BakerError(f"LinNeo no responde: {err}") from None
    if len(datos) > tope:
        raise BakerError("respuesta de LinNeo demasiado grande")
    return tipo, datos


def pedir(ruta: str) -> dict | list:
    try:
        return json.loads(_traer("/api" + ruta, 8_000_000)[1])
    except ValueError:
        raise BakerError("LinNeo mandó algo que no es JSON") from None


def _foto(url: str | None) -> str | None:
    """`a/ab/archivo` de una foto de Commons, o None si es de otro lado o no es una imagen de puntos."""
    m = COMMONS.fullmatch(url or "")
    ruta = f"{m[1]}/{m[2]}/{unquote(m[3])}" if m else ""
    return ruta if ARCHIVO.fullmatch(ruta) else None


# --- Conteos -----------------------------------------------------------------------------------------------------
_conteos: dict = {"cuando": 0.0, "secciones": {}, "total": None}
_contando = threading.Lock()


def _contar() -> None:
    """Llena los conteos de todas las secciones. Tarda unos segundos: corre aparte y la página los pide otra vez."""
    try:
        cordados = {c["key"]: c["flags"] for c in pedir(f"/taxon/{CORDADOS}?limit=120")["children"]}
        for sec, (*_, taxones) in SECCIONES.items():
            suma = dict.fromkeys(CAMPOS, 0)
            for clave in taxones:
                if clave in cordados:
                    datos = {k: cordados[clave].get(v) for k, v in CAMPOS.items()}
                else:
                    t = pedir(f"/taxon/{clave}/infographic")
                    datos = {"especies": t["species_count"], "fotos": t["images_count"],
                             "descritas": t["descriptions_count"], "sonidos": t["sounds_count"]}
                suma = {k: n + (datos[k] or 0) for k, n in suma.items()}
            _conteos["secciones"][sec] = suma
        _conteos["total"] = pedir("/stats")["total_species"]
        _conteos["cuando"] = time.time()
    except (BakerError, KeyError, TypeError) as err:
        print(f"[linneo] sin conteos: {err}", flush=True)
        _conteos["cuando"] = time.time() - VIGENCIA + REINTENTO  # se quedan los que haya
    finally:
        _contando.release()


def secciones() -> dict:
    """Las secciones con lo que ya se sabe; `listo` es falso mientras se cuentan las que faltan."""
    if time.time() - _conteos["cuando"] > VIGENCIA and _contando.acquire(blocking=False):
        threading.Thread(target=_contar, daemon=True).start()
    lista = [{"id": i, "nombre": n, "que": que, "latin": latin, "conteos": _conteos["secciones"].get(i)}
             for i, (n, que, latin, _) in SECCIONES.items()]
    return {"secciones": lista, "total": _conteos["total"], "listo": not _contando.locked()}


# --- Especies ----------------------------------------------------------------------------------------------------
def especies(seccion: str) -> dict:
    """Hasta nueve especies de la sección, al azar y con foto. Con varios taxones, de unos pocos de ellos."""
    if seccion not in SECCIONES:
        raise KeyError(seccion)
    taxones = list(SECCIONES[seccion][3])
    # Los primeros de la lista son los que más especies tienen: alcanza con repartir entre esos
    elegidos = random.sample(taxones[:6], min(3, len(taxones)))
    vistas: dict[int, dict] = {}
    for clave in elegidos:
        for e in pedir(f"/random/{clave}?n={20 if len(elegidos) < 3 else 10}"):
            foto = _foto(e.get("image"))
            if foto and BINOMIO.match(e.get("name") or ""):
                vistas[e["key"]] = {"clave": e["key"], "nombre": e["name"], "foto": foto}
    return {"especies": random.sample(list(vistas.values()), min(MUESTRA, len(vistas)))}


def _nombres(d: dict) -> list[str]:
    """Nombres comunes en español; si no hay, en inglés. Sin repetir y sin los que llegaron con caracteres rotos."""
    pares = list(zip(d.get("common_names") or [], d.get("common_names_languages") or []))
    for lengua in ("es", "en"):
        unos = {n.strip().casefold(): n.strip() for n, l in pares if l == lengua and n and n.isprintable() and "\ufffd" not in n}
        if unos:
            return list(unos.values())[:4]
    return []


def _limpio(texto: str) -> str:
    """Wikipedia deja espacios de ancho cero, dobles y antes de las comas donde quitó una referencia."""
    return re.sub(r"\s+(?=[.,;])", "", re.sub(r"[ \t\xa0]+", " ", re.sub(r"[\u200b-\u200d\ufeff]", "", texto))).strip()


def especie(clave: int) -> dict:
    """La ficha de una especie, solo con lo que muestra la cédula."""
    d = pedir(f"/species/{clave}")
    textos = d.get("descriptions") or []
    texto = next((t for l in ("es", "en") for t in textos if t.get("lang") == l and (t.get("text") or "").strip()), None)
    fotos = [f for m in d.get("media") or [] if m.get("type") == "image" and (f := _foto(m.get("url")))]
    linaje = {x["rank"]: x["name"] for x in d.get("lineage") or []}
    return {"clave": d["key"], "nombre": d["name"], "autor": d.get("authorship"), "nombres": _nombres(d),
            "familia": linaje.get("family"), "orden": linaje.get("order"), "estado": d.get("conservation_overall_code"),
            "paises": len({x.get("country") for x in d.get("distribution") or []}),
            "texto": _limpio(texto["text"]) if texto else None, "lengua": texto.get("lang") if texto else None,
            "fuente": texto.get("source") if texto else None, "foto": fotos[0] if fotos else None,
            "enlace": f"{URL}/species/{d['key']}"}


def foto(ruta: str, ancho: str) -> tuple[str, bytes]:
    """(tipo, imagen) de una miniatura de Commons, por la caché de LinNeo."""
    m = ARCHIVO.fullmatch(ruta)
    if not m or ancho not in ANCHOS:
        raise ValueError("foto inválida")
    archivo = quote(m[3], safe="")
    with _FILA:
        for espera in (*ESPERAS, None):
            try:
                tipo, datos = _traer(f"/img/commons/thumb/{m[1]}/{m[2]}/{archivo}/{ancho}px-{archivo}", MAX_FOTO, 40)
                break
            except Ocupado:
                if espera is None:
                    raise
                time.sleep(espera)
    if tipo not in FOTOS:
        raise BakerError("eso no es una foto")
    return tipo, datos


def atender(ruta: str, uno) -> tuple[int, dict | bytes, str]:
    """(código, cuerpo, tipo) de `/api/linneo/<ruta>`; `uno` saca un parámetro de la consulta."""
    json_ = "application/json"
    try:
        if ruta == "secciones":
            return 200, secciones(), json_
        if ruta == "especies":
            return 200, especies(uno("s") or ""), json_
        if ruta == "especie":
            clave = uno("clave") or ""
            if not re.fullmatch(r"[0-9]{1,12}", clave):
                return 400, {"error": "clave: un número"}, json_
            return 200, especie(int(clave)), json_
        if ruta == "foto":
            tipo, datos = foto(uno("f") or "", uno("w") or ANCHOS[0])
            return 200, datos, tipo
    except KeyError:
        return 404, {"error": "no existe esa sección"}, json_
    except ValueError as err:
        return 400, {"error": str(err)}, json_
    except BakerError as err:
        return 502, {"error": str(err)}, json_
    return 404, {"error": "no existe"}, json_
