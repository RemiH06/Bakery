"""Reglas de la ciudad (web/js/ciudad/estados.js) contra los estados que de verdad reporta el agente, y su modelo contra ellas."""
import gzip
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from bakers import agente

WEB = Path(agente.__file__).with_name("web")
REGLAS = WEB / "js" / "ciudad" / "estados.js"


def _s(proyecto, proceso, estado, **mas):
    return {"nombre": f"{proyecto}-{proceso}", "proyecto": proyecto, "proceso": proceso, "estado": estado, "suelto": False, **mas}


def _servicio(nombre, proyecto):
    return {"nombre": nombre, "proyecto": proyecto, "estado": "activo", "suelto": False}


PIXILATE = {"nombre": "pixilate", "lado": "meseta", "muda": False, "servicios": [
    _s("bakery", "bakers", "activo"), _s("bakery", "algo-nuevo", "activo"), _s("bakery", "respaldo", "atrasado", detalle="cada 1 d · hace 2 d"),
    _s("linneo", "despliegue", "desplegando"), _s("linneo", "salud", "bien", detalle="cada 1 h · terminó bien"), _s("un-proyecto-nuevo", "salud", "bien"),
    {"nombre": "linneo-build", "proyecto": "linneo", "estado": "detenido", "suelto": True}]}
PI = {"nombre": "frambuesa-yi", "lado": "penon", "muda": False, "servicios": [
    _s("tabularium", "diario", "falló", detalle="cada 1 d · terminó con código 1"), _s("tabularium", "despliegue", "esperando"),
    _servicio("cloudflared-tabularium", "tabularium"), _servicio("ssh", "bakery"), _servicio("adguardhome", "spidernet"), _servicio("ntfy", "bakery")]}


@pytest.fixture(scope="module")
def reglas():
    """Todo en un solo arranque de node: en Aerilate cada uno tarda unos 5 s."""
    if not shutil.which("node"):
        pytest.skip("sin node")
    del_agente = sorted({*agente._ESTADO_TAREA.values(), *agente._ESTADO_UNIDAD.values(), "sin latido", "esperando", "desplegando",
                         "no existe", *(agente._estado_latido(c, edad, 24) for c, edad in ((0, 1), (0, 99), (1, 1)))})
    servicios = [{"nombre": "viejo", "suelto": True, "estado": "detenido"}, {"nombre": "roto", "suelto": True, "estado": "falló"},
                 {"nombre": "web", "suelto": False, "estado": "detenido"}]
    codigo = f"""const e = await import({json.dumps(REGLAS.as_uri())}), pix = {json.dumps(PIXILATE)}, pi = {json.dumps(PI)};
        const ver = (ms) => {{
          const c = e.repartir(ms), de = (f) => Object.fromEntries(Object.values(c).map(x => [x.id, f(x)]));
          return {{ animos: de(x => x.animo), procesos: de(x => x.procesos.map(e.clave)), pendientes: e.pendientes(c).map(s => [s.edificio, e.clave(s), s.animo]) }};
        }};
        console.log(JSON.stringify({{
          animos: Object.fromEntries({json.dumps(del_agente)}.map(s => [s, e.animo(s)])), nuevo: e.animo("algo nuevo"),
          peores: [["quieto", "espera", "corre"], ["corre", "atrasado", "fallo"], []].map(e.peor),
          vecinos: e.vecinos({json.dumps(servicios)}).map(s => s.nombre), textos: Object.keys(e.TEXTO),
          ciudad: ver([pix, pi]), sinPi: ver([pix, {{ ...pi, muda: true }}]), vacia: ver([]) }}))"""
    r = subprocess.run(["node", "--input-type=module", "-"], input=codigo, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_que_dice_cada_estado(reglas):
    animos = reglas["animos"]
    assert {s for s, a in animos.items() if a == "fallo"} == {"falló", "no existe"}  # solo falla lo que falló
    assert (animos["activo"], animos["bien"], animos["atrasado"], animos["esperando"]) == ("corre", "quieto", "atrasado", "espera")
    assert reglas["nuevo"] == "fallo"  # lo desconocido llama la atención, no se duerme
    assert reglas["peores"] == ["espera", "fallo", "descansa"]  # un edificio muestra lo más urgente
    assert reglas["vecinos"] == ["roto", "web"]  # lo de una vez que ya acabó no sale; lo que falló, sí
    assert set(animos.values()) <= set(reglas["textos"])


def test_cada_proceso_en_su_edificio(reglas):
    p = reglas["ciudad"]["procesos"]
    assert p["archivo"] == ["tabularium.diario", "tabularium.despliegue"]
    assert (p["caldera"], p["central"]) == (["bakery.algo-nuevo"], ["un-proyecto-nuevo.salud"])  # lo que no se conoce también se ve
    assert (p["tunel"], p["correos"]) == (["tabularium.cloudflared-tabularium"], ["bakery.ntfy"])
    assert p["garita"] == ["bakery.ssh", "spidernet.adguardhome"]
    assert p["linneo"] == ["linneo.despliegue", "linneo.salud"]
    assert p["estacion"] == ["tabularium.despliegue", "linneo.despliegue"]  # los ve pasar todos
    assert p["reloj"] == ["tabularium.diario", "bakery.respaldo", "linneo.salud"]  # lo que tiene horario


def test_lo_urgente_se_ve_y_se_cuenta_una_vez(reglas):
    c = reglas["ciudad"]
    assert {i: c["animos"][i] for i in ("archivo", "estacion", "linneo", "silos")} == {"archivo": "fallo", "estacion": "espera", "linneo": "corre", "silos": "atrasado"}
    assert c["animos"]["reloj"] == "atrasado"  # la torre dice que algo va tarde, no que algo falló
    assert c["pendientes"] == [["archivo", "tabularium.diario", "fallo"], ["silos", "bakery.respaldo", "atrasado"], ["archivo", "tabularium.despliegue", "espera"]]


def test_una_maquina_callada_apaga_su_mitad(reglas):
    """Lo último que dijo no cuenta como falla de ahora: la noticia es que no contesta."""
    c = reglas["sinPi"]
    assert {i for i, a in c["animos"].items() if a == "nadie"} == {"archivo", "correos", "garita", "reloj"}
    assert c["pendientes"] == [["silos", "bakery.respaldo", "atrasado"]] and c["animos"]["linneo"] == "corre"
    assert not reglas["vacia"]["pendientes"] and set(reglas["vacia"]["animos"]) == set(c["animos"])


def test_cada_modelo_tiene_su_pintura():
    """Las hojas de acuarela que pide cada `.bin` existen y el servidor las entrega; si falta una, la escena no abre."""
    servidos, pedidas = agente.estaticos(WEB), set()
    for x in (WEB / "modelos").glob("*.bin"):
        crudo = gzip.decompress(x.read_bytes())
        cab = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
        assert x.stem == "siembra" or cab["capas"], x.name  # la siembra usa las de la ciudad
        pedidas |= {f"modelos/capas/{n}" for n in [*cab.get("capas", []), cab.get("grano")] if n}
    assert pedidas == {x for x in servidos if x.startswith("modelos/capas/")}  # ni falta una ni se queda una vieja


def test_el_modelo_trae_todos_los_edificios():
    """Cada edificio de la lista se puede tocar y tiene su lugar en `ciudad.bin`, y nada del modelo se queda sin cédula."""
    crudo = gzip.decompress((WEB / "modelos" / "ciudad.bin").read_bytes())
    cab = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
    lista = set(re.findall(r"^  (\w+): \{ nombre:", REGLAS.read_text(encoding="utf-8"), re.M))
    assert set(cab["secs"]) - {""} == lista == set(cab["ciudad"]["altos"])
    assert lista - {"tunel"} == set(cab["ciudad"]["plazas"])
