import time
from collections import Counter
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from itertools import chain, repeat
from pathlib import Path

import httpx
import pytest

from bakers import cola, core, reel
from bakers.core import BakerError

TZ = timezone(timedelta(hours=-6))


@pytest.fixture
def reloj(monkeypatch, tmp_path):
    """Cola y reels en tmp_path; dormir solo adelanta un reloj falso (empieza a las 10:00)."""
    ahora = [datetime(2026, 10, 28, 10, 0, tzinfo=TZ)]
    dormidas = []
    monkeypatch.setattr(cola, "COLA", tmp_path / "cola")
    monkeypatch.setattr(cola, "ESTADO", tmp_path / "cola" / "cola.json")
    monkeypatch.setattr(cola, "ERRORES", tmp_path / "cola" / "errores.jsonl")
    monkeypatch.setattr(reel, "CARPETA", tmp_path / "reels")
    monkeypatch.setattr(cola, "_ahora", lambda: ahora[0])
    monkeypatch.setattr(cola, "_libre_gb", lambda: 100.0)
    _redirige(monkeypatch, {})  # ninguna prueba sale a la red
    monkeypatch.setattr(cola, "NTFY", tmp_path / "sin-ntfy")  # ni avisa al teléfono

    def dormir(t):
        dormidas.append((t - ahora[0]).total_seconds())
        ahora[0] = max(ahora[0], t)

    monkeypatch.setattr(cola, "_dormir_hasta", dormir)
    return ahora, dormidas


def _descargas(monkeypatch, tmp_path, fallos: dict):
    """Simula yt-dlp: `fallos` da, por código, la lista de errores que suelta antes de bajar bien."""
    llamadas = []

    def obtener(url, navegador):
        clave = reel.codigo(url) or url.rstrip("/").rsplit("/", 1)[-1]  # fuera de Instagram, el id de yt-dlp
        llamadas.append(clave)
        if fallos.get(clave):
            raise BakerError(fallos[clave].pop(0))
        carpeta = tmp_path / "reels" / clave
        carpeta.mkdir(parents=True, exist_ok=True)
        (carpeta / "video.info.json").write_text("{}")
        (carpeta / "video.mp4").write_bytes(b"x")
        return carpeta / "video.mp4", {}

    monkeypatch.setattr(reel, "_obtener", obtener)
    return llamadas


def _enlaces(tmp_path, *lineas):
    f = tmp_path / "links.txt"
    f.write_text("\n".join(lineas), "utf-8")
    return str(f)


def test_agregar_limpia_y_no_repite(reloj, tmp_path):
    ya = tmp_path / "reels" / "YA"
    ya.mkdir(parents=True)
    (ya / "video.info.json").write_text("{}")
    (ya / "video.mp4").write_bytes(b"x")
    res = cola.agregar(_enlaces(tmp_path,
                                "https://www.instagram.com/reel/AAA/?stkn=MXc5",
                                "# Proyecto",
                                "Osiris: https://www.instagram.com/reels/BBB/",
                                "https://www.instagram.com/reel/AAA/?igsh=otro",
                                "https://www.instagram.com/p/CCC/?img_index=1",
                                "https://www.instagram.com/reel/YA/",
                                "Es tibio decir todxs", ""))
    assert res == {"agregados": 3, "repetidos": 1, "ya_bajados": 1, "sin_enlace": 1, "en_cola": 3}
    items = cola._leer()["items"]
    assert items["AAA"]["url"] == "https://www.instagram.com/reel/AAA/"
    assert items["BBB"]["etiqueta"] == "Osiris" and items["BBB"]["seccion"] == "Proyecto"
    assert items["AAA"]["seccion"] is None
    assert items["CCC"]["url"] == "https://www.instagram.com/p/CCC/"


def test_parcial_no_cuenta_como_bajado(reloj, tmp_path):
    c = tmp_path / "reels" / "AAA"
    c.mkdir(parents=True)
    (c / "video.info.json").write_text("{}")
    (c / "video.mp4.part").write_bytes(b"x")
    assert reel.bajado("AAA") is None


def test_bloqueo_pausa_y_enlace_roto_sigue(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)  # cada pausa, en un solo sueño
    ahora, dormidas = reloj
    llamadas = _descargas(monkeypatch, tmp_path, {
        "BBB": ["yt-dlp falló (1): ERROR: [Instagram] BBB: HTTP Error 429: Too Many Requests"],
        "CCC": ["yt-dlp falló (1): ERROR: [Instagram] CCC: This content isn't available"]})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("AAA", "BBB", "CCC"))))
    res = cola.bajar()
    assert res["conteo"] == {"bajado": 2, "fallido": 1} and "CCC" in res["fallidos"]
    # AAA, BBB (429), luego CCC antes que reintentar BBB, y BBB al final
    assert llamadas == ["AAA", "BBB", "CCC", "BBB"]
    assert any(2 * 3600 <= d <= 3 * 3600 for d in dormidas)  # la pausa de bloqueo
    assert all(d >= 60 for d in dormidas)
    errores = cola.ERRORES.read_text("utf-8").splitlines()
    assert len(errores) == 2 and '"tipo": "bloqueo"' in errores[0] and '"tipo": "enlace"' in errores[1]


def test_json_vacio_es_bloqueo_y_enlace_roto_espera(monkeypatch, reloj, tmp_path):
    # 2026-10-28: Instagram devolvió páginas vacías y la cola marcó 283 enlaces seguidos sin pausa
    monkeypatch.setattr(cola, "REVISAR", 10**6)  # cada pausa, en un solo sueño
    _, dormidas = reloj
    llamadas = _descargas(monkeypatch, tmp_path, {
        "AAA": ["yt-dlp falló (1): ERROR: [Instagram] AAA: This content isn't available"],
        "BBB": ['yt-dlp falló (1): ERROR: [Instagram] BBB: Failed to parse JSON (caused by '
                'JSONDecodeError("Expecting value in \'\': line 1 column 1 (char 0)"))']})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("AAA", "BBB"))))
    res = cola.bajar()
    assert res["conteo"] == {"bajado": 1, "fallido": 1} and "AAA" in res["fallidos"]
    assert llamadas == ["AAA", "BBB", "BBB"]
    assert cola.ENTRE[0] <= dormidas[0] <= cola.ENTRE[1]  # tras el enlace roto
    assert 2 * 3600 <= dormidas[1] <= 3 * 3600       # tras el JSON vacío


def test_tres_bloqueos_marcan_el_enlace(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)  # el freno pausa 30 días: en un solo sueño
    _descargas(monkeypatch, tmp_path, {"AAA": ["login required"] * 3})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
    assert cola.bajar()["conteo"] == {"fallido": 1}


def test_sin_red_no_cuenta_intento(monkeypatch, reloj, tmp_path):
    _, dormidas = reloj
    _descargas(monkeypatch, tmp_path, {"AAA": ["<urlopen error [Errno 11001] getaddrinfo failed>"] * 5})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
    assert cola.bajar()["conteo"] == {"bajado": 1}
    assert dormidas[:5] == [cola.RED] * 5


def test_reanuda_tras_matarlo(monkeypatch, reloj, tmp_path):
    llamadas = _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("AAA", "BBB", "CCC"))))
    original = reel._obtener

    def muere_en_bbb(url, navegador):
        if reel.codigo(url) == "BBB":
            raise KeyboardInterrupt  # como cerrar la terminal a media descarga
        return original(url, navegador)

    monkeypatch.setattr(reel, "_obtener", muere_en_bbb)
    with pytest.raises(KeyboardInterrupt):
        cola.bajar()
    assert cola.estado()["conteo"] == {"bajado": 1, "pendiente": 2}
    monkeypatch.setattr(reel, "_obtener", original)
    cola.bajar()
    assert llamadas == ["AAA", "BBB", "CCC"]  # AAA no se vuelve a bajar


def test_tope_espera_al_dia_siguiente(monkeypatch, reloj, tmp_path):
    ahora, _ = reloj
    _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/", "https://www.instagram.com/reel/BBB/"))
    cola.bajar(tope=1)
    assert ahora[0].date().isoformat() == "2026-10-29" and ahora[0].hour == cola.HORAS.start


def test_el_tope_se_sortea_cada_dia(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    monkeypatch.setattr(cola, "ENTRE", (60, 60))
    sorteos = iter([15, 19, 17])
    monkeypatch.setattr(cola.random, "randint", lambda *_: next(sorteos))
    _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/R{n:02}/" for n in range(40))))
    cola.bajar()
    por_dia = Counter(i["descargado"][:10] for i in cola._leer()["items"].values())
    assert list(por_dia.values()) == [15, 19, 6] and cola.estado()["tope"] == 17


def test_con_seguir_espera_enlaces_nuevos(monkeypatch, reloj, tmp_path):
    llamadas = _descargas(monkeypatch, tmp_path, {})
    vueltas = []

    def dormir(t, antes=cola._dormir_hasta):
        antes(t)
        vueltas.append(t)
        if len(vueltas) == 2:  # la cola vacía no lo termina: llega un enlace mientras espera
            cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
        if llamadas:
            raise KeyboardInterrupt

    monkeypatch.setattr(cola, "_dormir_hasta", dormir)
    with pytest.raises(KeyboardInterrupt):
        cola.bajar(seguir=True)
    assert llamadas == ["AAA"]


def test_un_solo_bajar_a_la_vez(reloj):
    with cola._candado():
        with pytest.raises(BakerError, match="corriendo"):
            with cola._candado():
                pass


def test_otras_fuentes_se_bajan_una_vez(monkeypatch, reloj, tmp_path):
    """Un enlace que no es de Instagram lo baja `bajar` y `analizar` usa ese video sin volver a yt-dlp."""
    llamadas = _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, "https://www.tiktok.com/@alguien/video/123/"))
    assert cola.bajar()["conteo"] == {"bajado": 1}
    monkeypatch.setattr(core, "estado", lambda: {"marcha": "alta"})
    lotes = []
    monkeypatch.setattr(reel, "reel", lambda fuentes, destino, modelo, parar, pistas: lotes.append(fuentes) or
                        [{"fuente": f, "nota": "n.md"} for f in fuentes])
    monkeypatch.setattr(reel, "_obtener", lambda *a: pytest.fail("analizar no debe descargar"))
    assert cola.analizar(str(tmp_path / "notas"))["conteo"] == {"clasificar": 1}  # sin nota de clases, espera
    assert llamadas == ["tt-123"] and lotes == [[str(tmp_path / "reels" / "tt-123" / "video.mp4")]]


def test_codigo_por_sitio():
    casos = {"https://youtu.be/dQw4w9WgXcQ?si=x": "yt-dQw4w9WgXcQ",
             "https://www.youtube.com/watch?app=m&v=dQw4w9WgXcQ": "yt-dQw4w9WgXcQ",
             "https://youtube.com/shorts/dQw4w9WgXcQ": "yt-dQw4w9WgXcQ",
             "https://www.tiktok.com/@a.b/video/123?lang=es": "tt-123", "https://www.tiktok.com/@a/photo/9": "tt-9",
             "https://vm.tiktok.com/ZMabc/": "tt-ZMabc", "https://vt.tiktok.com/ZSx/": "tt-ZSx",
             "https://www.facebook.com/reel/55": "fb-55", "https://m.facebook.com/watch/?v=77": "fb-77",
             "https://www.facebook.com/pagina/videos/titulo-largo/88/": "fb-88",
             "https://www.facebook.com/share/r/1AbC/": "fb-1AbC", "https://fb.watch/x-Y_1/": "fb-x-Y_1",
             "https://www.instagram.com/reel/AAA/": "AAA", "https://www.youtube.com/@canal": None,
             "https://ejemplo.com/?u=youtu.be/dQw4w9WgXcQ": None, "https://noyoutube.com/shorts/dQw4w9WgXcQ": None,
             "https://[malo/": None}
    assert {u: reel.codigo(u) for u in casos} == casos


def test_cookies_solo_donde_se_pide_sesion():
    assert reel._cookies("https://www.instagram.com/reel/AAA/", "firefox") == ["--cookies-from-browser", "firefox"]
    assert reel._cookies("https://youtu.be/dQw4w9WgXcQ", "firefox") == []


def test_mismo_video_con_otro_enlace_es_repetido(reloj, tmp_path):
    vieja = "https://vt.tiktok.com/ZSx/"
    cola._guardar({"items": {vieja: {"url": vieja, "estado": "analizado", "intentos": 0}},
                   "pausa_hasta": None, "motivo": None, "dia": None, "bajados_hoy": 0})
    r = cola.agregar(_enlaces(tmp_path, "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", vieja))
    assert (r["agregados"], r["repetidos"]) == (1, 2)


def _redirige(monkeypatch, saltos: dict):
    """httpx.stream de mentira: cada URL responde con su Location (None: sin red)."""
    def stream(metodo, url, **_):
        if saltos.get(url) is None:
            raise httpx.ConnectError("sin red")
        return nullcontext(httpx.Response(302, headers={"location": saltos[url]}, request=httpx.Request(metodo, url)))
    monkeypatch.setattr(reel.httpx, "stream", stream)


def test_desacortar_solo_dentro_del_mismo_sitio(monkeypatch):
    tt, fb, malo = "https://vt.tiktok.com/ZSx/", "https://www.facebook.com/share/r/1AbC/", "https://vm.tiktok.com/ZMm/"
    _redirige(monkeypatch, {tt: "https://www.tiktok.com/@a/photo/9?_r=1&sec_user_id=quien",
                            fb: "/reel/55/?rdid=x", malo: "https://127.0.0.1:8090/video/1"})
    assert reel.desacortar(tt) == "https://www.tiktok.com/@a/photo/9"
    assert reel.desacortar(fb) == "https://www.facebook.com/reel/55/"
    assert reel.desacortar(malo) == malo
    assert reel.desacortar("https://fb.watch/caido/") == "https://fb.watch/caido/"
    assert reel.desacortar("https://youtu.be/dQw4w9WgXcQ") == "https://youtu.be/dQw4w9WgXcQ"


def test_dos_cortos_del_mismo_video_son_repetidos(monkeypatch, reloj, tmp_path):
    a, b, largo = "https://vm.tiktok.com/ZMa/", "https://vm.tiktok.com/ZMb/", "https://www.tiktok.com/@x/video/7"
    _redirige(monkeypatch, {a: largo, b: largo})
    r = cola.agregar_texto("\n".join([f"gatos: {a}", b, largo]))
    assert (r["agregados"], r["repetidos"]) == (1, 2)
    i = cola._leer()["items"]["tt-7"]
    assert (i["url"], i["etiqueta"]) == (largo, "gatos")
    _redirige(monkeypatch, {})  # al reenviarlo no hubo red
    assert cola.agregar_texto(a)["repetidos"] == 1


def test_corto_que_ya_estaba_por_su_codigo_es_repetido(monkeypatch, reloj, tmp_path):
    a = "https://vt.tiktok.com/ZSx/"
    _redirige(monkeypatch, {})
    assert cola.agregar_texto(a)["agregados"] == 1  # sin red entra como corto
    _redirige(monkeypatch, {a: "https://www.tiktok.com/@x/video/7"})
    assert cola.agregar_texto(a)["repetidos"] == 1


def test_cada_sitio_a_su_ritmo(monkeypatch, reloj, tmp_path):
    """Un bloqueo de Instagram no detiene YouTube, YouTube no gasta el tope de Instagram y baja fuera de horario."""
    ahora, _ = reloj
    llamadas = _descargas(monkeypatch, tmp_path, {"AAA": ["yt-dlp falló (1): HTTP Error 429"]})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/", "https://youtu.be/dQw4w9WgXcQ",
                          "https://youtu.be/aaaaaaaaaaa"))
    empezo = ahora[0]
    horas = {}
    original = reel._obtener
    monkeypatch.setattr(reel, "_obtener", lambda u, n: horas.setdefault(reel.codigo(u), ahora[0]) and original(u, n))
    assert cola.bajar()["conteo"] == {"bajado": 3}
    assert llamadas == ["AAA", "yt-dQw4w9WgXcQ", "yt-aaaaaaaaaaa", "AAA"]  # los de YouTube, durante el bloqueo
    assert timedelta(seconds=60) <= horas["yt-aaaaaaaaaaa"] - horas["yt-dQw4w9WgXcQ"] <= timedelta(seconds=180)
    assert ahora[0] - empezo >= timedelta(seconds=cola.BLOQUEO[0])  # Instagram sí respetó su pausa
    assert cola.estado()["bajados_hoy"] == 1  # solo el de Instagram
    ahora[0] = ahora[0].replace(hour=23, minute=30)
    cola.agregar(_enlaces(tmp_path, "https://www.tiktok.com/@a/video/7"))
    inicio = ahora[0]
    cola.bajar()
    assert llamadas[-1] == "tt-7" and ahora[0] == inicio


def test_enlace_nuevo_de_otro_sitio_no_espera_la_pausa_de_instagram(monkeypatch, reloj, tmp_path):
    ahora, _ = reloj
    ahora[0] = ahora[0].replace(hour=cola.HORAS.start - 1, minute=30)  # Instagram espera a que abra la ventana
    llamadas = _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
    dormir, veces = cola._dormir_hasta, []

    def dormir_y_agregar(t):
        dormir(t)
        veces.append(t)
        if len(veces) == 1:
            cola.agregar(_enlaces(tmp_path, "https://youtu.be/dQw4w9WgXcQ"))

    monkeypatch.setattr(cola, "_dormir_hasta", dormir_y_agregar)
    cola.bajar()
    assert llamadas == ["yt-dQw4w9WgXcQ", "AAA"]


def test_video_local_lee_sus_metadatos(tmp_path):
    carpeta = tmp_path / "123"
    carpeta.mkdir()
    (carpeta / "video.info.json").write_text('{"uploader": "alguien", "webpage_url": "https://www.tiktok.com/x"}')
    (carpeta / "video.mp4").write_bytes(b"x")
    video, meta = reel._obtener(str(carpeta / "video.mp4"), "firefox")
    assert video == carpeta / "video.mp4" and meta["webpage_url"] == "https://www.tiktok.com/x"


def test_reintentar_por_tipo(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)  # el freno pausa 30 días: en un solo sueño
    _descargas(monkeypatch, tmp_path, {
        "AAA": ["yt-dlp falló (1): ERROR: [Instagram] AAA: No video formats found!"],
        "BBB": ["login required"] * 3})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/p/{c}/" for c in ("AAA", "BBB"))))
    assert cola.bajar()["conteo"] == {"fallido": 2}
    assert cola.reintentar("enlace") == {"reintentados": 1, "en_cola": 1}
    assert cola.bajar()["conteo"] == {"bajado": 1, "fallido": 1}
    assert cola.reintentar() == {"reintentados": 1, "en_cola": 1}
    assert cola._leer()["items"]["BBB"]["intentos"] == cola.STRIKES - 1  # una oportunidad más, sin contar al freno
    assert cola.bajar()["conteo"] == {"bajado": 2}


def test_reintentar_muertos_no_dispara_el_freno(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    muertos = ["M1", "M2", "M3"]
    _descargas(monkeypatch, tmp_path, {m: ["HTTP Error 400: Bad Request"] * 9 for m in muertos})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{m}/" for m in muertos)))
    cola._cambiar(lambda e: [e["items"][m].update(estado="fallido", intentos=cola.STRIKES, error="HTTP Error 400") for m in muertos])
    assert cola.reintentar("bloqueo")["reintentados"] == 3
    assert cola.bajar()["conteo"] == {"fallido": 3} and not cola._leer().get("bloqueos_seguidos")


def test_reintentar_analisis_vuelve_a_bajado(reloj):
    cola._guardar({"items": {"AAA": {"url": "u", "estado": "fallido", "video": "v", "intentos": 0,
                                     "intentos_analisis": 2, "error": "bucle"}},
                   "pausa_hasta": None, "motivo": None, "dia": None, "bajados_hoy": 0})
    assert cola.reintentar("bloqueo")["reintentados"] == 0
    assert cola.reintentar("analisis")["reintentados"] == 1
    assert cola._leer()["items"]["AAA"]["estado"] == "bajado"


def _bajados(monkeypatch, tmp_path, *codigos):
    _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in codigos)))
    cola.bajar()


def test_analizar_sin_piezas_no_pregunta_nada(monkeypatch, reloj):
    monkeypatch.setattr(core, "estado", lambda: pytest.fail("sin piezas no hace falta llama-swap"))
    assert cola.analizar("notas")["conteo"] == {}


def test_analizar_solo_con_marcha_alta_y_disco(monkeypatch, reloj, tmp_path):
    _bajados(monkeypatch, tmp_path, "AAA", "BBB", "CCC")
    marchas = chain(["media"], repeat("alta"))
    monkeypatch.setattr(core, "estado", lambda: {"marcha": next(marchas)})
    lotes = []

    def reel_falso(fuentes, destino, modelo, parar, pistas):
        assert destino is None and modelo == "vision-abliterado"  # la nota final la escribe la clase
        lotes.append(fuentes)
        return [{"fuente": f, "error": "bucle"} if "BBB" in f else {"fuente": f, "nota": f"{Path(f).parent}/nota.md"}
                for f in fuentes]

    monkeypatch.setattr(reel, "reel", reel_falso)
    monkeypatch.setattr(reel, "_obtener", lambda *a: pytest.fail("analizar no debe descargar"))
    assert cola.analizar("notas", modelo="vision-abliterado")["conteo"] == {"bajado": 3}  # marcha media: sale
    assert lotes == []
    monkeypatch.setattr(cola, "_libre_gb", lambda: 12.0)
    assert cola.analizar("notas")["conteo"] == {"bajado": 3}  # poco disco: sale
    monkeypatch.setattr(cola, "_libre_gb", lambda: 100.0)
    res = cola.analizar(str(tmp_path / "notas"), modelo="vision-abliterado")
    assert lotes[0] == [str(tmp_path / "reels" / "AAA" / "video.mp4")]  # el video, no el enlace; de uno en uno
    assert res["conteo"] == {"clasificar": 2, "fallido": 1}  # BBB falló dos veces; sin nota de clases, esperan
    assert cola._leer()["items"]["AAA"]["material"] == str(tmp_path / "reels" / "AAA")


def test_analizar_sin_llama_swap_sale_sin_gastar_intentos(monkeypatch, reloj, tmp_path):
    _bajados(monkeypatch, tmp_path, "AAA")
    monkeypatch.setattr(core, "estado", lambda: {"marcha": "alta"})
    monkeypatch.setattr(reel, "reel", lambda *a: [{"error": "llama-swap respondió 502: bad gateway"}])
    assert cola.analizar("notas")["conteo"] == {"bajado": 1}
    assert "intentos_analisis" not in cola._leer()["items"]["AAA"]

    def caido():
        raise BakerError("Sin respuesta de llama-swap en https://x: ConnectError")

    monkeypatch.setattr(core, "estado", caido)
    assert cola.analizar("notas")["conteo"] == {"bajado": 1}


def test_analizar_se_interrumpe_a_media_pieza(monkeypatch, reloj, tmp_path):
    """Un juego que abre a media visión: el vigía descarga los modelos del reel, la pieza se queda en `bajado`
    sin gastar intentos y no se clasifica nada."""
    _bajados(monkeypatch, tmp_path, "AAA", "BBB")
    monkeypatch.setattr(cola, "VIGILAR", 0.01)
    marcha = {"ahora": "alta"}
    monkeypatch.setattr(core, "estado", lambda: {"marcha": marcha["ahora"], "cargados": ["whisper", "vision"]})
    descargados = []
    monkeypatch.setattr(cola, "_descargar", lambda modelos: descargados.append(modelos))
    monkeypatch.setattr(cola, "_clasificar", lambda *a: pytest.fail("interrumpido no clasifica"))

    def reel_falso(fuentes, destino, modelo, parar, pistas):
        marcha["ahora"] = "media"  # alguien abre un juego
        while not parar():
            time.sleep(0.01)
        return [{"fuente": f, "error": "llama-swap respondió 404: model unloaded"} for f in fuentes]

    monkeypatch.setattr(reel, "reel", reel_falso)
    assert cola.analizar("notas")["conteo"] == {"bajado": 2}
    assert descargados[0] == ["whisper", "vision"]
    assert all("intentos_analisis" not in i for i in cola._leer()["items"].values())


def test_un_solo_analizar_a_la_vez(reloj):
    with cola._candado("analizar"):
        with pytest.raises(BakerError, match="analizar. corriendo"):
            cola.analizar("notas")
        with cola._candado():  # no choca con `bajar`
            pass


def test_bloqueos_seguidos_la_detienen_hasta_reanudar(monkeypatch, reloj, tmp_path):
    # 2026-12-03: con la sesión cerrada, la cola tocó Instagram cada 2 a 3 h durante un día y medio
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    ahora, _ = reloj
    llamadas = _descargas(monkeypatch, tmp_path, {
        c: ["yt-dlp falló (1): ERROR: [Instagram] HTTP Error 401: Unauthorized"] for c in ("AAA", "BBB")})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("AAA", "BBB", "CCC"))))
    empezo = ahora[0]
    cola.bajar()
    assert llamadas[:2] == ["AAA", "BBB"]
    assert ahora[0] - empezo >= timedelta(days=cola.DETENIDA)  # tras el segundo, nada en un mes
    assert cola.reanudar() == {"en_cola": 0} and cola.estado()["proximo"] is None


def test_los_viejos_que_fallan_no_cuentan_al_freno(monkeypatch, reloj, tmp_path):
    # 2026-12-21: la cola se puso al día y solo quedaban enlaces muertos de noviembre; dos 400 seguidos la detuvieron
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    viejos = ["V1", "V2", "V3"]
    llamadas = _descargas(monkeypatch, tmp_path, {v: ["HTTP Error 400: Bad Request"] * 9 for v in viejos})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in viejos)))
    cola._cambiar(lambda e: [e["items"][v].update(intentos=1) for v in viejos])
    cola.bajar()
    e = cola._leer()
    assert all(e["items"][v]["estado"] == "fallido" for v in viejos) and not e.get("bloqueos_seguidos")
    assert len(llamadas) == 6


def test_cuenta_suspendida_detiene_sin_gastar_el_enlace(monkeypatch, reloj, tmp_path):
    # 2026-12-23: yt-dlp no reconoce la página de suspensión y lo tomaba como enlace roto, a fallido al primer intento
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    avisos = []
    monkeypatch.setattr(cola, "_avisar", lambda *a: avisos.append(a))
    suspendida = ("yt-dlp falló (1): ERROR: Unsupported URL: https://www.instagram.com/accounts/suspended/"
                  "?next=https%3A%2F%2Fwww.instagram.com%2Fshare%2FAAA")
    llamadas = _descargas(monkeypatch, tmp_path, {"AAA": [suspendida]})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/", "https://www.instagram.com/reel/BBB/"))
    ahora, _ = reloj
    empezo = ahora[0]
    cola.bajar()
    assert llamadas[0] == "AAA" and ahora[0] - empezo >= timedelta(days=cola.DETENIDA)
    assert [a[0] for a in avisos] == ["Instagram suspendió la cuenta"] and avisos[0][2] == "urgent"
    assert cola._leer()["items"]["AAA"]["intentos"] == 0  # ni fallido ni con strike


def test_avisa_bloqueos_y_freno_pero_no_los_viejos(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    avisos = []
    monkeypatch.setattr(cola, "_avisar", lambda *a: avisos.append(a))
    error = "yt-dlp falló (1): ERROR: [Instagram] HTTP Error 401: Unauthorized"
    _descargas(monkeypatch, tmp_path, {c: [error] for c in ("V1", "AAA", "BBB")})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("V1", "AAA", "BBB"))))
    cola._cambiar(lambda e: e["items"]["V1"].update(intentos=1))  # viejo: no avisa ni cuenta
    cola.bajar()
    # El que llena el freno avisa solo de eso: un aviso por bloqueo
    assert [a[0] for a in avisos] == ["Bloqueo de Instagram", f"Cola de reels detenida tras {cola.FRENO} bloqueos"]


def test_avisa_si_bajar_se_cae(monkeypatch, reloj, tmp_path):
    avisos = []
    monkeypatch.setattr(cola, "_avisar", lambda *a: avisos.append(a))
    monkeypatch.setattr(cola, "_bajar", lambda *a: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        cola.bajar()
    assert avisos and avisos[0][0] == "La cola de reels se cayó"


def test_los_que_ya_fallaron_tienen_turno(monkeypatch, reloj, tmp_path):
    """Con nuevos de sobra, 2 turnos al día van a los viejos; si fallan, ni pausa de bloqueo ni freno."""
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    monkeypatch.setattr(cola, "ENTRE", (1800, 2400))  # que las 20 quepan en un día
    _, dormidas = reloj
    viejos, nuevos = ["V1", "V2", "V3"], [f"N{n:02}" for n in range(30)]
    llamadas = _descargas(monkeypatch, tmp_path, {v: ["HTTP Error 400: Bad Request"] * 9 for v in viejos})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in viejos + nuevos)))
    cola._cambiar(lambda e: [e["items"][v].update(intentos=2) for v in viejos])

    class Basta(Exception):
        pass

    def dormir(t, antes=cola._dormir_hasta):
        antes(t)
        if len(llamadas) >= 20:
            raise Basta

    monkeypatch.setattr(cola, "_dormir_hasta", dormir)
    with pytest.raises(Basta):
        cola.bajar(tope=24)
    assert llamadas == [*nuevos[:8], "V1", *nuevos[8:16], "V2", *nuevos[16:18]]
    e = cola._leer()
    assert e["items"]["V1"]["estado"] == e["items"]["V2"]["estado"] == "fallido" and not e["bloqueos_seguidos"]
    assert max(dormidas) <= cola.ENTRE[1]


def test_fechas_y_atraso(monkeypatch, reloj, tmp_path):
    ahora, _ = reloj
    _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
    assert cola.estado()["atraso"] == {"real": None, "previsto": round(1 / (sum(cola.TOPE) / 2), 1), "nuevos": 1}
    ahora[0] += timedelta(days=3)
    cola.bajar()
    i = cola._leer()["items"]["AAA"]
    assert i["enviado"][:10] == "2026-10-28" and i["descargado"][:10] == "2026-10-31"
    assert cola.estado()["atraso"] == {"real": 3.0, "previsto": 0.0, "nuevos": 0}


def test_una_descarga_buena_reinicia_el_freno(monkeypatch, reloj, tmp_path):
    monkeypatch.setattr(cola, "REVISAR", 10**6)
    _, dormidas = reloj
    _descargas(monkeypatch, tmp_path, {
        c: ["HTTP Error 400: Bad Request"] for c in ("AAA", "CCC")})
    cola.agregar(_enlaces(tmp_path, *(f"https://www.instagram.com/reel/{c}/" for c in ("AAA", "BBB", "CCC"))))
    cola.bajar()
    assert max(dormidas) < 86400  # bloqueo, bajada, bloqueo: nunca dos seguidos


def test_pausar_bajar_sobrevive_y_continua(monkeypatch, reloj, tmp_path):
    ahora, _ = reloj
    llamadas = _descargas(monkeypatch, tmp_path, {})
    cola.agregar(_enlaces(tmp_path, "https://www.instagram.com/reel/AAA/"))
    assert list(cola.pausar("bajar")["pausadas"]) == ["bajar"]
    empezo, dormir = ahora[0], cola._dormir_hasta

    def media_hora(t):  # nada baja en 30 min; luego Remi continúa desde otro proceso
        assert llamadas == []
        dormir(t)
        if ahora[0] - empezo >= timedelta(minutes=30):
            cola.pausar("bajar", False)

    monkeypatch.setattr(cola, "_dormir_hasta", media_hora)
    assert cola.bajar()["conteo"] == {"bajado": 1}
    assert timedelta(minutes=30) <= ahora[0] - empezo <= timedelta(minutes=32)
    with pytest.raises(BakerError):
        cola.pausar("todo")


def test_continuar_no_quita_el_freno_de_instagram(reloj):
    cola._cambiar(lambda e: cola._pausa(e, 86400, "detenida"))
    cola.pausar("bajar")
    cola.pausar("bajar", False)
    assert cola.estado()["motivo"] == "detenida" and cola.estado()["proximo"] and cola.estado()["pausadas"] == {}


def test_pausar_analizar_corta_a_media_pieza(monkeypatch, reloj, tmp_path):
    _bajados(monkeypatch, tmp_path, "AAA")
    monkeypatch.setattr(cola, "VIGILAR", 0.01)
    monkeypatch.setattr(core, "estado", lambda: {"marcha": "alta", "cargados": []})
    monkeypatch.setattr(cola, "_descargar", lambda modelos: None)

    def reel_falso(fuentes, destino, modelo, parar, pistas):
        cola.pausar("analizar")
        limite = time.monotonic() + 10
        while not parar():
            assert time.monotonic() < limite, "el vigía no vio la pausa"
            time.sleep(0.01)
        return [{"fuente": f, "error": "model unloaded"} for f in fuentes]

    monkeypatch.setattr(reel, "reel", reel_falso)
    assert cola.analizar("notas")["conteo"] == {"bajado": 1}
    assert "intentos_analisis" not in cola._leer()["items"]["AAA"]
    monkeypatch.setattr(reel, "reel", lambda *a: pytest.fail("en pausa no analiza"))
    assert cola.analizar("notas")["conteo"] == {"bajado": 1}
