"""Lo que dice cada sala de Bakerland por dentro (web/js/ciudad/salas/*.js) con máquinas inventadas, y su modelo contra lo que mueve."""
import gzip
import json
import re
import shutil
import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from bakers import agente

WEB = Path(agente.__file__).with_name("web")
CIUDAD = WEB / "js" / "ciudad"
SALAS = ["bakers", "estacion", "torre", "caldera", "silos", "garita", "correos", "mapo", "proun", "ryoko", "senku", "central", "tunel"]
AHORA = datetime(2026, 12, 26, 12, 0)


def _s(proyecto, proceso, estado, detalle="", **mas):
    return {"nombre": f"{proyecto}-{proceso}", "proyecto": proyecto, "proceso": proceso, "estado": estado, "detalle": detalle, "suelto": False, **mas}


def _hace(**que):
    return (AHORA - timedelta(**que)).isoformat()


def _liga(proyecto, alcance, puerto, estado="responde", servicio="", sitio="una-maquina"):
    return {"url": f"https://{sitio}.example:{puerto}", "proyecto": proyecto, "alcance": alcance, "servicio": servicio, "puerto": puerto, "estado": estado}


def _ruta(nombre, origen, precio, rango, salida, regreso=None):
    return {"nombre": nombre, "origen": origen, "ida": regreso is None, "precio": precio, "salida": salida, "regreso": regreso, "rango": rango, "visto": _hace(hours=2)}


def _cuenta(antes=0, **datos):
    return {"hora": (AHORA - timedelta(hours=antes)).astimezone().isoformat(), **datos}


def _tema(tema, dia, tres_dias, horas):
    return {"tema": tema, "dia": dia, "tres_dias": tres_dias, "ultimo": _hace(hours=horas)}


PIX = {"nombre": "pixilate", "lado": "meseta", "muda": False,
       "recursos": {"cpu": 25, "nucleos": 16, "ram_total_gb": 48, "ram_libre_gb": 12,
                    "gpu": {"nombre": "Una tarjeta", "uso": 80, "temperatura": 61, "vram_usada_gb": 9, "vram_total_gb": 12},
                    "disco": {"total_gb": 1000, "libre_gb": 100, "carpetas": [{"nombre": n, "gb": gb, "medido": _hace(hours=3)} for n, gb in (("Modelos", 100), ("Juegos", 300))]}},
       "servicios": [
           _s("linneo", "despliegue", "esperando", despliegue={"desplegado": "aaaaaaaaaa", "pendiente": "bbbbbbbbbb", "modo": "manual"}),
           _s("mapo", "despliegue", "bien", despliegue={"desplegado": "cccccccccc", "modo": "auto"}), _s("recien-llegado", "despliegue", "bien"),
           _s("bakery", "analizar", "bien", "cada 10 min · terminó bien", desde=_hace(minutes=5)), _s("ryoko", "salud", "bien", "cada 1 h · terminó bien", desde=_hace(minutes=30)),
           _s("mapo", "respaldo", "falló", "cada 1 d · terminó con código 1", desde=_hace(hours=2)), _s("ryoko", "respaldo", "bien", "cada 1 d · terminó bien", desde=_hace(days=1)),
           _s("bakery", "bakers", "activo")],
       "enlaces": {"enlaces": [_liga("mapo", "tailnet", 1), _liga("mapo", "público", 2), _liga("proun", "público", 3, "no responde"), _liga(None, "tailnet", 4), _liga("bakery", "tailnet", 5, servicio="panel")]},
       "red": {"dns": None, "maquinas": []},
       "cuentas": {"cuentas": {"proun": _cuenta(fondos=12, ultimo=_hace(days=1)), "ryoko": _cuenta(rutas=[
           _ruta("Aquí → Allá", "AQI,OTR", 27620, [21000, 35000], "2027-08-05", "2027-08-27"), _ruta("Allá → Aquí", "/m/123", 974, [1050, 1850], "2027-04-30", "2027-05-03"),
           _ruta("Allá → Lejos", "/m/123", 5000, [1000, 2000], "2027-07-31")])}}}
PI = {"nombre": "frambuesa-yi", "lado": "penon", "muda": False,
      "recursos": {"cpu": 5, "nucleos": 4, "temperatura": 50, "ram_total_gb": 8, "ram_libre_gb": 6, "disco": {"total_gb": 120, "libre_gb": 3}},
      "servicios": [_s("linneo", "respaldo", "atrasado", "cada 7 d · hace 9 d", desde=_hace(days=9)), _s("spidernet", "adguardhome", "activo"), _s("bakery", "ssh", "activo")],
      "enlaces": {"enlaces": []},
      "red": {"dns": {"consultas": 1000, "bloqueadas": 250, "dias": 1}, "maquinas": [{"nombre": "pixilate", "en_linea": True}, {"nombre": "telefono", "en_linea": False}]},
      "cuentas": {"cuentas": {"avisos": _cuenta(temas=[_tema("mapo", 1, 4, 3), _tema("uno-nuevo", 0, 2, 40), _tema("otro", 1, 1, 5)])}}}
USO = {"clientes": [{"nombre": "senku"}, {"nombre": "otro"}],
       "uso": {"otro": {"hoy": {"peticiones": 9, "rechazos": {}, "ultima": None}, "semana": {"peticiones": 9, "rechazos": {}, "ultima": None}},
               "senku": {"hoy": {"peticiones": 1204, "rechazos": {}, "ultima": _hace(hours=1)}, "semana": {"peticiones": 2000, "rechazos": {"cuota": 2, "doll": 1}, "ultima": _hace(hours=1)}}}}
ESTADO = {"marcha": "alta", "cargados": ["bonsai", "uno-nuevo"], "resumen": {"conteo": {"pendiente": 3, "bajado": 2, "analizado": 40}}}


def _sin(maquina, *que):
    return {k: v for k, v in maquina.items() if k not in que}


@pytest.fixture(scope="module")
def dicho():
    """Todas las salas en cada caso, en un solo arranque de node: en Aerilate cada uno tarda unos 5 s."""
    if not shutil.which("node"):
        pytest.skip("sin node")
    casos = {"todo": {"maquinas": [PIX, PI], "estado": ESTADO, "uso": USO}, "sin pi": {"maquinas": [PIX, {**PI, "muda": True}], "estado": ESTADO},
             "sin pixilate": {"maquinas": [{**PIX, "muda": True}, PI], "estado": None, "uso": None}, "nada": {"maquinas": []},
             "sin medir": {"maquinas": [_sin(PIX, "enlaces", "red", "cuentas") | {"recursos": _sin(PIX["recursos"], "gpu") | {"disco": _sin(PIX["recursos"]["disco"], "carpetas")}}, _sin(PI, "enlaces", "red", "cuentas")], "estado": ESTADO},
             "en cero": {"maquinas": [{**PIX, "cuentas": {"cuentas": {"proun": _cuenta(48, fondos=0, ultimo=None), "ryoko": _cuenta(48, rutas=[])}}},
                                      {**PI, "cuentas": {"cuentas": {"avisos": _cuenta(48, temas=[])}}}], "uso": {"clientes": USO["clientes"], "uso": {}}},
             "de fuera": {"maquinas": [{**PIX, "enlaces": {"enlaces": [_liga("mapo", "público", 443, sitio="mapo"), _liga("uno-nuevo", "público", 443, sitio="uno"), _liga("uno-nuevo", "público", 8443, "falla", "api", "uno"),
                                                                      _liga(None, "público", 443, sitio="suelto"), _liga(None, "tailnet", 7), _liga("senku", "público", 443, "no responde", sitio="senku")]}}, PI], "estado": ESTADO},
             "de más": {"maquinas": [{**PIX, "servicios": [_s(f"proyecto-{i}", "despliegue", "bien") for i in range(12)], "enlaces": {"enlaces": [_liga(None, "público", 443, sitio=f"sitio-{i}") for i in range(11)]}}]},
             "saliendo": {"maquinas": [{**PIX, "servicios": [_s("mapo", "despliegue", "desplegando"), *PIX["servicios"][:1]]}, PI], "estado": ESTADO}}
    codigo = f"""const casos = {json.dumps(casos)}, sale = {{}}, ahora = {int(AHORA.timestamp() * 1000)};
        for (const s of {json.dumps(SALAS)}) {{ const m = await import({json.dumps((CIUDAD / "salas").as_uri())} + "/" + s + ".js"); sale[s] = {{ alias: m.ALIAS ?? {{}} }};
          for (const [k, c] of Object.entries(casos)) sale[s][k] = m.leer(c, ahora); }}
        console.log(JSON.stringify(sale))"""
    r = subprocess.run(["node", "--input-type=module", "-"], input=codigo, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def _de(sala, id_):
    return next(s for s in sala["secciones"] if s["id"] == id_)


@pytest.mark.parametrize("sala", SALAS)
def test_siempre_hay_algo_que_decir(dicho, sala):
    """Con todo, con una máquina callada o sin nada, cada sala tiene su frase y ninguna sección sale a medias."""
    for caso, d in dicho[sala].items():
        if caso == "alias":
            continue
        assert d["frase"], caso
        ids = [s["id"] for s in d["secciones"]]
        assert ids and len(ids) == len(set(ids)), caso
        for s in d["secciones"]:
            assert s["nombre"] and s["dice"] and s["animo"], (caso, s)
            assert "undefined" not in json.dumps(s) and "NaN" not in json.dumps(s), (caso, s)


def test_bakers_los_modelos_y_la_fila(dicho):
    b = dicho["bakers"]["todo"]
    assert _de(b, "bonsai")["dice"] == "Cargado" and _de(b, "qwen")["dice"] != "Cargado"
    assert _de(b, "cola")["dice"] == "5 en la fila"
    assert "uno-nuevo" in " ".join(_de(b, "marcha")["texto"])  # un modelo que la sala no conoce también se dice
    assert _de(dicho["bakers"]["sin pixilate"], "marcha")["dice"] == "Sin respuesta"


def test_estacion_quien_esta_en_la_tornamesa(dicho):
    e = dicho["estacion"]
    assert (e["todo"]["mesa"], e["todo"]["saliendo"]) == ("linneo", False)
    assert (e["saliendo"]["mesa"], e["saliendo"]["saliendo"]) == ("mapo", True)  # el que sale le gana al que espera
    linneo = next(r for r in e["todo"]["renglones"] if r["id"] == "linneo")
    assert (linneo["version"], linneo["animo"]) == ("aaaaaaa", "espera")
    assert "recien-llegado" in " ".join(_de(e["todo"], "tablero")["texto"])  # sin cochera, pero no se calla
    assert e["nada"]["mesa"] == ""


def test_torre_cada_proceso_en_su_piso(dicho):
    pisos = {k: [f"{s['proyecto']}.{s['proceso']}" for s in v] for k, v in dicho["torre"]["todo"]["pisos"].items()}
    assert pisos == {"minuto": ["bakery.analizar"], "hora": ["ryoko.salud"], "dia": ["mapo.respaldo", "ryoko.respaldo"], "semana": ["linneo.respaldo"]}  # el que falló va primero
    assert _de(dicho["torre"]["todo"], "reloj")["medidas"][0][0] == "analizar"  # lo que sigue


def test_caldera_solo_lo_que_se_midio(dicho):
    c = dicho["caldera"]
    assert c["todo"]["pix"] == {"cpu": .25, "uso": .8, "grados": .61, "video": .75, "ram": .75, "total": 48}
    assert c["todo"]["pi"] == {"cpu": .05, "grados": .5, "ram": .25, "total": 8}
    assert c["sin pi"]["pi"] is None and c["sin pixilate"]["pix"] is None and c["sin pixilate"]["pi"]
    assert _de(c["sin medir"], "gpu")["animo"] == "nadie"


def test_silos_las_capas_suman_lo_ocupado(dicho):
    s = dicho["silos"]
    assert [(c["nombre"], c["gb"]) for c in s["todo"]["capas"]] == [("Juegos", 300), ("Modelos", 100), ("Lo demás", 500)]
    assert sum(c["gb"] for c in s["sin medir"]["capas"]) == s["sin medir"]["medidas"]["disco"]["usado"] == 900  # sin carpetas medidas, una sola capa
    assert {c["nombre"]: c["dia"] for c in s["todo"]["carretas"]} == {"linneo": "9 D", "mapo": "FALLÓ", "ryoko": "AYER"}  # el que falló no dice «hoy»
    assert (_de(s["todo"], "discopi")["animo"], _de(s["todo"], "discopi")["aviso"]) == ("atrasado", "Casi lleno")


def test_garita_cartas_y_ruleta(dicho):
    g = dicho["garita"]
    assert [c["nombre"] for c in g["todo"]["negras"]] == ["bakery", "mapo", "otros"]  # lo que no tiene proyecto va al final
    assert {c["nombre"]: c["bien"] for c in g["todo"]["rojas"]} == {"mapo": True, "proun": False}
    assert g["todo"]["dns"] == {"pasan": 750, "bloqueadas": 250, "tapa": .25}
    assert [m["en_linea"] for m in g["todo"]["maquinas"]] == [True, False]
    assert g["sin medir"]["dns"] is None and g["sin medir"]["maquinas"] == []  # un agente viejo todavía no lo mide


def test_correos_una_bandera_por_proyecto_que_pide_algo(dicho):
    c = dicho["correos"]
    piden = {_de(c["todo"], f"casillero{i}")["nombre"]: x["cuantos"] for i, x in enumerate(c["todo"]["casillas"])}
    assert piden == {"LinNeo": 2, "Mapo": 1, "Proun": 0, "Ryoko": 0, "Senku": 0, "Tabularium": 0, "Bakery": 0, "Lo demás": 0}
    assert c["todo"]["suena"] and _de(c["todo"], "campana")["dice"] == "3 cosas por atender"
    assert not c["todo"]["reparte"] and _de(c["todo"], "ranura")["dice"] == "Sin dato"  # nadie dijo cómo va ntfy
    muda = _de(c["sin pi"], "casillero7")  # una máquina que calla también es algo por atender
    assert (muda["dice"], muda["animo"], muda["aviso"]) == ("1 pendiente", "fallo", "Sin respuesta")


def test_correos_las_cartas_son_los_avisos_de_cada_tema(dicho):
    c = dicho["correos"]
    assert [x["avisos"] for x in c["todo"]["casillas"]] == [0, 4, 0, 0, 0, 0, 0, 3]  # un tema sin casillero va a «Lo demás»
    assert _de(c["todo"], "casillero1")["medidas"][:2] == [["Avisos en 24 horas", "1"], ["En tres días", "4"]]
    demas = _de(c["todo"], "casillero7")["medidas"]
    assert demas[2][1].startswith("26/12/26") and demas[3:] == [["uno-nuevo", "2 avisos"], ["otro", "1 aviso"]]  # el más reciente, no el primero
    assert _de(c["todo"], "ranura")["medidas"][:2] == [["Avisos en 24 horas", "2"], ["En tres días", "7"]]
    assert {x["avisos"] for x in c["en cero"]["casillas"]} == {0} and {x["avisos"] for x in c["sin pi"]["casillas"]} == {None}  # cero no es lo mismo que no saber
    assert "no se ha vuelto a hacer" in " ".join(_de(c["en cero"], "ranura")["texto"])


def test_mapo_una_capa_por_cosa(dicho):
    m = dicho["mapo"]
    assert m["todo"]["animos"] == ["fallo", "corre", "quieto"]  # respaldo, sitio y versión
    assert m["todo"]["renglones"] == ["VERSIÓN ccccccc", "SITIO ABIERTO", "RESPALDO FALLÓ"]
    assert len(_de(m["todo"], "capa1")["ligas"]) == 2 and m["saliendo"]["sale"]
    assert _de(m["sin medir"], "capa1")["dice"] == "Sin dato" and m["sin pixilate"]["animos"] == ["nadie"] * 3


def test_proun_y_senku_su_sitio_y_su_version(dicho):
    p, s = dicho["proun"], dicho["senku"]
    assert (p["todo"]["sitio"], _de(p["todo"], "disco")["dice"], p["de fuera"]["sitio"]) == ("fallo", "No responde", "nadie")
    assert _de(p["de fuera"], "disco")["dice"] == "Sin dirección"  # se probó y no hay: no es lo mismo que no saber
    assert (s["todo"]["animo"], _de(s["todo"], "poliedro")["dice"]) == ("nadie", "Ni idea")
    assert (s["de fuera"]["animo"], _de(s["de fuera"], "poliedro")["dice"]) == ("fallo", "No")


def test_proun_cuenta_sus_fondos_y_senku_sus_preguntas(dicho):
    p, s = dicho["proun"], dicho["senku"]
    assert (p["todo"]["fondos"], _de(p["todo"], "fondos")["dice"]) == (12, "12 fondos")
    assert (p["en cero"]["fondos"], _de(p["en cero"], "fondos")["dice"]) == (0, "Ninguno todavía")
    assert (p["sin medir"]["fondos"], _de(p["sin medir"], "fondos")["animo"]) == (None, "nadie")
    assert _de(s["todo"], "pizarron")["dice"] == "1,204 preguntas hoy"
    assert (s["todo"]["preguntas"]["semana"], s["todo"]["preguntas"]["rechazos"]) == (2000, 3)
    assert (s["en cero"]["preguntas"]["hoy"], _de(s["en cero"], "pizarron")["dice"]) == (0, "Ninguna hoy")  # es cliente, pero nadie le ha preguntado
    assert s["sin medir"]["preguntas"] is None and "Wicker no contesta." in _de(s["sin pixilate"], "pizarron")["texto"]


def test_ryoko_las_rutas_y_su_mejor_precio(dicho):
    r = dicho["ryoko"]
    assert r["todo"]["rutas"] == {"redondos": [["AQI-Allá", "5-27 AGO", "$27,620", False], ["Allá-AQI", "30 ABR-3 MAY", "$974", True]],
                                  "sencillos": [["Allá-Lejos", "31 JUL IDA", "$5,000", False]]}  # la clave del aeropuerto, si alguna ruta sale de ahí
    assert _de(r["todo"], "redondos")["medidas"][1] == ["Allá → Aquí, 30 abr-3 may", "$974, barato"]
    assert _de(r["todo"], "sencillos")["medidas"] == [["Allá → Lejos, 31 jul ida", "$5,000, caro"]]
    assert _de(r["en cero"], "redondos")["dice"] == "Ninguna ruta" and r["sin medir"]["rutas"] is None


def test_ryoko_el_tablero_junta_lo_suyo(dicho):
    r = dicho["ryoko"]["todo"]
    assert sorted(x[:3] for x in r["renglones"]) == [["RESPALDO", "AYER", "BIEN"], ["SALUD", "11:30", "BIEN"]]
    assert (r["animos"]["banda"], r["animos"]["vuelos"], r["animos"]["torre"]) == ("quieto", "quieto", "nadie")


def test_central_un_tablero_por_proyecto_sin_edificio(dicho):
    c = dicho["central"]
    assert [(x["nombre"], x["animo"]) for x in c["de fuera"]["tableros"]] == [("recien-llegado", "quieto"), ("suelto", "corre"), ("uno-nuevo", "fallo")]
    assert c["de fuera"]["bien"] == pytest.approx(2 / 3)
    assert len(c["de más"]["tableros"]) == 9 and "proyecto-9" in " ".join(_de(c["de más"], "torre")["texto"])  # lo que no cabe se dice


def test_tunel_una_boca_por_direccion_publica(dicho):
    t = dicho["tunel"]
    assert [(b["nombre"], b["bien"]) for b in t["de fuera"]["bocas"]] == [("mapo", True), ("senku", False), ("suelto", True), ("uno", False)]  # con una puerta que falla, la boca se cierra
    assert _de(t["de fuera"], "cabina")["dice"] == "2 de 4 abiertas"
    assert len({b["i"] for b in t["de más"]["bocas"]}) == 9 and "sitio-9" in " ".join(_de(t["de más"], "cabina")["texto"])
    assert t["nada"]["bocas"] == [] and _de(t["sin medir"], "cabina")["dice"] == "Sin dato"


@pytest.mark.parametrize("sala", SALAS)
def test_el_modelo_trae_lo_que_la_sala_mueve(dicho, sala):
    """Cada pieza y cada lugar que pide el código están en su `.bin`, y todo lo que se toca abre una sección."""
    crudo = gzip.decompress((WEB / "modelos" / f"{sala}.bin").read_bytes())
    cab = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
    js = (CIUDAD / "salas" / f"{sala}.js").read_text(encoding="utf-8")
    moldes = {m["k"].removeprefix("bicho ") for m in cab["mallas"] if m["k"].startswith("bicho ")}
    pide = set(re.findall(r'pieza\("([^"]+)"', js)) | ({"aguja"} if ".aguja(" in js else set()) | ({"hora", "minuto"} if "t.reloj(" in js else set())
    assert pide <= moldes
    assert all(any(re.fullmatch(re.sub(r"\$\{.*?\}", r".+", g), k) for k in moldes) for g in re.findall(r"pieza\(`([^`]+)`", js))
    assert set(re.findall(r'marcos\("([^"]+)"\)', js)) <= set(cab["archivo"].get("marcos", {}))
    grupos = {m["k"] for m in cab["mallas"]}
    assert set(re.findall(r'fija\("([^"]+)"\)', js)) <= grupos
    assert all(any(re.fullmatch(re.sub(r"\$\{.*?\}", r"\\d+", g), k) for k in grupos) for g in re.findall(r"fija\(`([^`]+)`\)", js))
    if ".letrero(" in js:
        assert {f"letra {c}" for c in "ABCDEFGHIJKLMNÑOPQRSTUVWXYZÁÉÍÓÚ0123456789%-./"} <= moldes
    alias = dicho[sala]["alias"]
    abre = {s["id"] for caso in ("todo",) for s in dicho[sala][caso]["secciones"]}
    # Hay cartas, tableros y bocas sin nadie: solo se tocan los que tienen algo
    sueltas = {s for s in set(cab["secs"]) - {""} if alias.get(s, s) not in abre | {"salida"} and not re.fullmatch(r"(puerta|balcon|tablero|boca)\d+", s)}
    assert not sueltas


def test_las_puertas_de_la_ciudad_llevan_a_una_sala_que_existe():
    reglas, pagina = ((CIUDAD / f).read_text(encoding="utf-8") for f in ("estados.js", "sala.js"))
    salas = set(re.findall(r'"(\w+)"', re.search(r"SALAS = \[(.*?)\]", pagina)[1]))
    assert {m for m in re.findall(r'entrar: "/web/sala\.html\?e=(\w+)"', reglas)} == salas
    for id_ in salas:
        assert re.search(rf"^  {id_}: ", reglas, re.M)
    for pagina_ in re.findall(r'entrar: "/web/(\w+\.html)', reglas):
        assert (WEB / pagina_).exists()
