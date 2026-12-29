"""Lo que se oye en Bakerland: que cada aviso suene cuando es verdad y las veces que toca (web/js/ciudad/avisos.js), y las grabaciones."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from bakers import agente

WEB = Path(agente.__file__).with_name("web")
CIUDAD = WEB / "js" / "ciudad"
SONIDOS = WEB / "sonidos"


def correr(pasos):
    """Cada paso es (segundo, {maquina: servicios o None si no contesta}); regresa lo que sonó en cada uno, ya escrito."""
    if not shutil.which("node"):
        pytest.skip("sin node")
    codigo = f"""const a = await import({json.dumps((CIUDAD / "avisos.js").as_uri())}), e = await import({json.dumps((CIUDAD / "estados.js").as_uri())});
        let memoria = {{}}; const salen = [], sabe = {{}};
        for (const [t, ms] of {json.dumps(pasos)}) {{
          const maquinas = Object.entries(ms).map(([nombre, s]) => ({{ nombre, lado: nombre === "pi" ? "penon" : "meseta", muda: !s, visto: s || sabe[nombre] ? "ya" : undefined, servicios: sabe[nombre] = s ?? sabe[nombre] ?? [] }}));
          const r = a.oir(memoria, maquinas, e.repartir(maquinas), t * 1000); memoria = JSON.parse(JSON.stringify(r.memoria));
          salen.push(r.suenan.map(x => [x.que, a.frase(x), x.edificio]));
        }}
        console.log(JSON.stringify(salen));"""
    r = subprocess.run(["node", "--input-type=module", "-"], input=codigo, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def s(proyecto, proceso, estado, detalle=""):
    return {"nombre": f"{proyecto}-{proceso}", "proyecto": proyecto, "proceso": proceso, "estado": estado, "detalle": detalle}


def solo(proceso, pasos):
    return correr([(t, {"pixilate": [s(*proceso, *x)]}) for t, *x in pasos])


API = ("ryoko", "api")
FALLO = [["rebato", "api de ryoko falló", "ryoko"]]


def test_una_falla_suena_una_vez_y_otra_a_los_diez_minutos():
    assert solo(API, [(0, "activo"), (8, "falló"), (16, "falló"), (607, "falló"), (608, "falló"), (616, "falló"), (9000, "falló")]) == [
        [], FALLO, [], [], [["rebato", "api de ryoko sigue fallando", "ryoko"]], [], []]


def test_lo_que_ya_estaba_mal_suena_al_prender():
    assert solo(API, [(0, "falló"), (8, "falló")]) == [FALLO, []]


def test_la_campanada_espera_a_que_el_arreglo_dure():
    assert solo(API, [(0, "falló"), (8, "arrancando"), (60, "arrancando"), (68, "activo"), (90, "activo"), (98, "activo"), (106, "activo")]) == [
        FALLO, [], [], [], [], [["campanada", "api de ryoko ya quedó", "ryoko"]], []]


def test_lo_que_se_cae_y_se_levanta_no_repica_cada_vez():
    assert solo(API, [(t, "falló" if t % 20 == 0 else "activo") for t in range(0, 200, 10)])[1:] == [[]] * 19


def test_correr_otra_vez_no_es_haber_quedado():
    r = solo(("mapo", "respaldo"), [(0, "falló", "cada 1 d · terminó con código 1"), (10, "activo", "cada 1 d · terminó con código 1"), (90, "activo", "cada 1 d · terminó con código 1"),
                                    (100, "bien", "cada 1 d · terminó bien"), (130, "bien", "cada 1 d · terminó bien")])
    assert r == [[["rebato", "respaldo de mapo falló", "mapo"]], [], [], [], [["campanada", "respaldo de mapo ya quedó", "mapo"]]]


def test_detenerlo_a_mano_no_suena():
    assert solo(API, [(0, "falló"), (8, "detenido"), (80, "detenido"), (90, "activo"), (200, "activo")])[1:] == [[]] * 4


def test_un_despliegue_chifla_al_esperar_y_pasa_el_tren_al_empezar():
    r = solo(("ryoko", "despliegue"), [(0, "bien"), (8, "esperando"), (16, "esperando"), (608, "esperando"), (620, "desplegando"), (628, "desplegando"), (700, "bien")])
    assert r == [[], [["camotero", "ryoko espera tu visto bueno", "ryoko"]], [], [["camotero", "ryoko todavía espera tu visto bueno", "ryoko"]],
                 [["tren", "ryoko se está desplegando", "ryoko"]], [], []]


def test_un_despliegue_que_fallo_y_va_otra_vez():
    r = solo(("ryoko", "despliegue"), [(0, "falló"), (8, "desplegando"), (90, "desplegando"), (98, "bien"), (128, "bien")])
    assert r == [[["rebato", "despliegue de ryoko falló", "ryoko"]], [["tren", "ryoko se está desplegando", "ryoko"]], [], [], [["campanada", "despliegue de ryoko ya quedó", "ryoko"]]]


def test_la_maquina_que_se_calla_no_dice_que_ya_quedo():
    pix, pi = [s(*API, "falló")], [s("bakery", "ntfy", "activo")]
    r = correr([(0, {"pixilate": pix, "pi": pi}), (8, {"pixilate": None, "pi": pi}), (700, {"pixilate": None, "pi": pi}), (708, {"pixilate": pix, "pi": pi}), (716, {"pixilate": pix, "pi": pi})])
    assert r == [FALLO, [], [], [["rebato", "api de ryoko sigue fallando", "ryoko"]], []]


def test_antes_de_que_conteste_no_se_olvida_nada():
    # Al regresar de un edificio la página empieza sin datos: la falla de antes no es nueva
    assert correr([(0, {"pixilate": [s(*API, "falló")]}), (5, {"pixilate": None}), (6, {"pixilate": [s(*API, "falló")]})]) == [FALLO, [], []]


def test_varios_juntos_son_un_solo_sonido():
    todos = [s("ryoko", "api", "falló"), s("mapo", "web", "falló"), s("bakery", "cola", "falló"), s("linneo", "despliegue", "esperando"), s("proun", "despliegue", "desplegando")]
    r, = correr([(0, {"pixilate": todos})])
    assert [x[0] for x in r] == ["rebato", "camotero", "tren"]
    assert r[0][1] == "cola, web de mapo y 1 más fallaron"
    assert [x[2] for x in r] == ["bakers", "linneo", "proun"]


def test_lo_atrasado_y_lo_que_no_se_conoce():
    assert solo(API, [(0, "bien"), (8, "atrasado")]) == [[], []]      # se ve en la torre, no suena
    assert solo(API, [(0, "algo nuevo")]) == [FALLO]                  # igual que en la ciudad: mejor una falsa alarma


def test_estan_las_grabaciones_que_pide_la_pagina():
    codigo = (CIUDAD / "sonido.js").read_text(encoding="utf-8")
    pide = set(re.findall(r"(\w+): -[\d.]+", re.search(r"const NIVEL = \{(.*?)\}", codigo)[1]))
    hay = {f.stem for f in SONIDOS.glob("*.ogg")}
    assert pide == hay and len(hay) == 8
    creditos, servidos = (SONIDOS / "CREDITOS.txt").read_text(encoding="utf-8"), agente.estaticos(WEB)
    for f in SONIDOS.glob("*.ogg"):
        assert f.name in creditos and f"sonidos/{f.name}" in servidos
        datos = f.read_bytes()
        assert datos[:4] == b"OggS" and b"OpusHead" in datos[:64]
    assert agente.TIPOS[".ogg"] == "audio/ogg"
    assert sum(f.stat().st_size for f in SONIDOS.iterdir()) < 1_000_000
