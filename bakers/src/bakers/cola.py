"""Cola de descargas del Baker `reel`: bajar despacio de Instagram y analizar después, sin volver a tocarlo.

Instagram marcó la cuenta por actividad automatizada tras ~11 descargas seguidas (2026-10-27). Por eso
la descarga va aparte: una a la vez, con pausas al azar, tope diario, horario de persona despierta y,
ante el primer bloqueo, 2 a 3 horas sin tocarlo. Todo el estado vive en `cola.json`: si el proceso
muere o la laptop se apaga, al volver a correr retoma donde iba, pausa pendiente incluida.

YouTube, TikTok y Facebook (`reel.SITIOS`) se bajan sin sesión y llevan su propio ritmo, cada uno por su lado: ni
gastan el tope de Instagram ni se detienen con sus pausas, y al revés.
"""
import json
import os
import random
import re
import shutil
import statistics
import threading
import time
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

import httpx

from . import agente, clases, core, reel
from .core import BakerError

COLA = Path.home() / ".bakers" / "cola"  # fuera del repo: son los enlaces de Remi
ESTADO = COLA / "cola.json"
ERRORES = COLA / "errores.jsonl"
# Avisos al teléfono: el archivo de ntfy del agente de la máquina (NTFY_URL y NTFY_TOKEN, ver ntfy-setup.sh). Sin él, nada
NTFY = Path(os.environ.get("BAKERS_NTFY") or Path.home() / ".bakers" / "agente.ntfy")
TOPE = (15, 19)           # descargas por día, sorteadas cada día: un total fijo es otro patrón. Desde el 2026-12-24 con la cuenta nueva (10 el 23); con 24 fijas suspendieron la desechable anterior a los 18 días (2026-12-21); con 35 duró dos días (2026-12-06); con 100 (2026-11-11) y con 30 en ráfaga (2026-12-02) cerró la sesión
HORAS = range(8, 24)      # solo baja de 8:00 a 23:59, como alguien despierto; con ENTRE caben ~19
ENTRE = (2400, 3600)      # segundos entre descargas: el ritmo por hora es lo que delata; 19 llenan la ventana
BLOQUEO = (7200, 10800)   # segundos tras un error de Instagram
FRENO = 2                 # bloqueos seguidos de Instagram que la detienen hasta `reanudar`: insistir es otra señal
DETENIDA = 30             # días de la pausa del freno; en la práctica, hasta que Remi reanude
ENTRE_OTROS = (60, 180)   # segundos entre descargas de un mismo sitio sin sesión: no hay cuenta que cuidar, sí la IP
TAREAS = ("bajar", "analizar")  # lo que se puede pausar por separado (`pausar`)
REVISAR = 300             # segundos a lo más dormido: un enlace de otro sitio no espera la pausa de Instagram
PAUSADA = 60              # segundos entre revisiones de si ya se puede continuar
DESACORTAR = 8            # segundos en total para resolver los enlaces cortos de un texto
RED = 300                 # sin red (p. ej. al despertar de la suspensión): reintenta sin contar
STRIKES = 3               # un enlace que da "bloqueo" 3 veces es privado o borrado, no la cuenta
REINTENTOS = 2            # turnos al día para enlaces que ya fallaron: con reels nuevos a diario, si no, nunca les toca
LOTE = 1                  # reels por llamada a `reel.reel` en `analizar`: con uno, un juego espera a lo más un reel
MIN_LIBRE = 30            # GB libres en el disco de ~/.bakers para que `analizar` corra
VIGILAR = 5               # segundos entre revisiones mientras `analizar` trabaja, como el vigilante

# yt-dlp no distingue "rate-limit" de "login required" en un post privado: por eso los STRIKES
_BLOQUEO = ("http error 400", "http error 401", "http error 403", "http error 429", "rate-limit", "rate limit",
            "login", "checkpoint", "challenge", "please wait a few minutes",
            # Instagram contesta una página vacía o de login en vez de JSON (2026-10-28: 283 seguidos)
            "failed to parse json", "expecting value",
            # gallery-dl: "HttpError: '429 Too Many Requests'", "AuthorizationError"
            "too many requests", "unauthorized", "forbidden", "authorizationerror",
            # gallery-dl con la sesión cerrada (2026-11-11)
            "redirect to home page",
            # YouTube y TikTok a una IP que pide demasiado
            "not a bot", "ip address is blocked")
# Instagram manda a estas páginas en vez del reel (2026-12-23); yt-dlp dice "Unsupported URL", que parecería enlace roto
_CUENTA = ("instagram.com/accounts/suspended", "instagram.com/accounts/disabled")
_RED = ("getaddrinfo", "timed out", "errno 11001", "connection reset", "connection refused",
        "connection aborted", "network is unreachable", "no route to host")
# Fallas de la infraestructura, no del reel: desatendido, contarlas vaciaría la cola a fallidos en dos pasadas
_CAIDA = ("sin conexión", "sin respuesta", "respondió 5", "ningún modelo cabe", "vram libre", "en el path",
          "interrumpido")


def _ahora() -> datetime:
    return datetime.now().astimezone()


def _dormir_hasta(t: datetime) -> None:
    # Por reloj de pared y en trozos: si la laptop se suspende, al despertar ya no espera el tiempo dormido
    while (falta := (t - _ahora()).total_seconds()) > 0:
        time.sleep(min(falta, 60))


def _leer() -> dict:
    if not ESTADO.is_file():
        return {"items": {}, "pausa_hasta": None, "motivo": None, "dia": None, "bajados_hoy": 0}
    return json.loads(ESTADO.read_text("utf-8"))


def _guardar(e: dict) -> None:
    COLA.mkdir(parents=True, exist_ok=True)
    tmp = ESTADO.with_suffix(".tmp")
    tmp.write_text(json.dumps(e, ensure_ascii=False, indent=1), "utf-8")
    for _ in range(10):  # en Windows, reemplazar falla si `cola estado` lo tiene abierto en ese instante
        try:
            return tmp.replace(ESTADO)
        except PermissionError:
            time.sleep(0.2)
    tmp.replace(ESTADO)


def _cambiar(fn) -> dict:
    """Lee, aplica y guarda de inmediato: `agregar` (también desde el panel) o `analizar` pueden correr mientras
    `bajar` espera. El candado `estado.lock` evita que dos procesos lean lo mismo y uno pise el cambio del otro."""
    COLA.mkdir(parents=True, exist_ok=True)
    with open(COLA / "estado.lock", "a+") as f:
        f.seek(0)
        if os.name == "nt":
            import msvcrt
            while True:  # LK_LOCK solo reintenta 10 s y luego truena
                try:
                    msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
                    break
                except OSError:
                    continue
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
        try:
            e = _leer()
            fn(e)
            _guardar(e)
        finally:
            if os.name == "nt":
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
    return e


@contextmanager
def _candado(cual: str = "bajar"):
    """Dos `bajar` a la vez duplicarían el ritmo contra Instagram y dos `analizar` harían cada nota doble.
    El candado se suelta solo si el proceso muere."""
    COLA.mkdir(parents=True, exist_ok=True)
    f = open(COLA / f"{cual}.lock", "a+")
    try:
        f.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        raise BakerError(f"Ya hay un `baker cola {cual}` corriendo") from None
    try:
        yield
    finally:
        f.close()


def _pausada(tarea: str) -> bool:
    try:
        return tarea in _leer().get("pausadas", {})
    except OSError:  # en Windows, justo mientras otro proceso reemplaza el archivo: se ve en la siguiente revisión
        return False


def pausar(tarea: str, si: bool = True) -> dict:
    """Pausa (o continúa) `bajar` o `analizar` hasta nuevo aviso, aunque el proceso se reinicie. Es aparte de las
    pausas de cada sitio: continuar no quita el freno de Instagram, eso es `reanudar`."""
    if tarea not in TAREAS:
        raise BakerError(f"tarea desconocida: {tarea!r}")

    def fn(e: dict) -> None:
        p = e.setdefault("pausadas", {})
        if si:
            p.setdefault(tarea, _ahora().isoformat(timespec="seconds"))
        else:
            p.pop(tarea, None)

    return {"pausadas": _cambiar(fn)["pausadas"]}


def _tipo(error: str) -> str:
    bajo = error.lower()
    if any(p in bajo for p in _CUENTA):
        return "cuenta"
    if any(p in bajo for p in _RED):
        return "red"
    return "bloqueo" if any(p in bajo for p in _BLOQUEO) else "enlace"


def agregar(archivo: str) -> dict:
    """Un enlace por renglón; lo escrito antes del enlace ("Osiris: https://...") se guarda como etiqueta
    y el último encabezado ("# Política") como sección: es la clasificación que Remi ya hizo a mano."""
    ruta = Path(archivo).expanduser()
    if not ruta.is_file():
        raise BakerError(f"No existe {ruta}")
    return agregar_texto(ruta.read_text("utf-8"))


def agregar_texto(texto: str, seccion: str | None = None) -> dict:
    """Lo mismo que `agregar`, con el texto pegado (el panel). `seccion` vale hasta el primer encabezado."""
    cuenta = {"agregados": 0, "repetidos": 0, "ya_bajados": 0, "sin_enlace": 0}
    # Fuera del candado, porque sale a la red; pegar muchos cortos no detiene el panel más de unos segundos
    limite, largos = time.monotonic() + DESACORTAR, {}
    for u in re.findall(r"https?://\S+", texto):
        if u not in largos and time.monotonic() < limite:
            largos[u] = reel.desacortar(u)

    def fn(e: dict) -> None:
        nonlocal seccion
        cortos = {i["corto"] for i in e["items"].values() if i.get("corto")}
        for linea in texto.splitlines():
            if linea.startswith("#"):
                seccion = linea.strip("# ").strip() or None
                continue
            m = re.search(r"https?://\S+", linea)
            if not m:
                cuenta["sin_enlace"] += bool(linea.strip())
                continue
            largo = largos.get(m[0], m[0])
            cod = reel.codigo(largo)
            # Sin el ?stkn=... de rastreo; el tipo (reel o post) se conserva porque yt-dlp los trata distinto
            url = (f"https://www.instagram.com/{'p' if '/p/' in largo else 'reel'}/{cod}/"
                   if cod and not reel.sitio(largo) else largo)
            clave = cod or url
            corto = reel.codigo(m[0]) if largo != m[0] else None
            # Antes, los de otros sitios iban por su URL completa y los cortos por su propio código
            if cortos & {clave, corto} or any(x in e["items"] for x in (clave, m[0], corto)):
                cuenta["repetidos"] += 1
            elif cod and reel.bajado(cod):
                cuenta["ya_bajados"] += 1
            else:
                e["items"][clave] = {"url": url, "etiqueta": linea[:m.start()].strip(" :-") or None,
                                     "seccion": seccion, "estado": "pendiente", "intentos": 0,
                                     "enviado": _ahora().isoformat(timespec="seconds")}
                if corto:
                    e["items"][clave]["corto"] = corto  # si al reenviarlo no se resuelve, sigue siendo repetido
                    cortos.add(corto)
                cuenta["agregados"] += 1

    e = _cambiar(fn)
    return {**cuenta, "en_cola": sum(i["estado"] == "pendiente" for i in e["items"].values())}


def _ventana(e: dict, tope: int | None) -> datetime | None:
    """Cuándo se puede bajar el siguiente, o None si ya. Fuera de horario o con el tope lleno, mañana o hoy a las 9.
    Sin `tope` (el de `--tope`), el del día, sorteado en TOPE al cambiar de día."""
    ahora = _ahora()
    if e["pausa_hasta"] and datetime.fromisoformat(e["pausa_hasta"]) > ahora:
        return datetime.fromisoformat(e["pausa_hasta"])
    if e["dia"] != ahora.date().isoformat():
        e["dia"], e["bajados_hoy"] = ahora.date().isoformat(), 0
        e.pop("tope_hoy", None)
    if "tope_hoy" not in e:
        e["tope_hoy"] = random.randint(*TOPE)
    tope = tope or e["tope_hoy"]
    if ahora.hour in HORAS and e["bajados_hoy"] < tope:
        return None
    dia = ahora.date() + timedelta(days=ahora.hour >= HORAS.start)
    inicio = datetime(dia.year, dia.month, dia.day, HORAS.start, tzinfo=ahora.tzinfo)
    e["pausa_hasta"] = (inicio + timedelta(seconds=random.uniform(0, 1800))).isoformat(timespec="seconds")
    e["motivo"] = "tope del día" if e["bajados_hoy"] >= tope else "fuera de horario"
    return datetime.fromisoformat(e["pausa_hasta"])


def _pausa(e: dict, segundos: float, motivo: str, sitio: str | None = None) -> None:
    """Pausa de un sitio de `reel.SITIOS`, o la de Instagram (y de lo que no está ahí) sin `sitio`."""
    donde = e.setdefault("sitios", {}).setdefault(sitio, {}) if sitio else e
    donde["pausa_hasta"] = (_ahora() + timedelta(seconds=segundos)).isoformat(timespec="seconds")
    donde["motivo"] = motivo


def _reintento(e: dict, tope: int | None, libres: list[str]) -> str | None:
    """El enlace de Instagram más viejo que ya falló, si le toca uno de los REINTENTOS del día. Van repartidos entre
    descargas buenas y nunca tras un bloqueo: si falla, es el enlace y no la cuenta, y `bajar` no lo cuenta al freno."""
    r = e.get("reintento")
    if not r or r["dia"] != e["dia"]:
        r = {"dia": e["dia"], "van": 0, "desde": 0}
    e["reintento"] = r = {**r, "clave": None}
    tope = tope or e.get("tope_hoy") or TOPE[0]
    if (r["van"] >= REINTENTOS or e.get("bloqueos_seguidos")
            or e["bajados_hoy"] - r["desde"] < max(1, tope // (REINTENTOS + 1))):
        return None
    clave = next((k for k in libres if e["items"][k]["intentos"] and not reel.sitio(e["items"][k]["url"])), None)
    if clave:
        r.update(van=r["van"] + 1, desde=e["bajados_hoy"], clave=clave)
    return clave


def _turno(e: dict, tope: int | None) -> tuple[str | None, datetime | None, str | None]:
    """La clave que sigue, o (None, cuándo, motivo) si todo lo pendiente está en pausa."""
    grupos: dict[str | None, list[str]] = {}
    for k, i in e["items"].items():
        if i["estado"] == "pendiente":
            grupos.setdefault(reel.sitio(i["url"]), []).append(k)
    libres, esperas = [], []
    for s, claves in grupos.items():
        if s is None:
            cuando, motivo = _ventana(e, tope), e["motivo"]
        else:
            p = e.get("sitios", {}).get(s, {})
            cuando = datetime.fromisoformat(p["pausa_hasta"]) if p.get("pausa_hasta") else None
            cuando, motivo = (cuando if cuando and cuando > _ahora() else None), f"{s}: {p.get('motivo')}"
        if cuando:
            esperas.append((cuando, motivo))
        else:
            libres += claves
    if libres:
        if clave := _reintento(e, tope, libres):
            return clave, None, None
        # Primero los que no han fallado: tras una pausa, si un enlace nuevo baja bien, la cuenta ya está libre
        return min(libres, key=lambda k: e["items"][k]["intentos"]), None, None
    return None, *min(esperas, key=lambda x: x[0])


def _anotar_error(clave: str, tipo: str, error: str) -> None:
    COLA.mkdir(parents=True, exist_ok=True)
    with ERRORES.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"ts": _ahora().isoformat(timespec="seconds"), "clave": clave, "tipo": tipo,
                            "error": error[-500:]}, ensure_ascii=False) + "\n")


def _avisar(titulo: str, mensaje: str, prioridad: str = "high") -> None:
    if NTFY.is_file():
        agente.avisar(agente.Config("cola", ntfy=NTFY), titulo, mensaje, prioridad, "rotating_light")


def bajar(tope: int | None = None, seguir: bool = False) -> dict:
    """Solo descarga (sin modelos), hasta vaciar la cola. Corre días seguidos; matarlo es seguro. Avisa por ntfy si
    se detiene Instagram (cuenta suspendida, freno), de cada bloqueo que cuenta al freno y si `bajar` se cae. Con
    `seguir`, la cola vacía no lo termina: espera enlaces nuevos (así corre la tarea `cola`)."""
    try:
        return _bajar(tope, seguir)
    except Exception as err:
        if "corriendo" not in str(err):  # otro `bajar` ya tiene el candado: no se cayó nada
            _avisar("La cola de reels se cayó", f"{type(err).__name__}: {err}"[-300:], "urgent")
        raise


def _bajar(tope: int | None, seguir: bool) -> dict:
    navegador = core.BAKERS["reel"]["navegador"]
    dicho = None  # última espera anunciada: se revisa cada REVISAR s y no hace falta repetirla
    with _candado():
        while True:
            e = _leer()
            pendientes = [k for k, i in e["items"].items() if i["estado"] == "pendiente"]
            if not pendientes:
                if not seguir:
                    print(f"[cola] nada pendiente ({_ahora():%Y-%m-%d %H:%M})", flush=True)
                    return estado()
                if dicho != "vacía":
                    print(f"[cola] nada pendiente ({_ahora():%Y-%m-%d %H:%M}): espera enlaces nuevos", flush=True)
                    dicho = "vacía"
                _dormir_hasta(_ahora() + timedelta(seconds=REVISAR))
                continue
            if "bajar" in e.get("pausadas", {}):
                if dicho != (aviso := "[cola] descargas en pausa: `baker cola continuar bajar`"):
                    print(aviso, flush=True)
                    dicho = aviso
                _dormir_hasta(_ahora() + timedelta(seconds=PAUSADA))
                continue
            turno = []
            e = _cambiar(lambda e: turno.append(_turno(e, tope)))  # pudo cambiar el día o fijar la pausa
            clave, cuando, motivo = turno[0]
            if clave is None:
                if (aviso := f"[cola] {motivo}: sigue {cuando:%Y-%m-%d %H:%M}") != dicho:
                    print(aviso, flush=True)
                    dicho = aviso
                _dormir_hasta(min(cuando, _ahora() + timedelta(seconds=REVISAR)))
                continue
            url = e["items"][clave]["url"]
            sitio = reel.sitio(url)
            entre = ENTRE_OTROS if sitio else ENTRE
            try:
                video, _ = reel._obtener(url, navegador)
            except BakerError as err:
                texto = str(err)
                if texto.startswith("Falta "):  # sin yt-dlp no tiene caso marcar toda la cola
                    raise
                tipo = _tipo(texto)
                _anotar_error(clave, tipo, texto)

                aviso = []

                def fallo(e: dict) -> None:
                    item = e["items"][clave]
                    if tipo == "red":
                        _pausa(e, RED, "sin red", sitio)
                        return
                    item["error"] = texto[-300:]
                    if tipo == "cuenta":  # no es culpa del enlace: sigue pendiente, sin gastar intento
                        _pausa(e, DETENIDA * 86400, "Instagram suspendió o deshabilitó la cuenta: revisar el Firefox, "
                               "otra cuenta y `baker cola reanudar`")
                        aviso[:] = ["Instagram suspendió la cuenta", "La cola de reels se detuvo. Revisar la cuenta en "
                                    "el Firefox de Pixilate y, con otra, `baker cola reanudar`.", "urgent"]
                    elif tipo == "bloqueo" and clave == e["reintento"]["clave"]:  # ver `_reintento`
                        item["intentos"] += 1
                        _pausa(e, random.uniform(*entre), "entre descargas", sitio)
                    elif tipo == "bloqueo":
                        viejo = item["intentos"] > 0  # ya falló antes: puede ser el enlace, no cuenta al freno
                        item["intentos"] += 1
                        _pausa(e, random.uniform(*BLOQUEO), "bloqueo" if sitio else "Instagram", sitio)
                        if not sitio and not viejo:
                            e["bloqueos_seguidos"] = e.get("bloqueos_seguidos", 0) + 1
                        if not sitio and not viejo:
                            aviso[:] = ["Bloqueo de Instagram", f"{texto[-160:]}\nLa cola sigue {e['pausa_hasta'][11:16]}"
                                        f" ({e['bloqueos_seguidos']} de {FRENO} para detenerse).", "default"]
                        if not sitio and not viejo and e.get("bloqueos_seguidos", 0) >= FRENO:
                            _pausa(e, DETENIDA * 86400, f"detenida tras {FRENO} bloqueos seguidos (¿sesión cerrada?): "
                                   "revisar el Firefox y `baker cola reanudar`")
                            aviso[:] = [f"Cola de reels detenida tras {FRENO} bloqueos", "¿Sesión cerrada? Revisar "
                                        "el Firefox de Pixilate y `baker cola reanudar`.", "high"]
                    else:  # un enlace roto también fue una petición al sitio
                        _pausa(e, random.uniform(*entre), "entre descargas", sitio)
                    if tipo == "enlace" or item["intentos"] >= STRIKES:
                        item["estado"] = "fallido"

                e = _cambiar(fallo)
                print(f"[cola] {tipo} en {clave}: {texto[-200:]}", flush=True)
                if aviso:  # fuera del candado de `cola.json`: ntfy puede tardar
                    _avisar(*aviso)
                continue

            def listo(e: dict) -> None:
                e["items"][clave].update(estado="bajado", video=str(video), error=None)
                e["items"][clave].setdefault("descargado", _ahora().isoformat(timespec="seconds"))
                e["bajados_hoy"] += not sitio
                if not sitio:
                    e["bloqueos_seguidos"] = 0
                _pausa(e, random.uniform(*entre), "entre descargas", sitio)

            e = _cambiar(listo)
            print(f"[cola] bajado {clave}" + ("" if sitio else f" ({e['bajados_hoy']} hoy)"), flush=True)


def reintentar(tipo: str | None = None) -> dict:
    """Regresa los fallidos a la cola, todos o los de un tipo: "enlace" o "bloqueo" vuelven a pendiente,
    "analisis" (bajado, pero la visión falló dos veces) vuelve a bajado, con sus intentos de análisis en cero. Los
    que vuelven a pendiente tienen una oportunidad más (STRIKES - 1) y siguen siendo enlaces que ya fallaron: van por
    los turnos de `_reintento` y no cuentan al freno. Con cero, una tanda de enlaces muertos lo disparaba."""
    cuenta = {"reintentados": 0}

    def fn(e: dict) -> None:
        for i in e["items"].values():
            if i["estado"] != "fallido":
                continue
            suyo = "analisis" if i.get("intentos_analisis", 0) >= 2 else _tipo(i.get("error") or "")
            if tipo not in (None, suyo):
                continue
            if suyo == "analisis":
                i.update(estado="bajado", intentos_analisis=0)
            else:
                i.update(estado="pendiente", intentos=STRIKES - 1)
            cuenta["reintentados"] += 1

    e = _cambiar(fn)
    return {**cuenta, "en_cola": sum(i["estado"] == "pendiente" for i in e["items"].values())}


def reanudar() -> dict:
    """Quita la pausa de Instagram, sea la del freno o una puesta a mano. Las de otros sitios se quedan."""
    e = _cambiar(lambda e: e.update(pausa_hasta=None, motivo=None, bloqueos_seguidos=0))
    return {"en_cola": sum(i["estado"] == "pendiente" for i in e["items"].values())}


def anotar_clase(nota: str, url: str | None, clase: str, destino: str, rehacer: bool = False, vio: str = "") -> str | None:
    """La clase que Remi le puso a mano a una nota (el panel ya la escribió). Con `rehacer`, la pieza vuelve a la
    cola para analizarse otra vez con esa clase y lo que Remi vio de pista; la nota de antes se queda hasta que haya
    otra. Regresa el estado en que quedó la pieza, o None si no está en la cola."""
    quedo = None

    def fn(e: dict) -> None:
        nonlocal quedo
        k = next((k for k, i in e["items"].items() if i.get("nota") and Path(i["nota"]).name == nota), None)
        if k is None and url:
            k = next((x for x in (reel.codigo(url), url) if x in e["items"]), None)
        if k is None and rehacer:  # una nota que se hizo a mano, con la skill
            k = reel.codigo(url) or url
            e["items"][k] = {"url": url, "etiqueta": None, "seccion": None, "nota": nota}
        if k is None:
            return
        i = e["items"][k]
        i["clase"] = clase
        if rehacer:
            i.update(rehacer={"nota": nota, "clase": clase, "destino": destino, "vio": vio}, intentos=0, intentos_analisis=0,
                     error=None, estado="bajado" if reel.bajado(k) else "pendiente")
        elif i.get("rehacer"):  # ya iba a rehacerse: que salga con lo último que se eligió
            i["rehacer"].update(clase=clase, destino=destino)
        quedo = i["estado"]

    _cambiar(fn)
    return quedo


def _atraso(e: dict) -> dict:
    """Días de espera en Instagram: `real`, la mediana de las últimas descargas de un día (None si ninguna trae fechas, que
    se guardan desde el 2026-12-16), y `previsto`, lo que esperaría un enlace enviado ahora."""
    ig = [i for i in e["items"].values() if not reel.sitio(i["url"])]
    con = sorted((i for i in ig if i.get("enviado") and i.get("descargado")), key=lambda i: i["descargado"])[-TOPE[1]:]
    dias = [(datetime.fromisoformat(i["descargado"]) - datetime.fromisoformat(i["enviado"])) / timedelta(days=1)
            for i in con]
    nuevos = sum(i["estado"] == "pendiente" and not i.get("intentos") for i in ig)
    return {"real": round(statistics.median(dias), 1) if dias else None, "previsto": round(nuevos / (sum(TOPE) / 2), 1),
            "nuevos": nuevos}


def estado() -> dict:
    e = _leer()
    por = {}
    for i in e["items"].values():
        por[i["estado"]] = por.get(i["estado"], 0) + 1
    fallidos = {k: (i.get("error") or "")[-120:] for k, i in e["items"].items() if i["estado"] == "fallido"}
    return {"conteo": por, "bajados_hoy": e["bajados_hoy"] if e["dia"] == _ahora().date().isoformat() else 0,
            "tope": e.get("tope_hoy") if e["dia"] == _ahora().date().isoformat() else None,
            "proximo": e["pausa_hasta"], "motivo": e["motivo"], "atraso": _atraso(e), "fallidos": fallidos,
            "pausadas": e.get("pausadas", {})}


def _caida(error: str) -> bool:
    bajo = error.lower()
    return any(p in bajo for p in _CAIDA)


def _libre_gb() -> float:
    return shutil.disk_usage(Path.home()).free / 1e9  # el material vive en ~/.bakers


def _impedimento(min_libre: float) -> str | None:
    """Por qué no toca correr ahora, o None. Con un juego abierto (marcha distinta de `alta`) la visión no cabe."""
    if _pausada("analizar"):
        return "análisis en pausa"
    if (libre := _libre_gb()) < min_libre:
        return f"quedan {libre:.0f} GB libres, menos de {min_libre:.0f}"
    try:
        marcha = core.estado()["marcha"]
    except BakerError as err:
        if not _caida(str(err)):
            raise
        return str(err)[-200:]
    return None if marcha == "alta" else f"marcha {marcha}"


def _descargar(modelos: list[str]) -> None:
    """Saca de llama-swap los modelos del trabajo que sigan cargados. Soltar el cliente no basta: el servidor
    terminaría la respuesta en curso ocupando la VRAM que el juego necesita."""
    try:
        cargados = set(core.estado()["cargados"])
        with core._cliente(timeout=10) as c:
            for m in cargados & set(modelos):
                c.post(f"/api/models/unload/{m}")
    except (BakerError, httpx.HTTPError) as err:
        print(f"[cola] no se pudo descargar {modelos}: {err}", flush=True)


@contextmanager
def _vigia(min_libre: float, trabajo: dict):
    """Mientras `analizar` trabaja, revisa cada VIGILAR s si sigue tocando correr. Si no, deja el motivo en
    `trabajo["alto"]` y descarga `trabajo["modelos"]` (los que usa el paso en curso, no los de una sesión de
    Remi): la llamada truena y la pieza se queda en su estado, sin gastar intentos. Sigue descargando hasta que
    `analizar` sale, por si un paso alcanzó a pedir el modelo otra vez."""
    fin = threading.Event()

    def vigilar() -> None:
        while not fin.wait(VIGILAR):
            if not trabajo["alto"]:
                try:
                    trabajo["alto"] = _impedimento(trabajo["min_libre"])
                except BakerError as err:
                    trabajo["alto"] = str(err)[-200:]
            if trabajo["alto"]:
                _descargar(trabajo["modelos"])

    trabajo["min_libre"] = min_libre
    hilo = threading.Thread(target=vigilar, daemon=True)
    hilo.start()
    try:
        yield
    finally:
        fin.set()
        hilo.join()


def _pista(item: dict) -> str | None:
    """La sección y la etiqueta que Remi le puso al guardar el enlace: la clasificación que ya hizo a mano."""
    return " / ".join(x for x in (item.get("seccion"), item.get("etiqueta")) if x) or None


def _consumidas(destino: str) -> int:
    """Piezas cuya nota ya no está en `destino` porque se usaron en un proyecto y se borraron (skill `inspiracion`,
    "Usar inspo en un proyecto"): se borra su material y pasan a `usado`, con el ID en la cola para no volver a
    bajarlas. Sin la nota de clases en `destino` no hace nada: una carpeta vacía o mal montada no es "todo usado"."""
    carpeta = Path(destino).expanduser()
    if not (carpeta / clases.NOTA_CLASES).is_file():
        return 0
    usadas = {k: i.get("material") for k, i in _leer()["items"].items()
              if i["estado"] == "analizado" and i.get("nota") and Path(i["nota"]).parent == carpeta
              and not Path(i["nota"]).exists()}
    for material in usadas.values():  # primero el material: si muere a medias, la siguiente vuelta repite
        if material:
            clases._borrar(Path(material))
    _cambiar(lambda e: [e["items"][k].update(estado="usado") for k in usadas])
    return len(usadas)


def analizar(destino: str, lote: int = LOTE, modelo: str | None = None, min_libre: float = MIN_LIBRE,
             ruta_clases: str | None = None) -> dict:
    """Tarea de fondo: corre `reel` sobre lo ya bajado y después le pone clase a lo analizado y escribe su nota en
    `destino` con la plantilla de la clase (ver `clases.py`). Sale sin hacer nada si no hay piezas, y a media
    pieza (ver `_vigia`) si la marcha deja de ser `alta`, si quedan menos de `min_libre` GB o si llama-swap no
    responde: la siguiente vuelta retoma sin gastar intentos. Matarlo en cualquier momento también es seguro:
    cada pieza cambia de estado solo con su paso terminado. Nunca descarga, de ningún sitio: le pasa a `reel` el
    video que dejó `bajar`; si ya no está, el enlace vuelve a pendiente. Clasifica todo junto al final: el
    clasificador usa otro modelo y cambiar de modelo en cada pieza cuesta una carga."""
    trabajo = {"alto": None, "modelos": [core.BAKERS["reel"]["transcriptor"], modelo or core.BAKERS["reel"]["modelo"]]}
    with _candado("analizar"), _vigia(min_libre, trabajo):
        if usadas := _consumidas(destino):
            print(f"[cola] {usadas} piezas usadas en un proyecto: material borrado", flush=True)
        while True:
            e = _leer()
            listos, videos = [], {}
            for k, i in e["items"].items():
                if i["estado"] != "bajado":
                    continue
                video = Path(i["video"]) if i.get("video") else None
                if not (video and video.exists()):  # una galería es carpeta
                    video = reel.bajado(reel.codigo(i["url"]))
                if not video:  # se borró el material: que lo baje `bajar`
                    _cambiar(lambda e, k=k: e["items"][k].update(estado="pendiente"))
                    continue
                listos.append(k)
                videos[k] = str(video)
            if not listos and not any(i["estado"] == "clasificar" for i in e["items"].values()):
                return estado()
            if motivo := trabajo["alto"] or _impedimento(min_libre):
                print(f"[cola] {motivo}: sigue en la próxima vuelta", flush=True)
                return estado()
            if not listos:
                break
            claves = listos[:lote]
            try:
                # Sin destino: la nota final la escribe `_clasificar` con la plantilla de la clase
                res = reel.reel([videos[k] for k in claves], None, modelo, lambda: trabajo["alto"],
                                {videos[k]: f"{r['clase']}. {r['vio']}".strip() for k in claves if (r := e["items"][k].get("rehacer"))})
            except BakerError as err:
                if not (_caida(str(err)) or trabajo["alto"]):
                    raise
                res = [{"error": str(err)} for _ in claves]
            cortado = trabajo["alto"]  # lo que truena tras descargar el modelo no es culpa del reel

            def anotar(e: dict) -> None:
                for k, r in zip(claves, res):
                    item = e["items"][k]
                    if "error" not in r:
                        item.update(estado="clasificar", material=str(Path(r["nota"]).parent), error=None)
                    elif not (cortado or _caida(r["error"])):
                        item["intentos_analisis"] = item.get("intentos_analisis", 0) + 1
                        item["error"] = r["error"][-300:]
                        if item["intentos_analisis"] >= 2:  # un reel que hace ciclar a la visión no se reintenta siempre
                            item["estado"] = "fallido"

            _cambiar(anotar)
            print(f"[cola] analizados {sum('error' not in r for r in res)} de {len(res)}", flush=True)
            if cortado:
                print(f"[cola] interrumpido ({cortado}): sigue en la próxima vuelta", flush=True)
                return estado()
            if caida := next((r["error"] for r in res if "error" in r and _caida(r["error"])), None):
                print(f"[cola] sin llama-swap, sigue en la próxima vuelta: {caida[-200:]}", flush=True)
                return estado()
        _clasificar(destino, ruta_clases, trabajo)
        return estado()


def _clasificar(destino: str, ruta_clases: str | None, trabajo: dict) -> None:
    """Las piezas en `clasificar`, de 40 en 40: clase, nota con su plantilla y, si la clase no lo conserva,
    material borrado. Sin la nota de clases esperan a la siguiente vuelta. Para entre lotes si `trabajo["alto"]`."""
    carpeta = Path(destino).expanduser()
    try:
        tabla = clases.cargar(carpeta, ruta_clases)
        # El modelo de la marcha `alta`: si el vigía corta, descarga este y no los del reel
        trabajo["modelos"] = [core.estado()["bakers"]["clasificador"]]
    except BakerError as err:
        print(f"[cola] {err}: las piezas analizadas esperan su clase", flush=True)
        return
    e = _leer()
    datos = {}
    for k, i in e["items"].items():
        if i["estado"] != "clasificar":
            continue
        ruta = Path(i.get("material") or "") / "reel.json"
        if ruta.is_file():
            datos[k] = json.loads(ruta.read_text("utf-8"))
        else:  # se borró el material a medio camino: otra vez a la visión (o a `bajar`)
            _cambiar(lambda e, k=k: e["items"][k].update(estado="bajado"))
    claves = list(datos)
    for n in range(0, len(claves), clases.LOTE):
        trozo = claves[n:n + clases.LOTE]
        if trabajo["alto"]:
            print(f"[cola] interrumpido ({trabajo['alto']}): la clase sigue en la próxima vuelta", flush=True)
            return
        # Las que Remi mandó a rehacer ya traen su clase
        rehacer = {k: r for k in trozo if (r := e["items"][k].get("rehacer")) and r["clase"] in tabla}
        libres = [k for k in trozo if k not in rehacer]
        try:
            asignadas = dict(zip(libres, clases.asignar(
                [clases.linea(datos[k]["bloques"], _pista(e["items"][k])) for k in libres], tabla))) if libres else {}
        except BakerError as err:
            if not (_caida(str(err)) or trabajo["alto"]):
                raise
            print(f"[cola] sin llama-swap o interrumpido, la clase sigue en la próxima vuelta: {str(err)[-200:]}",
                  flush=True)
            return
        for k in trozo:  # nota, cola y al final el material: así sobrevive a un corte
            b = datos[k]["bloques"]
            if r := rehacer.get(k):
                clase = r["clase"]
                fm, b = clases.conservar(carpeta / r["nota"], b)
                nota = clases.archivar(b, clase, tabla, carpeta, r["nota"], fm, r["destino"])
            else:
                clase = asignadas[k]
                nombre = f"{b['visto']}-{reel._slug(datos[k]['cuenta'])}-{reel._slug(b['tema'])}.md"
                # Lo que Remi escribió junto al enlace (a qué texto suyo va la idea) se queda en la nota, como en la bandeja
                pista = [f"pista: {json.dumps(p, ensure_ascii=False)}"] if (p := _pista(e["items"][k])) else []
                nota = clases.archivar(b, clase, tabla, carpeta, nombre, ["tipo: inspiración", *pista])

            def anotar(e: dict, k=k, clase=clase, nota=nota) -> None:
                e["items"][k].update(estado="analizado", clase=clase, nota=str(nota) if nota else None,
                                        procesado=_ahora().isoformat(timespec="seconds"))
                e["items"][k].pop("rehacer", None)

            _cambiar(anotar)
            clases.descartar(b, clase, tabla)
        print(f"[cola] clasificadas {len(trozo)}: {dict(Counter([*asignadas.values(), *(r['clase'] for r in rehacer.values())]))}",
              flush=True)


def reclasificar(destino: str, ruta_clases: str | None = None, revisar: bool = False) -> dict:
    """Clase y plantilla para las notas de `destino` escritas antes de las clases (y, con `revisar`, las que
    quedaron en `revisar`), con las pistas de la cola."""
    pistas = {k: p for k, i in _leer()["items"].items() if (p := _pista(i))}
    return clases.reclasificar(destino, ruta_clases, pistas, revisar)

