import json
import subprocess
import sys
import threading
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest

from bakers import agente

YO = {"Tailscale-User-Login": "remi@example.com"}
PANEL = "https://panel.ejemplo.ts.net:8093"


def test_configuracion(tmp_path):
    archivo = tmp_path / "a.toml"
    assert agente.cargar(archivo).acciones == ()  # sin archivo: solo lectura
    archivo.write_text('nombre = "fresa"\nusuarios = ["remi@example.com"]\nservicios = ["dns", "web"]\nacciones = ["dns"]\n'
                       '[ordenes]\ndespertar = ["/usr/local/bin/wake"]\n[agentes]\nkiwi = "https://kiwi.ts.net:8094"\n', "utf-8")
    cfg = agente.cargar(archivo)
    assert (cfg.nombre, cfg.acciones, cfg.ordenes, cfg.agentes) == ("fresa", ("dns",), {"despertar": ("/usr/local/bin/wake",)},
                                                                    {"kiwi": "https://kiwi.ts.net:8094"})
    for malo in ('servicios = ["dns"]\nacciones = ["web"]',  # una acción que no se muestra
                 'servicios = ["dns; rm -rf /"]',            # un nombre que rompería un comando
                 '[ordenes]\nx = "wake"',                     # comando como texto: iría a un shell
                 '[agentes]\nx = "http://x.ts.net"',          # sin TLS
                 '[agentes]\nx = "https://x.ts.net/a"'):      # con ruta
        archivo.write_text(malo, "utf-8")
        with pytest.raises(SystemExit):
            agente.cargar(archivo)


SHOW = """Id=dns.service
Description=Servidor DNS
LoadState=loaded
ActiveState=active
SubState=running
Result=success
ActiveEnterTimestamp=@1763014981
InactiveEnterTimestamp=

Id=web.service
Description=Web
LoadState=loaded
ActiveState=failed
SubState=failed
Result=exit-code
ActiveEnterTimestamp=
InactiveEnterTimestamp=2026-11-13 01:00:00 CST

Id=nada.service
LoadState=not-found
ActiveState=inactive
SubState=dead
"""


def test_servicios_linux(monkeypatch):
    monkeypatch.setattr(agente, "_correr", lambda argv, timeout=30: SHOW)
    cfg = agente.Config("fresa", servicios=("dns", "web", "nada"), acciones=("dns", "nada"))
    dns, web, nada = agente._servicios_linux(cfg)
    assert (dns["estado"], dns["desde"], dns["controlable"]) == ("activo", agente.datetime.fromtimestamp(1763014981).astimezone().isoformat(timespec="minutes"), True)
    assert (web["estado"], web["controlable"]) == ("falló", False) and "exit-code" in web["detalle"]
    assert (nada["estado"], nada["controlable"]) == ("no existe", False)  # aunque esté en acciones


def test_detalle_de_tareas():
    assert agente._detalle_tarea({"estado": "Running", "resultado": 267009}) == "corriendo"
    assert agente._detalle_tarea({"estado": "Ready", "resultado": 0}) == "terminó bien"
    assert agente._detalle_tarea({"estado": "Ready", "resultado": 267011}) == "nunca ha corrido"
    assert agente._detalle_tarea({"estado": "Ready", "resultado": -1073741510}) == "terminó con código 0xc000013a"


@pytest.fixture
def suelto(monkeypatch):
    llamadas = []
    estado = {"dns": "activo"}

    def servicios(cfg):
        return [{"nombre": n, "estado": e, "detalle": "", "desde": None, "siguiente": None, "controlable": n in cfg.acciones}
                for n, e in estado.items()]

    def correr(argv, timeout=30):
        llamadas.append(argv)
        return ""

    monkeypatch.setattr(agente, "servicios", servicios)
    monkeypatch.setattr(agente, "_correr", correr)
    monkeypatch.setattr(agente, "WINDOWS", False)
    cfg = agente.Config("fresa", usuarios=("remi@example.com",), origenes=(PANEL,), servicios=("dns",), acciones=("dns",),
                        ordenes={"despertar": ("/usr/local/bin/wake",)})
    monkeypatch.setattr(agente._Agente, "cfg", cfg)
    s = ThreadingHTTPServer(("127.0.0.1", 0), agente._Agente)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_address[1]}", llamadas
    s.shutdown()


def test_identidad_y_origen(suelto):
    url, _ = suelto
    assert httpx.get(f"{url}/api/log?servicio=dns").status_code == 403  # sin tailscale serve
    assert httpx.get(f"{url}/api/log?servicio=dns", headers={"Tailscale-User-Login": "otra@example.com"}).status_code == 403
    assert httpx.get(f"{url}/api/log?servicio=dns", headers=YO).status_code == 200
    # Preflight: solo el panel puede mandar acciones desde un navegador
    ok = httpx.options(f"{url}/api/accion", headers={"Origin": PANEL, "Access-Control-Request-Method": "POST"})
    assert ok.status_code == 204 and ok.headers["Access-Control-Allow-Origin"] == PANEL
    ajeno = httpx.options(f"{url}/api/accion", headers={"Origin": "https://malo.example", "Access-Control-Request-Method": "POST"})
    assert ajeno.status_code == 403 and "Access-Control-Allow-Origin" not in ajeno.headers
    r = httpx.get(f"{url}/api/log?servicio=dns", headers={**YO, "Origin": "https://malo.example"})
    assert "Access-Control-Allow-Origin" not in r.headers  # el navegador no le deja leer la respuesta


def test_sirve_la_pagina_solo_si_se_pide(suelto, monkeypatch, tmp_path):
    url, _ = suelto
    for ruta in ("/", "/web/js/util.js", "/api/maquinas"):
        assert httpx.get(f"{url}{ruta}", headers=YO).status_code == 404, ruta
    web = Path(agente.__file__).with_name("web")
    cfg = replace(agente._Agente.cfg, pagina=web, panel=PANEL, agentes={"horno": PANEL})
    monkeypatch.setattr(agente._Agente, "cfg", cfg)
    monkeypatch.setattr(agente._Agente, "web", agente.estaticos(web))
    monkeypatch.setattr(agente._Agente, "csp", agente.csp([PANEL]))
    r = httpx.get(url, headers=YO)
    assert r.text.startswith("<!doctype html>") and f"connect-src 'self' {PANEL};" in r.headers["Content-Security-Policy"]
    assert httpx.get(f"{url}/web/js/util.js", headers=YO).status_code == 200
    assert httpx.get(f"{url}/web/../agente.py", headers=YO).status_code == 404
    assert httpx.get(f"{url}/api/maquinas", headers=YO).json() == {"local": "fresa", "agentes": {"horno": PANEL}, "panel": PANEL}
    assert httpx.get(url).status_code == 403  # sin tailscale serve


def test_pagina_y_panel_van_juntos(tmp_path):
    ruta = tmp_path / "agente.toml"
    web = json.dumps(str(tmp_path))
    ruta.write_text(f'pagina = {web}\npanel = "https://horno.ts.net:8093"\n', "utf-8")
    assert agente.cargar(ruta).pagina == tmp_path
    for malo in (f"pagina = {web}", 'panel = "https://horno.ts.net:8093"', f'pagina = {web}\npanel = "https://horno.ts.net/x; script-src *"',
                 'pagina = "/no/existe"\npanel = "https://horno.ts.net:8093"'):
        ruta.write_text(malo, "utf-8")
        with pytest.raises(SystemExit):
            agente.cargar(ruta)


def test_acciones_en_lista_blanca(suelto):
    url, llamadas = suelto
    pedir = lambda **c: httpx.post(f"{url}/api/accion", headers=YO, json=c)  # noqa: E731
    assert pedir(servicio="dns", accion="reiniciar").status_code == 200
    assert llamadas[-1] == ["systemctl", "--no-ask-password", "restart", "dns.service"]
    assert pedir(servicio="dns", accion="borrar").status_code == 400
    assert pedir(servicio="ssh", accion="detener").status_code == 404  # no está en la lista
    assert pedir(servicio="../dns", accion="detener").status_code == 400
    assert httpx.post(f"{url}/api/accion", headers=YO, data={"servicio": "dns"}).status_code == 400  # formulario: sin preflight
    r = httpx.post(f"{url}/api/orden", headers=YO, json={"orden": "despertar"})
    assert r.status_code == 200 and llamadas[-1] == ["/usr/local/bin/wake"]  # el comando fijo, sin nada de la petición
    assert httpx.post(f"{url}/api/orden", headers=YO, json={"orden": "rm"}).status_code == 404


def test_recursos_de_esta_maquina():
    r = agente.recursos()
    assert 0 <= r["cpu"] <= 100 and 0 < r["ram_libre_gb"] <= r["ram_total_gb"] and r["disco"]["total_gb"] > 0


def test_orden_real(tmp_path, monkeypatch):
    cfg = agente.Config("fresa", ordenes={"hola": (sys.executable, "-c", "print('hola')")})
    assert agente.orden(cfg, "hola") == {"orden": "hola", "salida": "hola"}


def test_historial_solo_con_las_series_de_la_maquina(monkeypatch):
    for k in agente._historial:
        monkeypatch.setitem(agente._historial, k, agente.deque(maxlen=agente.MUESTRAS))
    monkeypatch.setattr(agente, "_gpu", lambda: None)  # sin GPU: ni uso ni VRAM en las gráficas
    agente._muestra()
    agente._muestra()
    h = agente.historial()
    assert len(h["t"]) == len(h["cpu"]) == len(h["ram"]) == 2 and "gpu" not in h and "vram" not in h
    assert agente.recursos()["gpu"] is None


def test_proyecto_y_ntfy_en_la_configuracion(tmp_path):
    archivo = tmp_path / "a.toml"
    archivo.write_text('ntfy = "~/ntfy.env"\n[proyecto]\nadguardhome = "spidernet"\n"mapo-*" = "mapo"\n', "utf-8")
    cfg = agente.cargar(archivo)
    assert cfg.ntfy == agente.Path("~/ntfy.env").expanduser()
    assert [agente.proyecto_de(cfg, n) for n in ("adguardhome", "mapo-respaldo", "cola")] == ["spidernet", "mapo", "bakery"]
    archivo.write_text('[proyecto]\nx = "dos palabras"\n', "utf-8")
    with pytest.raises(SystemExit):
        agente.cargar(archivo)


def test_latidos_y_su_estado(tmp_path):
    assert [agente.horas(x) for x in ("10m", "6h", "1d", "1.5h")] == [1 / 6, 6, 24, 1.5]
    for malo in ("", "1", "0h", "1w", "-1h", "400d"):
        with pytest.raises(ValueError):
            agente.horas(malo)
    agente.escribir_latido(tmp_path, "tabularium", "diario", 24, 0)
    agente.escribir_latido(tmp_path, "mapo", "respaldo", 24, 2, unidad="respaldo", aviso_falla=False)
    agente.escribir_latido(tmp_path, "bakery", "analizar", 1 / 6, 0)
    (tmp_path / "roto.json").write_text("{", "utf-8")
    with pytest.raises(ValueError):
        agente.escribir_latido(tmp_path, "a b", "x", 1, 0)
    assert not list(tmp_path.glob(".*.tmp"))
    cfg = agente.Config("fresa", latidos=tmp_path)
    ahora = agente.time.time()
    estados = lambda t: {l["proceso"]: l["estado"] for l in agente.latidos(cfg, t)}  # noqa: E731
    assert estados(ahora) == {"analizar": "bien", "respaldo": "falló", "diario": "bien", "roto": "falló"}
    # Cada 10 min: atrasado pasada la hora y 10 min; diario: pasadas 36 h
    assert estados(ahora + 3600)["analizar"] == "bien" and estados(ahora + 4300)["analizar"] == "atrasado"
    assert estados(ahora + 35 * 3600)["diario"] == "bien" and estados(ahora + 37 * 3600)["diario"] == "atrasado"
    mapo = next(l for l in agente.latidos(cfg, ahora) if l["proyecto"] == "mapo")
    assert (mapo["unidad"], mapo["aviso_falla"], mapo["detalle"]) == ("respaldo", False, "cada 1 d · terminó con código 2")


def test_historial_de_corridas(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "TOPE_CORRIDAS", 3)
    cfg = agente.Config("fresa", latidos=tmp_path)
    antes = agente.datetime.fromtimestamp(agente.time.time() - 90)
    for codigo in range(5):
        agente.escribir_latido(tmp_path, "mapo", "respaldo", 24, codigo, inicio=antes, resumen="  una\nlínea " + "x" * 300)
    archivo = tmp_path / "mapo.respaldo.jsonl"
    assert len(archivo.read_text("utf-8").splitlines()) == 3  # con tope
    archivo.write_text(archivo.read_text("utf-8") + 'roto\n[]\n{"fin": "ayer", "codigo": 0}\n'
                       '{"inicio": "2026-11-24T10:00:00-06:00", "fin": "2026-11-24T09:00:00-06:00", "codigo": 0}\n', "utf-8")
    codigo, d = agente.atender(cfg, "GET", "/api/corridas", {"servicio": ["mapo-respaldo"]})
    assert codigo == 200 and [c["codigo"] for c in d["corridas"]] == [0, 4, 3, 2]  # la última primero, sin las rotas
    assert d["corridas"][0]["duracion_s"] is None  # el reloj se ajustó a media corrida
    assert 89 <= d["corridas"][1]["duracion_s"] <= 92
    assert d["corridas"][1]["resumen"].startswith("una línea x") and len(d["corridas"][1]["resumen"]) == agente.MAX_RESUMEN
    assert [l["proceso"] for l in agente.latidos(cfg)] == ["respaldo"]  # el .jsonl no es un latido
    assert 89 <= agente.latidos(cfg)[0]["duracion_s"] <= 92
    for nombre, esperado in (("otro", 404), ("../x", 400), ("", 400)):
        assert agente.atender(cfg, "GET", "/api/corridas", {"servicio": [nombre]})[0] == esperado
    # Un latido de antes del historial: sin inicio ni .jsonl
    (tmp_path / "viejo.x.json").write_text('{"proyecto": "viejo", "proceso": "x", "unidad": "x", "codigo": 0, "cada_h": 24, '
                                           '"fin": "2026-11-24T10:00:00-06:00"}', "utf-8")
    assert agente.corridas(cfg, "x")["corridas"] == []
    # Sin poder escribir el historial, el latido queda igual
    (tmp_path / "doll.sentido.jsonl").mkdir()
    assert agente.escribir_latido(tmp_path, "doll", "sentido", 24, 0).exists()


def test_servicios_agrupados_por_proyecto(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "WINDOWS", False)
    monkeypatch.setattr(agente, "_servicios_linux", lambda cfg: [
        {"nombre": n, "estado": e, "detalle": "", "desde": None, "siguiente": None, "controlable": False}
        for n, e in (("adguardhome", "activo"), ("tabularium-respaldo", "detenido"), ("ssh", "activo"))])
    agente.escribir_latido(tmp_path, "tabularium", "respaldo", 24, 1)
    agente.escribir_latido(tmp_path, "tabularium", "diario", 24, 0)  # unidad de usuario: no está en `servicios`
    cfg = agente.Config("fresa", latidos=tmp_path, proyectos=(("adguard*", "spidernet"),))
    s = {x["nombre"]: x for x in agente.servicios(cfg)}
    assert {n: (x["proyecto"], x["estado"], x.get("proceso")) for n, x in s.items()} == {
        "adguardhome": ("spidernet", "activo", None), "ssh": ("bakery", "activo", None),
        "tabularium-respaldo": ("tabularium", "falló", "respaldo"), "tabularium-diario": ("tabularium", "bien", "diario")}
    assert s["tabularium-diario"]["controlable"] is False


def test_de_que_depende_cada_proceso(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "WINDOWS", False)
    monkeypatch.setattr(agente, "_servicios_linux", lambda cfg: [
        {"nombre": "analizar", "estado": "detenido", "detalle": "", "desde": None, "siguiente": None, "controlable": True}])
    base = ["--cada", "1d", "--codigo", "0", "--carpeta", str(tmp_path)]
    agente.main(["latido", "bakery", "analizar", *base, "--unidad", "analizar", "--usa", "bakery.cola", "--usa", "bakery.bakers"])
    agente.main(["latido", "mapo", "respaldo", *base])
    s = {x["nombre"]: x["usa"] for x in agente.servicios(agente.Config("fresa", latidos=tmp_path))}
    assert s == {"analizar": ["bakery.cola", "bakery.bakers"], "mapo-respaldo": []}
    for malo in ("cola", "bakery.", "bakery.co la", "../x"):
        with pytest.raises(SystemExit):
            agente.main(["latido", "bakery", "analizar", *base, "--usa", malo])
    with pytest.raises(ValueError):
        agente.escribir_latido(tmp_path, "a", "b", 1, 0, usa=("a.b",) * (agente.MAX_USA + 1))
    # Escrito por otro (job.ps1, a mano): lo que no es un identificador se pierde y el latido sigue bien
    archivo = tmp_path / "mapo.respaldo.json"
    for crudo, esperado in ((["bakery.cola", 3, "x y"], ["bakery.cola"]), ("bakery.cola", []), (None, [])):
        archivo.write_text(agente.json.dumps({**agente.json.loads(archivo.read_text("utf-8")), "usa": crudo}), "utf-8")
        mapo = next(l for l in agente.latidos(agente.Config("fresa", latidos=tmp_path)) if l["proyecto"] == "mapo")
        assert (mapo["usa"], mapo["estado"]) == (esperado, "bien")


def test_log_de_una_unidad_de_usuario(tmp_path, monkeypatch):
    llamadas = []
    monkeypatch.setattr(agente, "WINDOWS", False)
    monkeypatch.setattr(agente, "_servicios_linux", lambda cfg: [])
    monkeypatch.setattr(agente, "_correr", lambda argv, timeout=30: llamadas.append(argv) or "renglón\n")
    agente.escribir_latido(tmp_path, "tabularium", "diario", 24, 0)
    assert agente.log(agente.Config("fresa", latidos=tmp_path), "tabularium-diario") == ["renglón"]
    assert llamadas[-1][1:4] == ["_SYSTEMD_USER_UNIT=tabularium-diario.service", "+", "USER_UNIT=tabularium-diario.service"]


def test_avisos_una_vez_por_cambio(tmp_path, monkeypatch):
    enviados = []
    monkeypatch.setattr(agente, "avisar", lambda cfg, titulo, *a, **k: enviados.append(titulo))
    monkeypatch.setattr(agente, "_avisados", {})
    cfg = agente.Config("fresa", latidos=tmp_path)
    ahora = agente.time.time()
    monkeypatch.setattr(agente, "_ARRANQUE", ahora - agente.GRACIA - 1)
    agente.escribir_latido(tmp_path, "tabularium", "diario", 24, 1)
    agente.escribir_latido(tmp_path, "tabularium", "oido", 1, 1, aviso_falla=False)  # su proyecto ya avisa la falla
    assert agente.revisar(cfg, ahora) == ["Bakery: tabularium · diario en fresa falló"]
    assert agente.revisar(cfg, ahora) == []  # el mismo estado no se repite
    agente.escribir_latido(tmp_path, "tabularium", "diario", 24, 0)
    assert agente.revisar(cfg, ahora) == ["Bakery: tabularium · diario en fresa volvió a terminar bien"]
    # Atrasado: se avisa aunque el proyecto avise sus fallas, pero no recién prendida la máquina
    agente.escribir_latido(tmp_path, "tabularium", "oido", 1, 0)
    tarde = ahora + 3 * 3600
    monkeypatch.setattr(agente, "_ARRANQUE", tarde - 60)
    assert agente.revisar(cfg, tarde) == []
    monkeypatch.setattr(agente, "_ARRANQUE", ahora)
    assert sorted(agente.revisar(cfg, tarde)) == ["Bakery: tabularium · oido en fresa no ha corrido"]


def test_latido_desde_systemd(tmp_path, monkeypatch):
    def leer():
        return agente.json.loads((tmp_path / "doll.sentido.json").read_text("utf-8"))["codigo"]
    base = ["latido", "doll", "sentido", "--cada", "1d", "--carpeta", str(tmp_path)]
    monkeypatch.setenv("SERVICE_RESULT", "exit-code")
    monkeypatch.setenv("EXIT_STATUS", "3")
    agente.main(base)
    assert leer() == 3
    monkeypatch.setenv("EXIT_STATUS", "SEGV")  # señal: no es número, cuenta como falla
    agente.main(base)
    assert leer() == 1
    monkeypatch.setenv("SERVICE_RESULT", "success")
    monkeypatch.setenv("EXIT_STATUS", "0")
    agente.main(base)
    assert leer() == 0
    # Con INVOCATION_ID, el inicio sale de systemd, del manager que corre esta misma invocación
    monkeypatch.setenv("INVOCATION_ID", "abc")
    monkeypatch.setattr(agente, "_correr", lambda argv, timeout=30: (
        f"InvocationID={'otra' if '--user' in argv else 'abc'}\nInactiveExitTimestamp=@{100 if '--user' in argv else 1763059600}\n"))
    agente.main(base)
    ultima = agente.json.loads((tmp_path / "doll.sentido.jsonl").read_text("utf-8").splitlines()[-1])
    assert agente.datetime.fromisoformat(ultima["inicio"]).timestamp() == 1763059600
    resumenes = [agente.json.loads(x)["resumen"] for x in (tmp_path / "doll.sentido.jsonl").read_text("utf-8").splitlines()]
    assert resumenes == ["exit-code 3", "exit-code SEGV", "", ""]
    monkeypatch.delenv("SERVICE_RESULT")
    with pytest.raises(SystemExit):
        agente.main(base)  # fuera de systemd, sin --codigo
    agente.main([*base, "--codigo", "0"])


# --- Despliegues (cd.sh) y en vivo ---

def _desp(tmp_path, proyecto="senku", **k):
    datos = {"modo": "manual", "etapa": "", "desplegado": "a" * 40, "pendiente": "", "motivo": "", **k}
    return agente.escribir_despliegue(tmp_path, proyecto, **datos)


def test_despliegues_en_la_configuracion(tmp_path):
    archivo = tmp_path / "a.toml"
    archivo.write_text('[despliegues]\nsenku = ["wsl", "-e", "/x/cd.sh", "senku"]\n', "utf-8")
    assert agente.cargar(archivo).despliegues == {"senku": ("wsl", "-e", "/x/cd.sh", "senku")}
    for malo in ('[despliegues]\nsenku = "/x/cd.sh senku"', '[despliegues]\n"a b" = ["x"]', '[despliegues]\nx = []'):
        archivo.write_text(malo, "utf-8")
        with pytest.raises(SystemExit):
            agente.cargar(archivo)


def test_estado_de_despliegue_y_su_fila(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "WINDOWS", False)
    monkeypatch.setattr(agente, "_servicios_linux", lambda cfg: [])
    assert _desp(tmp_path) is True and _desp(tmp_path) is False  # sin cambios no se reescribe (el panel reacciona a cada escritura)
    for malo in ({"modo": "siempre"}, {"etapa": "borrar"}, {"pendiente": "abc; rm"}):
        with pytest.raises(ValueError):
            _desp(tmp_path, **malo)
    cfg = agente.Config("fresa", latidos=tmp_path, despliegues={"senku": ("cd.sh", "senku")})
    # Antes del primer latido ya aparece, para poder desplegar
    (s,) = agente.servicios(cfg)
    assert (s["nombre"], s["proceso"], s["despliegue"]["controlable"], s["detalle"]) == ("senku-despliegue", "despliegue", True,
                                                                                          "manual · desplegado aaaaaaa")
    agente.escribir_latido(tmp_path, "senku", "despliegue", 1, 0)
    _desp(tmp_path, pendiente="b" * 40, motivo="modo manual")
    (s,) = agente.servicios(cfg)
    assert (s["estado"], s["detalle"]) == ("esperando", "manual · bbbbbbb espera visto bueno: modo manual")
    _desp(tmp_path, modo="auto", etapa="salud")
    assert agente.servicios(cfg)[0]["estado"] == "desplegando"
    # Una etapa de hace más de una hora: cd.sh murió a medias
    viejo = agente.despliegues(cfg, agente.time.time() + agente.ETAPA_VIEJA + 60)["senku"]
    assert viejo["etapa"] == "" and "a medias" in viejo["motivo"]
    (tmp_path / "cd" / "roto.json").write_text("{", "utf-8")
    assert list(agente.despliegues(cfg)) == ["senku"]
    (tmp_path / "cd" / "senku.log").write_text("uno\ndos\n", "utf-8")
    assert agente.log(cfg, "senku-despliegue") == ["uno", "dos"]  # el log de cd.sh, no el de la unidad


def test_desplegar_con_comando_fijo(tmp_path, monkeypatch):
    lanzados = []

    class Falso:
        def __init__(self, argv, **k):
            lanzados.append(argv)
            k["stdout"].write(b"arranco\n")

        def poll(self):
            return None  # sigue corriendo

        def wait(self):
            return 0

    monkeypatch.setattr(agente.subprocess, "Popen", Falso)
    monkeypatch.setattr(agente, "_lanzados", {})
    cfg = agente.Config("fresa", latidos=tmp_path, despliegues={"senku": ("/x/cd.sh", "senku")})
    assert agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "senku", "accion": "auto"})[0] == 202
    assert lanzados == [["/x/cd.sh", "senku", "--modo", "auto"]]
    assert agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "senku", "accion": "desplegar"})[0] == 409
    assert agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "otro", "accion": "desplegar"})[0] == 404
    assert agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "senku", "accion": "--force"})[0] == 400
    assert (tmp_path / "cd" / "senku.log").read_text("utf-8") == "arranco\n"  # su salida va al log que se ve en vivo


def test_desplegar_por_systemd(tmp_path, monkeypatch):
    """En la Pi: arranca la unidad del proyecto y la acción, sin sufijos ni log propio (ProtectSystem=strict)."""
    corridas = []

    def run(argv, **k):
        corridas.append(argv)
        return subprocess.CompletedProcess(argv, 1 if "otro" in argv[-1] else 0, "", "Access denied")

    monkeypatch.setattr(agente.subprocess, "run", run)
    cfg = agente.Config("yi", latidos=tmp_path, despliegues={"tabularium": ("systemd",), "otro": ("systemd",)})
    assert agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "tabularium", "accion": "desplegar"})[0] == 202
    assert corridas == [["systemctl", "--no-ask-password", "start", "--no-block", "bakery-cd-desplegar@tabularium.service"]]
    codigo, cuerpo = agente.atender(cfg, "POST", "/api/despliegue", {}, {"proyecto": "otro", "accion": "auto"})
    assert codigo == 502 and "Access denied" in cuerpo["error"]  # polkit dijo que no: se ve en el panel
    assert not (tmp_path / "cd").exists()


def test_seguir_un_log(tmp_path):
    archivo = tmp_path / "x.log"
    assert agente._seguir(archivo, None) == (0, [], True)  # aún no existe
    archivo.write_bytes(b"uno\ndos\ntr")
    pos, renglones, cero = agente._seguir(archivo, None)
    assert (renglones, cero) == (["uno", "dos"], True)
    with archivo.open("ab") as f:
        f.write(b"es\ncuatro\n")
    pos, renglones, cero = agente._seguir(archivo, pos)
    assert (renglones, cero) == (["tres", "cuatro"], False)
    assert agente._seguir(archivo, pos)[1:] == ([], False)
    archivo.write_bytes(b"recortado\n")  # cd.sh lo recorta: vuelve a empezar
    assert agente._seguir(archivo, pos)[1:] == (["recortado"], True)
    archivo.write_bytes(b"x" * 70000 + b"\nfinal\n")  # grande: solo la cola, sin el renglón cortado
    assert agente._seguir(archivo, None)[1] == ["final"]


def test_eventos_de_cambio_y_de_log(tmp_path):
    _desp(tmp_path)
    cfg = agente.Config("fresa", latidos=tmp_path)
    (tmp_path / "cd" / "senku.log").write_text("antes\n", "utf-8")
    flujo = agente.eventos(cfg, "senku", vida=5, cada=0.05)
    assert next(flujo).startswith("retry:")
    assert next(flujo) == agente._evento("log", {"renglones": ["antes"], "desde_cero": True})
    with (tmp_path / "cd" / "senku.log").open("a", encoding="utf-8") as f:
        f.write("desplegando\n")
    assert next(flujo) == agente._evento("log", {"renglones": ["desplegando"], "desde_cero": False})
    agente.time.sleep(0.02)
    _desp(tmp_path, etapa="desplegar")
    assert next(flujo) == agente._evento("cambio", {})


def test_aviso_de_commit_que_espera(tmp_path, monkeypatch):
    enviados = []
    monkeypatch.setattr(agente, "avisar", lambda cfg, titulo, *a, **k: enviados.append(titulo))
    monkeypatch.setattr(agente, "_avisados", {})
    cfg = agente.Config("fresa", latidos=tmp_path)
    _desp(tmp_path, pendiente="b" * 40, motivo="modo manual")
    assert agente.revisar(cfg) == ["Bakery: senku espera visto bueno en fresa"]
    assert agente.revisar(cfg) == []  # el mismo commit no se repite
    _desp(tmp_path, pendiente="c" * 40, motivo="toca db.py")
    assert agente.revisar(cfg) == ["Bakery: senku espera visto bueno en fresa"]
    _desp(tmp_path)
    assert agente.revisar(cfg) == [] and "senku.espera" not in agente._avisados


def test_en_vivo_por_http(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "EN_VIVO_VIDA", 0.3)
    _desp(tmp_path)
    cfg = agente.Config("fresa", usuarios=("remi@example.com",), origenes=(PANEL,), latidos=tmp_path)
    monkeypatch.setattr(agente._Agente, "cfg", cfg)
    s = ThreadingHTTPServer(("127.0.0.1", 0), agente._Agente)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{s.server_address[1]}{agente.EN_VIVO}"
    try:
        assert httpx.get(url).status_code == 403
        assert httpx.get(f"{url}?log=otro", headers=YO).status_code == 404
        r = httpx.get(f"{url}?log=senku", headers={**YO, "Origin": PANEL}, timeout=5)
        assert r.headers["Content-Type"].startswith("text/event-stream") and r.headers["Access-Control-Allow-Origin"] == PANEL
        assert r.text.startswith("retry: 3000") and "event: log" in r.text
    finally:
        s.shutdown()


def test_usa_descripcion_y_sueltos(tmp_path, monkeypatch):
    archivo = tmp_path / "a.toml"
    archivo.write_text('[usa]\ncola = ["bakery.bakers"]\n"mapo-*" = ["bakery.wsl-debian"]\n', "utf-8")
    cfg = agente.cargar(archivo)
    assert cfg.usa == (("cola", ("bakery.bakers",)), ("mapo-*", ("bakery.wsl-debian",)))
    archivo.write_text('[usa]\ncola = ["bakers"]\n', "utf-8")  # sin proyecto
    with pytest.raises(SystemExit):
        agente.cargar(archivo)
    monkeypatch.setattr(agente, "WINDOWS", True)
    tareas = [{"nombre": "cola", "estado": "Running", "resultado": 267009, "inicio": None, "siguiente": None, "descripcion": "Baja reels"},
              {"nombre": "mapo-ocr", "estado": "Ready", "resultado": 0, "inicio": None, "siguiente": None, "descripcion": ""},
              {"nombre": "mapo-mal", "estado": "Ready", "resultado": 1, "inicio": None, "siguiente": None, "descripcion": ""},
              {"nombre": "mapo-respaldo", "estado": "Ready", "resultado": 0, "inicio": None, "siguiente": None, "descripcion": ""}]
    monkeypatch.setattr(agente, "_ps", lambda c, t=30: agente.json.dumps(tareas))
    lat = tmp_path / "lat"
    lat.mkdir()
    agente.escribir_latido(lat, "mapo", "respaldo", 24, 0, usa=("bakery.wsl-debian", "mapo.db"))
    cfg = agente.Config("fresa", latidos=lat, usa=cfg.usa, proyectos=(("mapo-*", "mapo"),))
    s = {x["nombre"]: x for x in agente.servicios(cfg)}
    assert (s["cola"]["usa"], s["cola"]["descripcion"]) == (["bakery.bakers"], "Baja reels")
    assert s["mapo-respaldo"]["usa"] == ["bakery.wsl-debian", "mapo.db"]  # sin repetir lo del latido
    # Un trabajo de una vez que terminó bien va aparte; uno que falló o un proceso con latido, no
    assert [s[n]["suelto"] for n in ("cola", "mapo-ocr", "mapo-mal", "mapo-respaldo")] == [False, True, False, False]


def test_enlaces_en_vivo(tmp_path, monkeypatch):
    """De `tailscale serve` y del /config de un túnel, con su proyecto por `[puertos]` y si su destino responde."""
    from http.server import BaseHTTPRequestHandler

    class Falso(BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.send_response(401 if self.path == "/" else 404)
            self.end_headers()

        def do_GET(self):
            cuerpo = json.dumps({"config": {"ingress": [
                {"hostname": "mapo.ejemplo.dev", "path": None, "service": f"http://127.0.0.1:{vivo}"},
                {"hostname": "mimbre.ejemplo.dev", "path": "^/entrega$", "service": "http://127.0.0.1:9"},
                {"hostname": "raro.ejemplo.dev", "path": "^/a.*", "service": "http_status:404"},
                {"hostname": "", "service": "http_status:404"}]}}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(cuerpo)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Falso) as s:
        vivo = s.server_address[1]
        threading.Thread(target=s.serve_forever, daemon=True).start()
        serve = {"Web": {"pc.ts.net:443": {"Handlers": {"/": {"Proxy": f"http://127.0.0.1:{vivo}"}}},
                         "pc.ts.net:8091": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9"}}}},
                 "AllowFunnel": {"pc.ts.net:8091": True}}
        monkeypatch.setattr(agente, "_correr", lambda argv, timeout=30: json.dumps(serve))
        archivo = tmp_path / "a.toml"
        archivo.write_text(f'tuneles = ["http://127.0.0.1:{vivo}"]\n[puertos]\n{vivo} = "mapo.web"\n9 = "bakery"\n', "utf-8")
        cfg = agente.cargar(archivo)
        res = agente.enlaces(cfg)
        s.shutdown()
    por_url = {x["url"]: x for x in res["enlaces"]}
    assert res["errores"] == []
    assert set(por_url) == {"https://pc.ts.net", "https://pc.ts.net:8091", "https://mapo.ejemplo.dev",
                            "https://mimbre.ejemplo.dev/entrega", "https://raro.ejemplo.dev"}
    assert (por_url["https://pc.ts.net"]["alcance"], por_url["https://pc.ts.net"]["estado"], por_url["https://pc.ts.net"]["codigo"]) == ("tailnet", "responde", 401)
    assert (por_url["https://pc.ts.net:8091"]["alcance"], por_url["https://pc.ts.net:8091"]["via"]) == ("público", "funnel")
    assert por_url["https://pc.ts.net:8091"]["estado"] == "no responde"
    assert (por_url["https://mapo.ejemplo.dev"]["proyecto"], por_url["https://mapo.ejemplo.dev"]["servicio"]) == ("mapo", "web")
    assert (por_url["https://mimbre.ejemplo.dev/entrega"]["proyecto"], por_url["https://mimbre.ejemplo.dev/entrega"]["servicio"]) == ("bakery", "")
    assert por_url["https://raro.ejemplo.dev"]["patron"] == "^/a.*" and por_url["https://raro.ejemplo.dev"]["estado"] is None
    for malo in ('tuneles = ["http://10.0.0.2:20241"]', '[puertos]\nweb = "mapo"', '[puertos]\n80 = "a b"'):
        archivo.write_text(malo, "utf-8")
        with pytest.raises(SystemExit):
            agente.cargar(archivo)
    # Sin tailscale ni túnel: lo dice en vez de fallar
    monkeypatch.setattr(agente, "_correr", lambda *a, **k: (_ for _ in ()).throw(agente.AgenteError("no hay tailscale", 502)))
    res = agente.enlaces(agente.Config("pc", tuneles=("http://127.0.0.1:9",)))
    assert res["enlaces"] == [] and len(res["errores"]) == 2


def test_aviso_de_maquina_sin_conexion(monkeypatch):
    monkeypatch.setattr(agente, "_avisados", {})
    monkeypatch.setattr(agente, "_sin_conexion", {})
    sale, linea, enviados = [True], {"pixi": True}, []
    monkeypatch.setattr(agente, "_en_linea", lambda: linea)
    monkeypatch.setattr(agente, "avisar", lambda cfg, titulo, *a, **k: enviados.append(titulo) or sale[0])
    cfg = agente.Config("fresa", vigila=("pixi",), ntfy=agente.Path("x"))
    assert agente.revisar_maquinas(cfg, 1000) == []
    linea["pixi"] = False
    assert agente.revisar_maquinas(cfg, 1300) == []
    linea["pixi"] = True  # un reinicio corto no avisa
    assert agente.revisar_maquinas(cfg, 1600) == []
    linea.clear()  # fuera del tailnet cuenta igual
    assert agente.revisar_maquinas(cfg, 2000) == []
    sale[0] = False  # ntfy no responde: se vuelve a intentar
    assert agente.revisar_maquinas(cfg, 2600) == [] and len(enviados) == 1
    sale[0] = True
    assert agente.revisar_maquinas(cfg, 2900) == ["Bakery: pixi está sin conexión"]
    assert agente.revisar_maquinas(cfg, 3200) == []  # una sola vez
    linea["pixi"] = True
    assert agente.revisar_maquinas(cfg, 3500) == ["Bakery: pixi volvió"]
    assert agente.revisar_maquinas(cfg, 3800) == []


def test_aviso_de_servicio_que_no_corre(monkeypatch):
    monkeypatch.setattr(agente, "_avisados", {})
    monkeypatch.setattr(agente, "_detenidos", {})
    lista, enviados = [{"nombre": "cola", "estado": "activo", "detalle": "corriendo", "desde": None}], []
    monkeypatch.setattr(agente, "servicios", lambda cfg: lista)
    monkeypatch.setattr(agente, "avisar", lambda cfg, titulo, *a, **k: enviados.append(titulo) or True)
    cfg = agente.Config("pixi", siempre=("cola", "panel"), ntfy=agente.Path("x"))
    assert agente.revisar_servicios(cfg, 1000) == []  # el panel no existe: espera CAIDA antes de avisar
    lista[0].update(estado="detenido", detalle="terminó bien")
    assert agente.revisar_servicios(cfg, 1700) == ["Bakery: panel no está corriendo en pixi"]
    assert agente.revisar_servicios(cfg, 2400) == ["Bakery: cola no está corriendo en pixi"]
    assert agente.revisar_servicios(cfg, 3000) == []  # una sola vez
    lista[0]["estado"] = "activo"
    assert agente.revisar_servicios(cfg, 3300) == ["Bakery: cola corre otra vez en pixi"]
    assert agente.revisar_servicios(agente.Config("pixi"), 9000) == []  # sin `siempre`, ni pregunta


def test_en_linea_lee_tailscale(monkeypatch):
    estado = {"Self": {"Online": True}, "Peer": {"k": {"DNSName": "Pixi.red.ts.net.", "Online": True}, "j": {"DNSName": "tel.red.ts.net."}}}
    monkeypatch.setattr(agente, "_correr", lambda *a: json.dumps(estado))
    assert agente._en_linea() == {"pixi": True, "tel": False}
    estado["Self"]["Online"] = False  # la que está sin red es esta: no se juzga a nadie
    assert agente._en_linea() is None


def test_red_sin_direcciones_ni_duenos(monkeypatch):
    estado = {"Self": {"DNSName": "fresa.red.ts.net.", "OS": "linux", "Online": True, "TailscaleIPs": ["100.1.2.3"]},
              "Peer": {"k": {"DNSName": "Pixi.red.ts.net.", "OS": "windows", "Online": True, "LastSeen": "0001-01-01T00:00:00Z", "UserID": 7},
                       "j": {"DNSName": "cel.red.ts.net.", "OS": "android", "Online": False, "LastSeen": "2026-12-01T10:00:00Z"}}}
    monkeypatch.setattr(agente, "_correr", lambda *a: json.dumps(estado))
    r = agente.red(agente.Config("fresa"))
    assert [(m["nombre"], m["en_linea"], m["visto"]) for m in r["maquinas"]] == [
        ("fresa", True, None), ("cel", False, "2026-12-01T10:00:00Z"), ("pixi", True, None)]
    assert r["dns"] is None and r["errores"] == [] and "100.1" not in json.dumps(r) and "ts.net" not in json.dumps(r)
    monkeypatch.setattr(agente, "_correr", lambda *a: (_ for _ in ()).throw(agente.AgenteError("no hay tailscale", 502)))
    r = agente.red(agente.Config("fresa"))
    assert r["maquinas"] == [] and r["errores"] == ["no hay tailscale"]


def test_adguard_solo_totales_y_sin_insistir(tmp_path, monkeypatch):
    pedidos, bien = [], [True]

    class Guardia(BaseHTTPRequestHandler):
        def do_GET(self):
            pedidos.append((self.path, self.headers.get("Authorization")))
            self.send_response(200 if bien[0] else 401)
            self.end_headers()
            if bien[0]:
                self.wfile.write(json.dumps({"time_units": "days", "dns_queries": [100, 40], "blocked_filtering": [9, 4],
                                             "replaced_safebrowsing": [1, 1], "replaced_parental": [0, 0],
                                             "top_queried_domains": [{"secreto.example": 3}]}).encode())

        def log_message(self, *a):
            pass
    s = ThreadingHTTPServer(("127.0.0.1", 0), Guardia)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setattr(agente, "_correr", lambda *a: "{}")
    monkeypatch.setattr(agente, "_rechazo", [])
    archivo = tmp_path / "adguard"
    archivo.write_text(f"ADGUARD_URL=http://127.0.0.1:{s.server_address[1]}\nADGUARD_USUARIO=a\nADGUARD_CLAVE=b=c\n", "utf-8")
    cfg = agente.Config("fresa", adguard=archivo)
    r = agente.red(cfg)
    assert r["dns"] == {"consultas": 40, "bloqueadas": 5, "dias": 2, "consultas_todo": 140, "bloqueadas_todo": 15}
    assert pedidos == [("/control/stats", "Basic YTpiPWM=")] and "secreto" not in json.dumps(r)
    bien[0] = False
    assert agente.red(cfg)["errores"] == ["AdGuard respondió 401"]
    assert agente.red(cfg)["dns"] is None and len(pedidos) == 2  # con el mismo archivo no vuelve a preguntar
    s.shutdown()
    archivo.write_text("ADGUARD_URL=http://10.0.0.2:80\nADGUARD_USUARIO=a\nADGUARD_CLAVE=b\n", "utf-8")  # la clave no sale de la máquina
    monkeypatch.setattr(agente, "_rechazo", [])
    assert "loopback" in agente.red(cfg)["errores"][0]


def test_peso_de_las_carpetas(tmp_path, monkeypatch):
    monkeypatch.setattr(agente, "_pesos", {})
    (tmp_path / "a" / "b").mkdir(parents=True)
    (tmp_path / "a" / "x").write_bytes(b"0" * 3000)
    (tmp_path / "a" / "b" / "y").write_bytes(b"0" * 500)
    (tmp_path / "z").write_bytes(b"0" * 70)
    assert (agente._pesa(tmp_path / "a"), agente._pesa(tmp_path / "z"), agente._pesa(tmp_path / "nada")) == (3500, 70, 0)
    archivo = tmp_path / "c.toml"
    archivo.write_text(f"[carpetas]\nModelos = '{(tmp_path / 'a').as_posix()}'\n'Mis cosas' = ['{(tmp_path / 'z').as_posix()}']\n", "utf-8")
    cfg = agente.cargar(archivo)
    assert "carpetas" not in agente.recursos()["disco"]  # sin pesar todavía, no hay ceros que confundan
    monkeypatch.setattr(agente, "_pesa", lambda r: 2_400_000_000)
    agente.pesar(cfg)
    assert [(c["nombre"], c["gb"]) for c in agente.recursos()["disco"]["carpetas"]] == [("Modelos", 2.4), ("Mis cosas", 2.4)]
    for malo in ("[carpetas]\nx = 3", "[carpetas]\nx = []", '[carpetas]\n"<b>" = "/tmp"', "adguard = 3"):
        archivo.write_text(malo, "utf-8")
        with pytest.raises(SystemExit):
            agente.cargar(archivo)
