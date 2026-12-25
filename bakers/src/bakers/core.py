"""Núcleo compartido por el MCP y la CLI: lee archivos en local, llama a llama-swap con esquema
forzado, valida con Pydantic y deja una línea por llamada en el log JSONL."""
import json
import os
import time
import tomllib
from collections import defaultdict
from collections.abc import Callable
from datetime import datetime, timezone
from importlib.resources import files
from pathlib import Path

import httpx
from pydantic import BaseModel, ValidationError

from .schemas import (Dictamen, DictamenNube, Ficha, Glosa, Reformulacion, ReformulacionNube, RespuestaCitada, RespuestaLegal,
                      RespuestaLegalNube, Resumen, clasificacion)

# Esquemas de una sola llamada que leen todos los archivos juntos
UNA_LLAMADA: dict[str, type[BaseModel]] = {"resumen": Resumen, "ficha": Ficha, "respuesta": RespuestaCitada,
                                          "respuesta_legal": RespuestaLegal, "glosa": Glosa,
                                          "reformulacion": Reformulacion, "dictamen": Dictamen}

BAKERS: dict[str, dict] = tomllib.loads(files("bakers").joinpath("bakers.toml").read_text("utf-8"))
# Fija el perfil (`firefox:<carpeta>`) en la máquina: con dos, yt-dlp toma el último abierto y la cola usaría esa sesión
BAKERS["reel"]["navegador"] = os.environ.get("BAKERS_NAVEGADOR") or BAKERS["reel"]["navegador"]
LOG = Path.home() / ".bakers" / "log.jsonl"
# Filtro barato antes de mandar nada; el límite real lo pone llama-server (32k tokens) y su error se traduce abajo.
# Texto normal da ~3.5 caracteres por token, pero un lockfile con hashes da ~1.5 (medido el 2026-10-27).
MAX_CHARS = 90_000
MAX_BYTES = 20_000_000  # no leer un archivo enorme solo para rechazarlo después
INTENTOS = 2  # el primero más un reintento; después, error para que Claude decida
# Una respuesta útil cabe de sobra; sin tope, Bonsai se quedó en bucle 1,129 s y 16.7k tokens (2026-10-27)
MAX_SALIDA = 4096
# Un Baker con `nube` (ID de OpenRouter) va primero ahí si hay BAKERS_NUBE_KEY, y al modelo local si la nube falla. Sin la
# llave, o con `local`, todo sigue en Pixilate. El tope incluye lo que el modelo piensa antes de responder.
NUBE_URL = "https://openrouter.ai/api"
NUBE_MAX_SALIDA = 8000
NUBE_ESQUEMAS: dict[type[BaseModel], type[BaseModel]] = {
    RespuestaLegal: RespuestaLegalNube, Dictamen: DictamenNube, Reformulacion: ReformulacionNube}


class BakerError(Exception):
    """Falla que Claude o Remi pueden corregir (ruta, tope, esquema, conexión)."""


def _cliente(timeout: float) -> httpx.Client:
    try:
        url, key = os.environ["BAKERS_URL"], os.environ["BAKERS_API_KEY"]
    except KeyError as e:
        raise BakerError(f"Falta la variable de entorno {e.args[0]} (ver bakers/README.md)") from None
    return httpx.Client(base_url=url.rstrip("/"), headers={"Authorization": f"Bearer {key}"}, timeout=timeout)


def _nube(cfg: dict) -> tuple[httpx.Client, dict] | None:
    """(cliente, cfg) para el modelo de la nube del Baker, o None si no tiene o falta la llave."""
    key = os.environ.get("BAKERS_NUBE_KEY")
    if not cfg.get("nube") or not key:
        return None
    url = os.environ.get("BAKERS_NUBE_URL", NUBE_URL).rstrip("/")
    c = httpx.Client(base_url=url, headers={"Authorization": f"Bearer {key}"}, timeout=120)
    anthropic = cfg["nube"].startswith("anthropic/")
    return c, {**cfg, "modelo": cfg["nube"], "sistema": sistema(cfg, nube=True),
               "max_salida": cfg.get("nube_max_salida", NUBE_MAX_SALIDA),
               # Anthropic rechaza `temperature` con el pensamiento encendido; los demás proveedores deben aceptar todo
               # lo que se pide (el esquema). Siempre con retención cero: ningún proveedor guarda ni entrena con la
               # petición (Claude así solo está en Bedrock o Vertex, no con Anthropic directo). `nube_proveedor` fija uno.
               "temperatura": None if anthropic else cfg["temperatura"],
               "extra": {"usage": {"include": True},
                         "provider": {"zdr": True, "data_collection": "deny"}
                         | ({} if anthropic else {"require_parameters": True})
                         | ({"only": [cfg["nube_proveedor"]]} if cfg.get("nube_proveedor") else {})},
               "chat": url + "/v1/chat/completions"}


def sistema(cfg: dict, nube: bool = False) -> str:
    """El prompt de sistema con `{callar}` resuelto: un modelo de la nube obedece mejor que Bonsai y callaba de más."""
    if "callar" not in cfg:
        return cfg["sistema"]
    return cfg["sistema"].replace("{callar}", cfg.get("callar_nube", cfg["callar"]) if nube else cfg["callar"])


def leer(rutas: list[str]) -> list[tuple[Path, str]]:
    if not rutas:
        raise BakerError("Sin rutas: un Baker siempre lee archivos, nunca contenido pegado")
    textos = []
    for ruta in rutas:
        p = Path(ruta).expanduser()
        if not p.is_file():
            raise BakerError(f"No existe o no es archivo: {p}")
        if p.stat().st_size > MAX_BYTES:
            raise BakerError(f"Demasiado grande ({p.stat().st_size} bytes): {p}")
        crudo = p.read_bytes()
        if b"\0" in crudo:
            raise BakerError(f"Parece binario: {p}")
        textos.append((p, crudo.decode("utf-8", errors="replace")))
    return textos


def _tope(mensaje: str) -> str:
    if len(mensaje) > MAX_CHARS:
        raise BakerError(f"{len(mensaje)} caracteres pasan el tope de {MAX_CHARS}: parte la tarea en varias llamadas")
    return mensaje


def _cuerpo(cfg: dict, mensaje: str | list[dict], esquema: type[BaseModel], historial: list[dict] = ()) -> dict:
    """`mensaje` es texto o, para un modelo con visión, la lista de partes (texto e imágenes) de OpenAI.
    `historial` son los turnos previos (`role` y `content`) de un Baker multi-turno, entre sistema y mensaje."""
    cuerpo = {
        "model": cfg["modelo"],
        "max_tokens": cfg.get("max_salida", MAX_SALIDA),
        "messages": [{"role": "system", "content": sistema(cfg)}, *historial,
                     {"role": "user", "content": _tope(mensaje) if isinstance(mensaje, str) else mensaje}],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": esquema.__name__, "schema": esquema.model_json_schema()},
        },
        **cfg.get("extra", {}),
    }
    if cfg["temperatura"] is not None:
        cuerpo["temperature"] = cfg["temperatura"]
    return cuerpo


def _llamar(c: httpx.Client, cfg: dict, mensaje: str | list[dict], esquema: type[BaseModel], uso: dict,
            revisar: Callable[[BaseModel], None] = lambda _: None, historial: list[dict] = ()) -> BaseModel:
    cuerpo = _cuerpo(cfg, mensaje, esquema, historial)
    # Solo el chat puede ir por Wicker (prioridad); estado, descargas, embeddings y audio siguen en BAKERS_URL.
    chat = cfg.get("chat") or os.environ.get("BAKERS_CHAT_URL", "").rstrip("/") + "/v1/chat/completions"
    for _ in range(INTENTOS):
        try:
            r = c.post(chat, json=cuerpo)
        except httpx.HTTPError as e:
            raise BakerError(f"Sin conexión con llama-swap en {c.base_url}: {e!r}") from e
        if r.is_error and "no model id" in r.text:
            raise BakerError("Ningún modelo cabe ahora en Pixilate (marcha 'ninguna', probablemente un juego): "
                             "delega en Haiku o lee en la sesión")
        if r.is_error and "exceed_context_size_error" in r.text:
            err = r.json()["error"]
            raise BakerError(f"{err['n_prompt_tokens']} tokens pasan el contexto de {err['n_ctx']}: "
                             "parte la tarea en varias llamadas")
        if r.is_error:
            # El cuerpo va como nota (sale en el traceback), no en `str(e)`, que va al log
            e = BakerError(f"llama-swap respondió {r.status_code}")
            e.add_note(r.text[:500])
            raise e
        datos = r.json()
        uso["modelo"] = datos.get("model")
        uso["entrada"] += datos["usage"]["prompt_tokens"]
        uso["salida"] += datos["usage"]["completion_tokens"]
        uso["intentos"] += 1
        if (costo := datos["usage"].get("cost")) is not None:  # OpenRouter, en dólares
            uso["costo"] = round(uso.get("costo", 0) + costo, 6)
        # Reintentar no sirve: con temperatura baja el bucle se repite
        if datos["choices"][0].get("finish_reason") == "length":
            raise BakerError(f"El modelo llegó al tope de {cuerpo['max_tokens']} tokens sin cerrar la respuesta (bucle): "
                             "acota la tarea o pártela")
        # llama.cpp ignora en silencio palabras de JSON Schema que no soporta: se valida otra vez aquí
        try:
            obj = esquema.model_validate_json(datos["choices"][0]["message"]["content"])
            revisar(obj)
            return obj
        except ValidationError as e:
            # Campo y tipo de error, sin `str(e)`: trae pedazos de la salida del modelo y este mensaje va al log.
            error = "; ".join(f"{'.'.join(map(str, d['loc']))}: {d['type']}"
                              for d in e.errors(include_url=False, include_context=False, include_input=False))
        except ValueError as e:
            error = e
    raise BakerError(f"Respuesta fuera de esquema tras {INTENTOS} intentos: {error}")


def _mensaje(tarea: str, textos: list[tuple[Path, str]]) -> str:
    cuerpo = "\n\n".join(f"=== {p.name} ===\n{t}" for p, t in textos)
    return f"Task: {tarea}\n\n{cuerpo}"


def pedido(baker: str, tarea: str, textos: list[tuple[Path, str]]) -> dict:
    """El cuerpo que `bake` mandaría al modelo local, sin mandarlo ni registrarlo: para quien arma aquí y llama con otro
    turno (Doll detrás de Wicker). Solo Bakers de una llamada; la salida se valida con su esquema de `UNA_LLAMADA`."""
    cfg = BAKERS[baker]
    return _cuerpo(cfg, _mensaje(tarea, textos), UNA_LLAMADA[cfg["esquema"]])


def _una_llamada(c, cfg, tarea, textos, esquema, uso, local=False) -> dict:
    mensaje = _mensaje(tarea, textos)
    if not local and (nube := _nube(cfg)):
        n, cfg_nube = nube
        try:
            with n:
                return _llamar(n, cfg_nube, mensaje, NUBE_ESQUEMAS.get(esquema, esquema), uso).model_dump()
        except BakerError as e:
            # Sin saldo, caída, bucle o fuera de esquema: responde Pixilate. Queda en el log para verlo en `baker log`.
            uso["nube_error"] = str(e)[:300]
    return _llamar(c, cfg, mensaje, esquema, uso).model_dump()


def _clasificar(c, cfg, tarea, textos, categorias, uso) -> dict:
    if not categorias or len(set(categorias)) < 2:
        raise BakerError("El clasificador necesita al menos dos categorías distintas")
    esquema = clasificacion(list(dict.fromkeys(categorias)))
    items = [(p, n, linea.strip()) for p, t in textos for n, linea in enumerate(t.splitlines(), 1) if linea.strip()]
    if not items:
        raise BakerError("Los archivos no tienen líneas que clasificar")

    por_categoria: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for i in range(0, len(items), cfg["lote"]):
        trozo = items[i:i + cfg["lote"]]
        numerado = "\n".join(f"{k}: {texto}" for k, (_, _, texto) in enumerate(trozo, 1))
        mensaje = f"Task: {tarea}\nAllowed categories: {', '.join(categorias)}\n\n{numerado}"

        def revisar(obj, esperados=sorted(range(1, len(trozo) + 1))):
            if sorted(it.n for it in obj.items) != esperados:
                raise ValueError("faltan o sobran ítems en la respuesta")

        for it in _llamar(c, cfg, mensaje, esquema, uso, revisar).items:
            p, linea, _ = trozo[it.n - 1]
            por_categoria[it.categoria][str(p)].append(linea)

    return {
        "conteo": {cat: sum(map(len, arch.values())) for cat, arch in por_categoria.items()},
        "por_categoria": {cat: dict(arch) for cat, arch in por_categoria.items()},
    }


def bake(baker: str, tarea: str, rutas: list[str], categorias: list[str] | None = None, local: bool = False) -> dict:
    """`local`: aunque el Baker tenga `nube`, solo Pixilate (p. ej., si la tarea lleva un documento de quien consulta)."""
    if baker not in BAKERS:
        raise BakerError(f"No existe el Baker {baker!r}; hay: {', '.join(BAKERS)}")
    cfg = BAKERS[baker]
    if cfg["esquema"] in ("reel", "chat"):
        raise BakerError(f"{baker} no lee archivos de texto: tiene su propia herramienta (CLI: baker {baker})")
    uso = {"modelo": None, "entrada": 0, "salida": 0, "intentos": 0}
    inicio, error, res = time.monotonic(), None, None
    try:
        textos = leer(rutas)
        # tiempo largo: la primera llamada puede esperar a que llama-swap cargue el modelo desde disco
        with _cliente(timeout=600) as c:
            if cfg["esquema"] in UNA_LLAMADA:
                res = _una_llamada(c, cfg, tarea, textos, UNA_LLAMADA[cfg["esquema"]], uso, local)
            else:
                res = _clasificar(c, cfg, tarea, textos, categorias, uso)
        return res
    except Exception as e:
        error = str(e)
        raise
    finally:
        # Lo que Claude paga por la llamada (pedido + respuesta); contra `entrada` da la razón 5 a 1
        pedido = len(json.dumps([tarea, rutas, categorias], ensure_ascii=False))
        respuesta = len(json.dumps(res, ensure_ascii=False)) if res is not None else len(error or "")
        _registrar(baker=baker, archivos=len(rutas), segundos=round(time.monotonic() - inicio, 2),
                   ok=error is None, error=error, claude_chars=pedido + respuesta, **uso)


EMBEDDINGS = "embeddings"  # entrada de llama-swap.yaml: bge-m3 en CPU, no compite con Bonsai por la GPU
LOTE_EMBEDDINGS = 16


def embeber(textos: list[str]) -> list[list[float]]:
    """Un vector por texto, en el mismo orden. Los textos no van al log: solo cuántos y cuánto tardó."""
    inicio, error, vectores = time.monotonic(), None, []
    try:
        with _cliente(timeout=600) as c:  # la primera llamada puede esperar a que cargue el modelo
            for i in range(0, len(textos), LOTE_EMBEDDINGS):
                try:
                    r = c.post("/v1/embeddings", json={"model": EMBEDDINGS, "input": textos[i:i + LOTE_EMBEDDINGS]})
                except httpx.HTTPError as e:
                    raise BakerError(f"Sin conexión con llama-swap en {c.base_url}: {e!r}") from e
                if r.is_error:
                    e = BakerError(f"llama-swap respondió {r.status_code} al pedir embeddings")
                    e.add_note(r.text[:500])
                    raise e
                vectores += [d["embedding"] for d in sorted(r.json()["data"], key=lambda d: d["index"])]
        return vectores
    except Exception as e:
        error = str(e)
        raise
    finally:
        _registrar(baker=EMBEDDINGS, textos=len(textos), segundos=round(time.monotonic() - inicio, 2),
                   ok=error is None, error=error)


def _registrar(**campos) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    linea = {"ts": datetime.now(timezone.utc).isoformat(timespec="seconds"), **campos}
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(linea, ensure_ascii=False) + "\n")


def estado() -> dict:
    """Qué marcha eligió el vigilante, a qué modelo apunta cada Baker y qué está cargado."""
    with _cliente(timeout=10) as c:
        try:
            perfiles, corriendo = c.get("/api/profiles"), c.get("/running")
            perfiles.raise_for_status()
            corriendo.raise_for_status()
        except httpx.HTTPError as e:
            raise BakerError(f"Sin respuesta de llama-swap en {c.base_url}: {e!r}") from e
    activo = perfiles.json()["active"]
    pins = next((p["pins"] for p in perfiles.json()["profiles"] if p["id"] == activo), {})
    return {
        "marcha": activo,
        "bakers": {n: pins.get(cfg["modelo"], cfg["modelo"]) or None for n, cfg in BAKERS.items()},
        "cargados": [m["model"] for m in corriendo.json()["running"]],
    }


def resumen_log(desde: str | None = None) -> list[dict]:
    """Uso real por Baker y modelo, para comparar modelos sin montar Langfuse. `desde`: fecha ISO."""
    grupos: dict[tuple, list[dict]] = defaultdict(list)
    for linea in LOG.read_text("utf-8").splitlines() if LOG.exists() else []:
        r = json.loads(linea)
        if not desde or r["ts"] >= desde:
            grupos[(r["baker"], (r["modelo"] or "sin respuesta").rsplit("/", 1)[-1])].append(r)
    filas = []
    for (baker, modelo), rs in sorted(grupos.items()):
        seg = sorted(r["segundos"] for r in rs if r["ok"])
        filas.append({
            "baker": baker, "modelo": modelo, "llamadas": len(rs),
            "ok_%": round(100 * len(seg) / len(rs)),
            "reintentos": sum(r["intentos"] > 1 for r in rs),
            "seg_mediana": seg[len(seg) // 2] if seg else None,
            "seg_p90": seg[int(len(seg) * 0.9)] if seg else None,
            # Incluye leer el prompt y los pasos de `reel`: sirve para comparar, no es la velocidad del modelo
            "salida_tok_s": round(sum(r["salida"] for r in rs if r["ok"]) / sum(seg), 1) if seg else None,
        })
    return filas
