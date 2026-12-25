import json

import httpx
import pytest

from bakers import core


def respuesta(contenido: dict) -> dict:
    return {"model": "bonsai", "usage": {"prompt_tokens": 100, "completion_tokens": 10},
            "choices": [{"message": {"content": json.dumps(contenido)}}]}


@pytest.fixture
def llama(monkeypatch, tmp_path):
    """Falso llama-swap: devuelve en orden las respuestas de la lista y guarda los cuerpos recibidos."""
    cola, recibidos = [], []

    def handler(req: httpx.Request) -> httpx.Response:
        recibidos.append(json.loads(req.content))
        return httpx.Response(200, json=respuesta(cola.pop(0)))

    monkeypatch.setattr(core, "_cliente", lambda timeout: httpx.Client(
        base_url="http://pixilate", transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    return cola, recibidos


def log(tmp_path) -> list[dict]:
    return [json.loads(l) for l in (tmp_path / "log.jsonl").read_text("utf-8").splitlines()]


def test_resumen_valida_y_registra(llama, tmp_path):
    cola, recibidos = llama
    archivo = tmp_path / "build.log"
    archivo.write_text("ok\nERROR: falta numpy\n", encoding="utf-8")
    cola.append({"resumen": "Falla el build", "puntos": ["falta numpy"], "alertas": []})

    res = core.bake("resumidor", "por qué falla", [str(archivo)])

    assert res["puntos"] == ["falta numpy"]
    assert "ERROR: falta numpy" in recibidos[0]["messages"][1]["content"]
    assert recibidos[0]["response_format"]["json_schema"]["name"] == "Resumen"
    (linea,) = log(tmp_path)
    assert linea["claude_chars"] > 0
    assert linea | {"ts": None, "claude_chars": None} == {
        "ts": None, "claude_chars": None, "baker": "resumidor", "archivos": 1, "segundos": linea["segundos"],
        "ok": True, "error": None, "modelo": "bonsai", "entrada": 100, "salida": 10, "intentos": 1}


def test_fuera_de_esquema_no_guarda_salida_del_modelo(llama, tmp_path):
    cola, _ = llama
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")
    cola.extend([{"resumen": "secreto uno", "puntos": "secreto dos"}] * 2)

    with pytest.raises(core.BakerError, match="puntos: list_type"):
        core.bake("resumidor", "t", [str(archivo)])
    assert "secreto" not in json.dumps(log(tmp_path))


def test_reintenta_una_vez_y_luego_falla(llama, tmp_path):
    cola, _ = llama
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")
    cola.extend([{"resumen": "sin campos"}, {"otra": 1}])

    with pytest.raises(core.BakerError, match="fuera de esquema"):
        core.bake("resumidor", "t", [str(archivo)])
    assert log(tmp_path)[0]["intentos"] == 2
    assert log(tmp_path)[0]["ok"] is False


def test_clasificador_por_lotes_reintenta_si_falta_un_item(llama, tmp_path, monkeypatch):
    cola, recibidos = llama
    monkeypatch.setitem(core.BAKERS["clasificador"], "lote", 2)
    archivo = tmp_path / "issues.txt"
    archivo.write_text("bug en login\n\nidea: modo oscuro\ncrash al abrir\n", encoding="utf-8")
    cola.extend([
        {"items": [{"n": 1, "categoria": "bug"}]},  # le falta el 2: se reintenta
        {"items": [{"n": 1, "categoria": "bug"}, {"n": 2, "categoria": "idea"}]},
        {"items": [{"n": 1, "categoria": "bug"}]},
    ])

    res = core.bake("clasificador", "tipo de issue", [str(archivo)], ["bug", "idea"])

    assert res["conteo"] == {"bug": 2, "idea": 1}
    assert res["por_categoria"]["bug"][str(archivo)] == [1, 4]  # líneas reales, la vacía no cuenta
    assert res["por_categoria"]["idea"][str(archivo)] == [3]
    esquema = recibidos[0]["response_format"]["json_schema"]["schema"]
    assert esquema["$defs"]["Item"]["properties"]["categoria"]["enum"] == ["bug", "idea"]


def test_categoria_inventada_no_pasa(llama, tmp_path):
    cola, _ = llama
    archivo = tmp_path / "a.txt"
    archivo.write_text("algo\n", encoding="utf-8")
    cola.extend([{"items": [{"n": 1, "categoria": "otra"}]}] * 2)

    with pytest.raises(core.BakerError, match="fuera de esquema"):
        core.bake("clasificador", "t", [str(archivo)], ["bug", "idea"])


def test_rechaza_antes_de_llamar(llama, tmp_path, monkeypatch):
    _, recibidos = llama
    binario = tmp_path / "x.bin"
    binario.write_bytes(b"a\0b")
    grande = tmp_path / "grande.txt"
    grande.write_text("a" * 50, encoding="utf-8")
    monkeypatch.setattr(core, "MAX_CHARS", 40)

    with pytest.raises(core.BakerError, match="binario"):
        core.bake("resumidor", "t", [str(binario)])
    with pytest.raises(core.BakerError, match="tope"):
        core.bake("resumidor", "t", [str(grande)])
    with pytest.raises(core.BakerError, match="no es archivo"):
        core.bake("resumidor", "t", [str(tmp_path / "nada.txt")])
    with pytest.raises(core.BakerError, match="dos categorías"):
        core.bake("clasificador", "t", [str(grande)], ["solo"])
    assert recibidos == []


def test_chat_va_a_bakers_chat_url_y_lo_demas_a_bakers_url(monkeypatch, tmp_path):
    vistos = []

    def handler(req):
        vistos.append((req.url.host, req.url.path, req.headers["authorization"]))
        if req.url.path == "/v1/embeddings":
            return httpx.Response(200, json={"data": [{"index": 0, "embedding": [0.0]}]})
        return httpx.Response(200, json=respuesta({"resumen": "ok", "puntos": [], "alertas": []}))

    monkeypatch.setenv("BAKERS_URL", "http://llama-swap")
    monkeypatch.setenv("BAKERS_CHAT_URL", "http://wicker/")
    monkeypatch.setenv("BAKERS_API_KEY", "llave")
    real = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: real(**kw, transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")

    core.bake("resumidor", "t", [str(archivo)])
    core.embeber(["x"])

    assert vistos == [("wicker", "/v1/chat/completions", "Bearer llave"),
                      ("llama-swap", "/v1/embeddings", "Bearer llave")]


def test_marcha_ninguna_da_error_claro(monkeypatch, tmp_path):
    def handler(req):
        return httpx.Response(400, json={"error": {"message": "no model id could be identified"}})

    monkeypatch.setattr(core, "_cliente", lambda timeout: httpx.Client(
        base_url="http://pixilate", transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")

    with pytest.raises(core.BakerError, match="delega en Haiku"):
        core.bake("resumidor", "t", [str(archivo)])


def test_cuerpo_del_error_no_llega_al_log(monkeypatch, tmp_path):
    monkeypatch.setattr(core, "_cliente", lambda timeout: httpx.Client(
        base_url="http://pixilate", transport=httpx.MockTransport(lambda req: httpx.Response(500, text="eco SECRETO"))))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")

    with pytest.raises(core.BakerError, match="respondió 500") as e:
        core.bake("resumidor", "t", [str(archivo)])
    assert "SECRETO" in e.value.__notes__[0]
    assert "SECRETO" not in (tmp_path / "log.jsonl").read_text("utf-8")


def test_tope_de_salida_corta_el_bucle_sin_reintentar(monkeypatch, tmp_path):
    recibidos = []

    def handler(req):
        recibidos.append(json.loads(req.content))
        cuerpo = respuesta({"resumen": "una y otra vez"})
        cuerpo["choices"][0]["finish_reason"] = "length"
        return httpx.Response(200, json=cuerpo)

    monkeypatch.setattr(core, "_cliente", lambda timeout: httpx.Client(
        base_url="http://pixilate", transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    archivo = tmp_path / "a.txt"
    archivo.write_text("x", encoding="utf-8")

    with pytest.raises(core.BakerError, match="bucle"):
        core.bake("resumidor", "t", [str(archivo)])
    assert len(recibidos) == 1
    assert recibidos[0]["max_tokens"] == core.MAX_SALIDA


def test_resumen_log_agrupa_y_no_cuenta_fallos_en_tiempos(monkeypatch, tmp_path):
    log = tmp_path / "log.jsonl"
    filas = [("2026-10-27", "chat", "models/a.gguf", True, 10.0, 100, 1),
             ("2026-10-28", "chat", "models/a.gguf", True, 30.0, 300, 2),
             ("2026-10-28", "chat", "models/a.gguf", False, 999.0, 0, 2),
             ("2026-10-28", "reel", None, False, 1.0, 0, 0)]
    log.write_text("".join(json.dumps({"ts": ts, "baker": b, "modelo": m, "ok": ok, "segundos": s,
                                       "salida": sal, "intentos": i}) + "\n"
                           for ts, b, m, ok, s, sal, i in filas), "utf-8")
    monkeypatch.setattr(core, "LOG", log)
    chat, reel = core.resumen_log()
    assert chat == {"baker": "chat", "modelo": "a.gguf", "llamadas": 3, "ok_%": 67, "reintentos": 2,
                    "seg_mediana": 30.0, "seg_p90": 30.0, "salida_tok_s": 10.0}
    assert reel["modelo"] == "sin respuesta" and reel["seg_mediana"] is None
    assert [f["llamadas"] for f in core.resumen_log("2026-10-28")] == [2, 1]


def test_pedido_es_lo_mismo_que_manda_bake(llama, tmp_path):
    """Doll arma con `pedido` y Wicker lo manda: si se separa de `bake`, lo medido directo ya no vale por Wicker."""
    cola, recibidos = llama
    cola.append({"citas": ["x"], "no_encontrado": False, "respuesta": "ok"})
    archivo = tmp_path / "fragmentos.md"
    archivo.write_text("[Fragmento 1] x", encoding="utf-8")

    core.bake("doll", "Pregunta: ¿qué?", [str(archivo)])
    armado = core.pedido("doll", "Pregunta: ¿qué?", [(archivo, "[Fragmento 1] x")])

    assert recibidos == [armado]
    assert len(log(tmp_path)) == 1  # armar no cuenta como llamada


def test_esquema_de_doll_trae_citas():
    assert core.UNA_LLAMADA[core.BAKERS["doll"]["esquema"]].model_fields.keys() == {"citas", "no_encontrado", "respuesta"}


def test_glosador_describe_antes_de_etiquetar():
    """Tabularium lee `efecto`, `resumen` y `titular`; el orden importa porque la gramática lo sigue."""
    esquema = core.UNA_LLAMADA[core.BAKERS["glosador"]["esquema"]]
    assert list(esquema.model_fields) == ["resumen", "titular", "efecto"]
    assert esquema.model_json_schema()["properties"]["efecto"]["enum"] == ["amplia", "restringe", "aclara"]


def test_embeber_por_lotes_en_orden_y_sin_textos_en_el_log(monkeypatch, tmp_path):
    lotes = []

    def handler(req):
        cuerpo = json.loads(req.content)
        lotes.append(len(cuerpo["input"]))
        datos = [{"index": i, "embedding": [float(len(t))]} for i, t in enumerate(cuerpo["input"])]
        return httpx.Response(200, json={"data": datos[::-1]})  # el servidor no promete el orden

    monkeypatch.setattr(core, "_cliente", lambda timeout: httpx.Client(
        base_url="http://pixilate", transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(core, "LOG", tmp_path / "log.jsonl")
    textos = ["x" * n for n in range(1, 21)] + ["SECRETO"]
    assert core.embeber(textos) == [[float(len(t))] for t in textos]
    assert lotes == [16, 5]
    [linea] = log(tmp_path)
    assert linea["baker"] == "embeddings" and linea["textos"] == 21 and linea["ok"]
    assert "SECRETO" not in (tmp_path / "log.jsonl").read_text("utf-8")


@pytest.fixture
def nube(monkeypatch, llama):
    """Falsa OpenRouter: responde con la función `responde(cuerpo)`; las llamadas locales siguen en `llama`."""
    recibidos, estado = [], {"responde": None}

    def handler(req: httpx.Request) -> httpx.Response:
        recibidos.append(json.loads(req.content))
        return estado["responde"](recibidos[-1])

    real = httpx.Client
    monkeypatch.setattr(core.httpx, "Client", lambda **k: real(**({"transport": httpx.MockTransport(handler)} | k)))
    monkeypatch.setenv("BAKERS_NUBE_KEY", "llave")
    return recibidos, estado


LEGAL = {"citas": ["x" * 600], "no_encontrado": False, "respuesta": "Sí."}


def test_nube_atiende_con_su_callar_y_esquema_amplio(nube, llama, tmp_path):
    recibidos, estado = nube
    estado["responde"] = lambda c: httpx.Response(200, json={**respuesta(LEGAL), "usage": {
        "prompt_tokens": 100, "completion_tokens": 10, "cost": 0.003}})
    archivo = tmp_path / "a.txt"
    archivo.write_text("fragmentos", encoding="utf-8")

    res = core.bake("tabularium", "pregunta", [str(archivo)])

    assert res["citas"] == LEGAL["citas"]  # 600 caracteres: el esquema local la rechaza
    (cuerpo,) = recibidos
    assert cuerpo["model"] == "anthropic/claude-haiku-5.5" and "temperature" not in cuerpo
    assert cuerpo["provider"] == {"zdr": True, "data_collection": "deny", "only": ["amazon-bedrock"]}
    assert "Before setting no_encontrado" in cuerpo["messages"][0]["content"]
    assert "{callar}" not in cuerpo["messages"][0]["content"]
    assert llama[1] == []
    assert log(tmp_path)[0]["costo"] == 0.003


def test_nube_caida_responde_pixilate_con_su_callar(nube, llama, tmp_path):
    recibidos, estado = nube
    estado["responde"] = lambda c: httpx.Response(402, json={"error": {"message": "sin saldo"}})
    cola, locales = llama
    cola.append({"citas": [], "no_encontrado": True, "respuesta": ""})
    archivo = tmp_path / "a.txt"
    archivo.write_text("fragmentos", encoding="utf-8")

    assert core.bake("tabularium", "pregunta", [str(archivo)])["no_encontrado"] is True
    assert len(recibidos) == 1
    assert "If the fragments say nothing" in locales[0]["messages"][0]["content"]
    assert locales[0]["temperature"] == 0.0 and "provider" not in locales[0]
    assert "402" in log(tmp_path)[0]["nube_error"]


def test_local_o_sin_llave_no_sale_de_casa(nube, llama, tmp_path, monkeypatch):
    recibidos, _ = nube
    cola, locales = llama
    cola.extend([{"citas": [], "no_encontrado": True, "respuesta": ""}] * 2)
    archivo = tmp_path / "a.txt"
    archivo.write_text("contrato de quien pregunta", encoding="utf-8")

    core.bake("tabularium", "pregunta", [str(archivo)], local=True)
    monkeypatch.delenv("BAKERS_NUBE_KEY")
    core.bake("tabularium", "pregunta", [str(archivo)])

    assert recibidos == [] and len(locales) == 2


def test_reformulacion_de_la_nube_se_queda_con_tres_consultas(nube, tmp_path):
    _, estado = nube
    estado["responde"] = lambda c: httpx.Response(200, json=respuesta({"pregunta": "¿Y?", "consultas": list("abcde")}))
    archivo = tmp_path / "a.txt"
    archivo.write_text("pregunta", encoding="utf-8")

    assert core.bake("reformulador", "t", [str(archivo)])["consultas"] == ["a", "b", "c"]
