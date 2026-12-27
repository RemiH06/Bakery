"""Puente del panel a Tabularium (`61.Tabularium`), para su interior en Bakerland (`web/archivo.html`): las áreas con sus
leyes, la búsqueda, el texto de un artículo con sus versiones y lo que cambió cada año.

El navegador solo habla con el panel, y el panel con el MCP de Tabularium, que vive en el tailnet: su dirección va en
`tabularium` de `agente.toml`, nunca en el repo. Aquí no se interpreta nada: el texto, la vigencia y la cita salen tal cual.
"""
import json
import re
import threading
import time
from datetime import date
from importlib.resources import files

import httpx

from .core import BakerError

VERSION = "2025-06-18"  # del protocolo MCP
INICIO = 2021           # el corpus empieza el 2021-01-01
RESULTADOS = 8
CAIDA = 8               # segundos sin volver a intentar tras quedarse sin conexión
SIN_CONEXION = "El panel no alcanza a Tabularium."
RECIENTE = 90           # días: un área con cambios más nuevos que esto tiene la luz prendida
MAX_UNIDADES = 40       # por documento y publicación: hay reglamentos nuevos con cientos
VIGENCIA = 3600         # s para el trimestre en curso; los que ya cerraron casi no cambian
VIGENCIA_CERRADO = 24 * 3600
ID_DOC = re.compile(r"[A-Z][A-Za-z0-9-]{1,60}", re.ASCII)

# id (el del modelo 3D y el de Tabularium) -> nombre, qué hay y preguntas de todos los días para no llegar con la mente en
# blanco. En el orden de la espiral, de abajo hacia arriba; la Constitución está en la torre del centro.
AREAS = {
    "laboral": ("Laboral", "Trabajo, seguro social y vivienda",
                ("Días de vacaciones", "Despido sin causa", "Pago del aguinaldo", "Descanso por maternidad")),
    "consumo": ("Consumo", "Compras, garantías y servicios financieros",
                ("Producto defectuoso", "Publicidad engañosa", "Cancelar una compra", "Comisiones del banco")),
    "salud": ("Salud", "Atención médica, medicamentos y sanidad",
              ("Consentimiento informado", "Donación de órganos", "Cuidados paliativos", "Venta de medicamentos con receta")),
    "civil": ("Civil", "Familia, contratos, herencias y registro",
              ("Divorcio en Jalisco", "Arrendamiento de casa habitación", "Pensión alimenticia", "Herencia sin testamento")),
    "penal": ("Penal", "Delitos y el proceso para juzgarlos",
              ("Presunción de inocencia", "Orden de aprehensión", "Derechos de la víctima", "Prisión preventiva")),
    "fiscal": ("Fiscal", "Impuestos, trámites del SAT y comercio exterior",
               ("Deducciones personales", "Tasa del IVA", "Régimen simplificado de confianza", "Devolución de saldo a favor")),
    "financiero": ("Financiero", "Bancos, bolsa y crédito",
                   ("Secreto bancario", "Beneficiarios de una cuenta", "Asesor en inversiones", "Información privilegiada")),
    "mercantil": ("Mercantil", "Comercio, sociedades y títulos de crédito",
                  ("Requisitos del pagaré", "Sociedad por acciones simplificada", "Concurso mercantil", "Asamblea de accionistas")),
    "intelectual": ("Intelectual", "Derecho de autor, marcas y patentes",
                    ("Registro de marca", "Duración del derecho de autor", "Qué se puede patentar", "Programas de computación")),
    "datos": ("Datos", "Datos personales en manos de particulares",
              ("Derechos ARCO", "Aviso de privacidad", "Datos personales sensibles", "Vulneración de seguridad")),
    "administrativo": ("Administrativo", "Trámites, movilidad y reglamentos municipales",
                       ("Licencia de construcción en Guadalajara", "Abrir un negocio en Zapopan", "Multas de tránsito en Jalisco", "Animales de compañía en Zapopan")),
    "constitucional": ("Constitución y derechos humanos", "La Constitución, el amparo y los tratados",
                       ("Artículo 1o. constitucional", "Artículo 4o. constitucional", "Educación en la Constitución", "Juicio de amparo")),
}
# [área, jurisdicción, tipo, id, nombre], de la base de Tabularium.
# shortcut: lista copiada a mano, su MCP no tiene cómo enumerar los documentos; quitarla cuando tenga una herramienta `indice`
DOCUMENTOS = [dict(zip(("area", "lugar", "tipo", "id", "nombre"), d))
              for d in json.loads(files("bakers").joinpath("tabularium.json").read_text("utf-8"))]
_AREA = {d["id"]: d["area"] for d in DOCUMENTOS}


class NoEsta(BakerError):
    """El archivo no tiene eso, o no lo tiene en esa fecha."""


# --- Hablar con el MCP ------------------------------------------------------------------------------------------
class _Mcp:
    """Cliente mínimo de MCP por HTTP: una sesión que se comparte y se vuelve a abrir si el servidor se reinició."""

    def __init__(self, url: str):
        self.url, self.http = url, httpx.Client(timeout=httpx.Timeout(45, connect=4), headers={
            "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": VERSION})
        self.sesion, self.num, self.caida, self.candado = None, 0, 0.0, threading.Lock()

    def _mandar(self, metodo: str, params: dict, sesion: str | None, aviso: bool = False) -> httpx.Response:
        with self.candado:
            self.num += 1
            num = self.num
        if time.time() - self.caida < CAIDA:  # las que esperaban turno no agotan cada una su tiempo
            raise BakerError(SIN_CONEXION)
        cuerpo = {"jsonrpc": "2.0", "method": metodo, "params": params, **({} if aviso else {"id": num})}
        try:
            return self.http.post(self.url, json=cuerpo, headers={"Mcp-Session-Id": sesion} if sesion else {})
        except (httpx.ConnectError, httpx.ConnectTimeout):
            self.caida = time.time()
            raise BakerError(SIN_CONEXION) from None
        except httpx.HTTPError as err:
            raise BakerError(f"Tabularium no responde: {type(err).__name__}") from None

    def _abrir(self, vieja: str | None) -> str | None:
        """La sesión de ahora. `vieja` es la que falló: si otro hilo ya la cambió, no se abre una más."""
        with _ABRIENDO:
            if self.sesion is None or self.sesion == vieja:
                r = self._mandar("initialize", {"protocolVersion": VERSION, "capabilities": {},
                                                "clientInfo": {"name": "bakery-panel", "version": "1"}}, None)
                _revisar(r)
                self.sesion = r.headers.get("mcp-session-id", "")
                self._mandar("notifications/initialized", {}, self.sesion, aviso=True)
            return self.sesion

    def llamar(self, herramienta: str, **args) -> dict | list:
        params = {"name": herramienta, "arguments": {k: v for k, v in args.items() if v not in (None, "")}}
        sesion = self._abrir(None) if self.sesion is None else self.sesion
        r = self._mandar("tools/call", params, sesion)
        if r.status_code in (400, 404):  # no conoce la sesión: se reinició
            r = self._mandar("tools/call", params, self._abrir(sesion))
        _revisar(r)
        res = _resultado(r)
        if res.get("isError"):
            raise NoEsta("No está en el archivo.")
        datos = res.get("structuredContent")
        if not isinstance(datos, dict):
            raise BakerError("Tabularium contestó sin datos")
        return datos["result"] if set(datos) == {"result"} else datos


def _revisar(r: httpx.Response) -> None:
    if r.status_code != 200:  # `tailscale serve` contesta 502 mientras el servicio arranca
        raise BakerError("Tabularium se está reiniciando: intenta en un minuto" if r.status_code in (502, 503, 504) else f"Tabularium respondió {r.status_code}")


def _resultado(r: httpx.Response) -> dict:
    """El `result` de una respuesta, que llega como JSON o como eventos (con avisos antes, a veces)."""
    if r.headers.get("content-type", "").startswith("text/event-stream"):
        lineas = [x[5:] for x in r.content.decode("utf-8").split("\n") if x.startswith("data:")]
    else:
        lineas = [r.content.decode("utf-8")]
    for x in reversed(lineas):
        try:
            d = json.loads(x)
        except ValueError:
            continue
        if "error" in d:
            raise BakerError(f"Tabularium: {d['error'].get('message', 'error')}"[:200])
        if isinstance(d.get("result"), dict):
            return d["result"]
    raise BakerError("Tabularium mandó algo que no se entiende")


_ABRIENDO = threading.Lock()
_mcp: _Mcp | None = None


def _llamar(url: str, herramienta: str, **args):
    global _mcp
    if not url:
        raise BakerError("falta `tabularium` en agente.toml")
    with _ABRIENDO:  # uno para todos: si cada petición crea el suyo, ninguna sabe que las otras no pudieron conectarse
        if _mcp is None or _mcp.url != url:
            _mcp = _Mcp(url)
        mcp = _mcp
    return mcp.llamar(herramienta, **args)


# --- Lo que cambió ----------------------------------------------------------------------------------------------
_trimestres: dict[tuple[int, int], tuple[float, list]] = {}
_leyendo = threading.Lock()


def _trimestre(url: str, anio: int, n: int) -> list[dict]:
    """Las publicaciones de un trimestre, resumidas: con los diferenciales completos son varios MB."""
    hoy = date.today()
    en_curso = (anio, n) == (hoy.year, (hoy.month - 1) // 3)
    with _leyendo:  # una a la vez: es lo más pesado que se le pide a la Pi
        cuando, guardado = _trimestres.get((anio, n), (0.0, []))
        if cuando and time.time() - cuando < (VIGENCIA if en_curso else VIGENCIA_CERRADO):
            return guardado
        hasta = date(anio + (n == 3), (n * 3 + 3) % 12 + 1, 1).toordinal() - 1
        notas = _llamar(url, "novellae", desde=date(anio, n * 3 + 1, 1).isoformat(), hasta=date.fromordinal(hasta).isoformat())
        _trimestres[anio, n] = (time.time(), [_publicacion(x) for x in notas])
        return _trimestres[anio, n][1]


def _publicacion(x: dict) -> dict:
    docs = []
    for d in x.get("documentos") or []:
        cambios = d.get("cambios") or []
        docs.append({"id": d["documento"], "nombre": d.get("nombre"), "area": _AREA.get(d["documento"]), "nuevo": bool(d.get("nuevo")), "cuantos": len(cambios),
                     "unidades": [{"unidad": c["unidad"], "efecto": c.get("efecto"), "generado": bool(c.get("efecto_generado")),
                                   "desde": (c.get("cita") or {}).get("vigente_desde")} for c in cambios[:MAX_UNIDADES]]})
    return {"fecha": x["publicado"], "diario": x.get("diario"), "titulo": x.get("titulo"), "vigor": x.get("entrada_en_vigor"),
            "pendiente": bool(x.get("pendiente")), "fuente": x.get("fuente_url"), "documentos": docs}


def cambios(url: str, anio: int) -> dict:
    """Lo publicado en un año, de lo más nuevo a lo más viejo."""
    hoy = date.today()
    if not INICIO <= anio <= hoy.year:
        raise ValueError(f"año: de {INICIO} a {hoy.year}")
    ultimo = (hoy.month - 1) // 3 if anio == hoy.year else 3
    return {"anio": anio, "publicaciones": [p for n in range(ultimo, -1, -1) for p in _trimestre(url, anio, n)]}


def _ultimos(url: str) -> list[dict] | None:
    """Las publicaciones de este trimestre y el anterior, o None mientras se leen (tarda unos segundos: corre aparte)."""
    hoy = date.today()
    n = (hoy.month - 1) // 3
    dos = [(hoy.year, n), (hoy.year, n - 1) if n else (hoy.year - 1, 3)]
    if any(time.time() - _trimestres.get(t, (0.0,))[0] > VIGENCIA_CERRADO for t in dos) and not _leyendo.locked():
        def leer():
            try:
                for t in dos:
                    _trimestre(url, *t)
            except BakerError as err:
                print(f"[tabularium] sin cambios recientes: {err}", flush=True)
        threading.Thread(target=leer, daemon=True).start()
    return [p for t in dos for p in _trimestres[t][1]] if all(t in _trimestres for t in dos) else None


# --- Lo que pide la página --------------------------------------------------------------------------------------
def salas(url: str) -> dict:
    """Las áreas con sus documentos y lo último que cambió; `listo` es falso mientras se leen los cambios."""
    recientes, limite = _ultimos(url), date.fromordinal(date.today().toordinal() - RECIENTE).isoformat()
    lista = []
    for i, (nombre, que, preguntas) in AREAS.items():
        suyas = [p for p in recientes or [] if any(d["area"] == i for d in p["documentos"])]
        lista.append({"id": i, "nombre": nombre, "que": que, "preguntas": preguntas,
                      "documentos": [{k: d[k] for k in ("id", "nombre", "lugar", "tipo")} for d in DOCUMENTOS if d["area"] == i],
                      "ultimos": [{**p, "documentos": [d for d in p["documentos"] if d["area"] == i]} for p in suyas[:4]],
                      "reciente": any(p["fecha"] >= limite for p in suyas)})
    return {"salas": lista, "anios": list(range(INICIO, date.today().year + 1)), "listo": recientes is not None}


def _dia(texto: str | None) -> str | None:
    if not texto:
        return None
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", texto, re.ASCII) or date.fromisoformat(texto).year < INICIO:
        raise ValueError(f"fecha: AAAA-MM-DD, desde {INICIO}")
    return texto


def _pedido(doc: str | None, unidad: str | None) -> tuple[str, str]:
    doc, unidad = (doc or "").strip(), (unidad or "").strip()
    if not ID_DOC.fullmatch(doc) or not 0 < len(unidad) <= 160 or not unidad.isprintable():
        raise ValueError("falta el documento o el artículo")
    return doc, unidad


def buscar(url: str, consulta: str | None, area: str | None, fecha: str | None) -> dict:
    consulta = " ".join((consulta or "").split())[:300]
    if len(consulta) < 2:
        raise ValueError("escribe qué buscas")
    if area and area not in AREAS:
        raise ValueError("no existe esa área")
    hallados = _llamar(url, "buscar", consulta=consulta, area=area, fecha=_dia(fecha), limite=RESULTADOS)
    return {"resultados": [{"doc": r["documento"], "nombre": r["nombre_documento"], "unidad": r["unidad"], "tipo": r["tipo"],
                            "area": _AREA.get(r["documento"]), "lugar": r["cita"]["jurisdiccion"], "jerarquia": r.get("jerarquia"),
                            "fragmento": r["fragmento"], "desde": r["cita"]["vigente_desde"]} for r in hallados]}


def _version(d: dict) -> dict:
    c = d["cita"]
    return {"texto": d.get("texto"), "desde": c["vigente_desde"], "hasta": c["vigente_hasta"], "cita": c["texto"], "fuente": c["fuente_url"]}


def articulo(url: str, doc: str | None, unidad: str | None, fecha: str | None) -> dict:
    """El texto vigente en la fecha (hoy si se omite). Si está en transición, `hueco` dice por qué y van los de los lados."""
    doc, unidad = _pedido(doc, unidad)
    try:
        d = _llamar(url, "articulo", documento=doc, unidad=unidad, fecha=_dia(fecha))
    except NoEsta:
        raise NoEsta(f"{unidad} de {doc} no está en el archivo" + (f" al {fecha}." if fecha else ".")) from None
    if d.get("sin_texto_vigente"):
        lados = {k: {**_version(d[k]), "texto": d[k]["texto"]} for k in ("anterior", "siguiente") if d.get(k)}
        return {"doc": d["documento"], "unidad": d["unidad"], "area": _AREA.get(d["documento"]), "hueco": d["explicacion"], **lados}
    return {"doc": d["documento"], "nombre": d["nombre_documento"], "unidad": d["unidad"], "tipo": d["tipo"], "jerarquia": d.get("jerarquia"),
            "area": _AREA.get(d["documento"]), "notas": d.get("notas"), **_version(d),
            "relacionadas": [{"relacion": r["relacion"], "doc": r["documento"], "unidad": r["unidad"]} for r in (d.get("relacionadas") or [])[:12]]}


def versiones(url: str, doc: str | None, unidad: str | None) -> dict:
    doc, unidad = _pedido(doc, unidad)
    return {"versiones": [_version(v) for v in _llamar(url, "versiones", documento=doc, unidad=unidad)][::-1]}


def atender(ruta: str, uno, url: str) -> tuple[int, dict]:
    """(código, cuerpo) de `/api/tabularium/<ruta>`; `uno` saca un parámetro de la consulta."""
    try:
        if ruta == "salas":
            return 200, salas(url)
        if ruta == "buscar":
            return 200, buscar(url, uno("q"), uno("area"), uno("fecha"))
        if ruta == "articulo":
            return 200, articulo(url, uno("doc"), uno("unidad"), uno("fecha"))
        if ruta == "versiones":
            return 200, versiones(url, uno("doc"), uno("unidad"))
        if ruta == "cambios":
            return 200, cambios(url, int(uno("anio") or 0))
    except NoEsta as err:
        return 404, {"error": str(err)}
    except BakerError as err:
        return 502, {"error": str(err)}
    except ValueError as err:
        return 400, {"error": str(err)}
    except (KeyError, TypeError) as err:  # cambió la forma de las respuestas de Tabularium
        return 502, {"error": f"Tabularium contestó algo distinto de lo esperado ({err})"}
    return 404, {"error": "no existe"}
