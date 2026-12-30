"""O servidor do ACP. Cada resposta é conferida contra o esquema oficial da versão 2026-04-17, que está em testes/acp/."""
import datetime as dt
import json
from pathlib import Path
from urllib.parse import urlparse

import pytest
from jsonschema import Draft202012Validator
from starlette.testclient import TestClient

from loja.acp import PAGAMENTO, VERSAO, criar_app

ESQUEMA = json.loads((Path(__file__).parent / "acp" / "schema.agentic_checkout.json").read_text("utf-8"))
QUARTA = dt.datetime(2027, 1, 6, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=-3)))
CABECALHOS = {"Authorization": "Bearer agente-de-teste", "API-Version": VERSAO}
ENDERECO = {"name": "Maria da Silva", "phone_number": "27999990000", "email": "maria@example.com",
            "address": {"name": "Maria da Silva", "line_one": "Rua de Exemplo, 100", "city": "Vitória", "state": "ES", "country": "BR", "postal_code": "29010-000"}}
PAGAR = {"payment_data": {"handler_id": PAGAMENTO, "instrument": {"type": PAGAMENTO, "credential": {"type": "nenhuma", "token": "qualquer"}}}}


def validador(nome: str) -> Draft202012Validator:
    return Draft202012Validator({"$schema": "https://json-schema.org/draft/2020-12/schema", "$ref": f"#/$defs/{nome}", "$defs": ESQUEMA["$defs"]})


FORMAS = {nome: validador(nome) for nome in ("CheckoutSession", "CheckoutSessionWithOrder", "Error", "DiscoveryResponse")}


def formatos(x, caminho="$"):
    """O esquema marca endereços e datas com `format`, que o validador não confere sozinho. Aqui confere."""
    if isinstance(x, dict):
        for k, valor in x.items():
            if isinstance(valor, str) and (k.endswith("url") or k in ("spec", "config_schema")):
                assert urlparse(valor).scheme in ("http", "https") and urlparse(valor).netloc and valor.isascii(), f"{caminho}.{k}: {valor}"
            if isinstance(valor, str) and k.endswith("_time"):
                assert dt.datetime.fromisoformat(valor).tzinfo is not None, f"{caminho}.{k}: {valor}"
            formatos(valor, f"{caminho}.{k}")
    elif isinstance(x, list):
        for i, valor in enumerate(x):
            formatos(valor, f"{caminho}[{i}]")


def conferir(resposta):
    """Resposta boa tem a forma de uma sessão; resposta de erro, a forma de um erro. Devolve o corpo."""
    corpo = resposta.json()
    if resposta.status_code < 300:
        forma = "CheckoutSessionWithOrder" if corpo["status"] == "completed" else "CheckoutSession"
    else:
        forma = "Error"
    erros = [f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in FORMAS[forma].iter_errors(corpo)]
    assert not erros, erros[:5]
    formatos(corpo)
    return corpo


class Agente:
    """Um agente de fora, falando o protocolo."""

    def __init__(self, app, cabecalhos=CABECALHOS):
        self.http, self.cabecalhos, self.n = TestClient(app), cabecalhos, 0

    def post(self, caminho, corpo=None, chave=None, **cabecalhos):
        self.n += 1
        return self.http.post(caminho, json=corpo if corpo is not None else {}, headers={**self.cabecalhos, "Idempotency-Key": chave or f"chave-{self.n}", **cabecalhos})

    def get(self, caminho):
        return self.http.get(caminho, headers=self.cabecalhos)

    def criar(self, *itens, **campos):
        return self.post("/checkout_sessions", {"line_items": [{"id": i} if isinstance(i, str) else i for i in itens], "currency": "brl", "capabilities": {}, **campos})

    def pronta(self, *itens, entrega="economica"):
        """Uma sessão com itens, endereço e entrega: pronta para pagar."""
        s = conferir(self.criar(*itens, fulfillment_details=ENDERECO))
        return conferir(self.post(f"/checkout_sessions/{s['id']}", {"selected_fulfillment_options": [{"type": "shipping", "option_id": entrega, "item_ids": [x["item"]["id"] for x in s["line_items"]]}]}))


@pytest.fixture
def app(loja):
    return criar_app(loja, agora=lambda: QUARTA, endereco="https://loja.example.com")


@pytest.fixture
def agente(app):
    return Agente(app)


def totais(sessao):
    return {t["type"]: t["amount"] for t in sessao["totals"]}


def codigos(sessao):
    return [m.get("code") for m in sessao["messages"] if m["type"] != "info"]


# ------------------------------------------------------------------ a compra inteira

def test_descoberta(agente):
    r = agente.http.get("/.well-known/acp.json")              # sem Authorization: a descoberta é aberta
    assert r.status_code == 200 and not list(FORMAS["DiscoveryResponse"].iter_errors(r.json()))
    assert r.json()["protocol"] == {"name": "acp", "version": VERSAO, "supported_versions": [VERSAO], "documentation_url": "https://github.com/mandelli05/pode-embrulhar"}
    assert r.json()["api_base_url"] == "https://loja.example.com"
    itens = agente.http.get("/produtos").json()["items"]
    assert {"id": "camiseta/preto/M", "name": "camiseta básica preta M", "unit_amount": 6990, "in_stock": True} in itens and len(itens) == 53


def test_compra_inteira(agente, loja):
    r = agente.criar("camiseta/preto/M")
    s = conferir(r)
    assert r.status_code == 201 and s["status"] == "not_ready_for_payment" and codigos(s) == ["missing"]
    assert totais(s) == {"items_base_amount": 6990, "subtotal": 6990, "total": 6990} and s["fulfillment_options"] == []

    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"fulfillment_details": ENDERECO}))
    assert [(o["id"], o["totals"][0]["amount"], o["latest_delivery_time"]) for o in s["fulfillment_options"]] == [
        ("economica", 1490, "2027-01-12T10:00:00-03:00"), ("expressa", 2490, "2027-01-08T10:00:00-03:00")]      # quatro e dois dias úteis depois de quarta
    assert s["status"] == "not_ready_for_payment" and codigos(s) == ["missing"]

    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"selected_fulfillment_options": [{"type": "shipping", "option_id": "economica", "item_ids": ["camiseta/preto/M"]}]}))
    assert s["status"] == "ready_for_payment" and codigos(s) == []
    assert totais(s) == {"items_base_amount": 6990, "subtotal": 6990, "fulfillment": 1490, "total": 8480}
    assert loja.pedidos() == [] and loja.estoque("camiseta/preto/M") == 8        # pronta para pagar não é paga: nada saiu do estoque

    r = agente.post(f"/checkout_sessions/{s['id']}/complete", PAGAR)
    feita = conferir(r)
    assert r.status_code == 200 and feita["status"] == "completed" and totais(feita) == totais(s)
    assert feita["order"]["id"] == "PE-0001" and feita["order"]["permalink_url"] == "https://loja.example.com/pedidos/PE-0001"
    assert loja.pedido("PE-0001")["total"] == 8480 and loja.pedido("PE-0001")["estado"] == "pago" and loja.estoque("camiseta/preto/M") == 7
    assert conferir(agente.get(f"/checkout_sessions/{s['id']}")) == feita
    assert agente.http.get("/pedidos/PE-0001").json()["total"] == 8480


def test_do_endereco_so_fica_o_cep(agente, loja):
    feita = conferir(agente.post(f"/checkout_sessions/{agente.pronta('bone/preto/U')['id']}/complete",
                                 {**PAGAR, "buyer": {"first_name": "Maria", "last_name": "Silva", "email": "maria@example.com"}}))
    guardado = json.dumps([feita, loja.pedidos(), agente.http.get("/pedidos/PE-0001").json()], ensure_ascii=False)
    for dado in ("Maria", "Silva", "maria@example.com", "27999990000", "Rua de Exemplo"):
        assert dado not in guardado
    assert loja.pedido("PE-0001")["cep"] == "29010000"


# ------------------------------------------------------------------ itens, estoque e cupons

def test_quantidade_vem_repetindo_o_id_ou_no_campo(agente):
    s = conferir(agente.criar("bone/preto/U", "bone/preto/U", {"id": "meia/branco/U", "quantity": 3}, "bone/preto/U"))
    assert [(x["item"]["id"], x["quantity"]) for x in s["line_items"]] == [("bone/preto/U", 3), ("meia/branco/U", 3)]
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"line_items": [{"id": "meia/branco/U", "quantity": 1}]}))       # a lista nova é a sacola inteira
    assert [(x["item"]["id"], x["quantity"]) for x in s["line_items"]] == [("meia/branco/U", 1)] and totais(s)["total"] == 1990
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"line_items": []}))
    assert s["line_items"] == [] and codigos(s) == ["missing", "missing"]              # faltam os itens e o endereço


def test_o_agente_nao_manda_preco(agente):
    s = conferir(agente.criar({"id": "jaqueta/preto/M", "name": "jaqueta baratinha", "unit_amount": 1}))
    assert totais(s)["total"] == 24990 and s["line_items"][0]["unit_amount"] == 24990 and s["line_items"][0]["name"] == "jaqueta corta-vento preta M"


def test_o_que_nao_cabe_no_estoque_ou_no_maximo(agente):
    s = conferir(agente.criar({"id": "meia/preto/U", "quantity": 9}, {"id": "camiseta/branco/M", "quantity": 4}, "camiseta/branco/GG", "bone/bege/U"))
    assert [(x["item"]["id"], x["quantity"]) for x in s["line_items"]] == [("meia/preto/U", 6), ("camiseta/branco/M", 2), ("bone/bege/U", 1)]
    assert [(m["code"], m["param"]) for m in s["messages"] if m["type"] == "error"][-3:] == [
        ("quantity_exceeded", "$.line_items[0]"), ("low_stock", "$.line_items[1]"), ("out_of_stock", "$.line_items[2]")]


def test_cupons(agente):
    s = conferir(agente.criar("camiseta/preto/M", discounts={"codes": ["primeira10"]}))
    assert totais(s) == {"items_base_amount": 6990, "discount": 699, "subtotal": 6291, "total": 6291}
    assert s["discounts"]["applied"][0]["amount"] == 699 and s["discounts"]["applied"][0]["coupon"]["percent_off"] == 10
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"discounts": {"codes": ["NATAL25", "NADA", "PRIMEIRA10", "FRETE0"]}}))
    assert [(x["code"], x["reason"]) for x in s["discounts"]["rejected"]] == [
        ("NATAL25", "discount_code_expired"), ("NADA", "discount_code_invalid"), ("PRIMEIRA10", "discount_code_combination_disallowed"),
        ("FRETE0", "discount_code_minimum_not_met")]             # vale o último código bom, e ele ainda espera o mínimo
    assert s["discounts"]["applied"] == [] and "discount" not in totais(s)
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"line_items": [{"id": "moletom/cinza/M"}], "fulfillment_details": ENDERECO,
                                                              "selected_fulfillment_options": [{"type": "shipping", "option_id": "economica", "item_ids": []}]}))
    assert s["discounts"]["applied"][0]["code"] == "FRETE0" and totais(s) == {"items_base_amount": 18990, "subtotal": 18990, "fulfillment": 0, "total": 18990}
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"coupons": []}))            # o campo antigo também serve, e lista vazia tira o cupom
    assert "discounts" not in s and totais(s)["fulfillment"] == 1490


def test_a_ultima_peca(agente, loja):
    ana, bia = agente.pronta("camiseta/verde/P"), agente.pronta("camiseta/verde/P")
    assert conferir(agente.post(f"/checkout_sessions/{ana['id']}/complete", PAGAR))["status"] == "completed"
    r = agente.post(f"/checkout_sessions/{bia['id']}/complete", PAGAR)
    assert r.status_code == 409 and conferir(r)["code"] == "out_of_stock"
    s = conferir(agente.get(f"/checkout_sessions/{bia['id']}"))
    assert s["status"] == "not_ready_for_payment" and codigos(s) == ["out_of_stock"] and s["line_items"][0]["availability_status"] == "out_of_stock"
    assert len(loja.pedidos()) == 1 and loja.estoque("camiseta/verde/P") == 0


# ------------------------------------------------------------------ os cabeçalhos e a chave de repetição

def test_cabecalhos(agente, app):
    corpo = {"line_items": [{"id": "bone/preto/U"}], "currency": "brl", "capabilities": {}}
    r = agente.http.post("/checkout_sessions", json=corpo, headers={"API-Version": VERSAO, "Idempotency-Key": "a"})
    assert r.status_code == 401 and conferir(r)["code"] == "unauthorized"
    r = agente.http.post("/checkout_sessions", json=corpo, headers={"Authorization": "Bearer x", "Idempotency-Key": "a"})
    assert r.status_code == 400 and conferir(r) == {"type": "invalid_request", "code": "missing_api_version", "supported_versions": [VERSAO],
                                                    "message": "Esta loja atende a versão 2026-04-17 do protocolo, no cabeçalho API-Version."}
    r = agente.http.post("/checkout_sessions", json=corpo, headers={"Authorization": "Bearer x", "API-Version": "2025-09-29", "Idempotency-Key": "a"})
    assert r.status_code == 400 and conferir(r)["code"] == "unsupported_api_version"
    r = agente.http.post("/checkout_sessions", json=corpo, headers=CABECALHOS)
    assert r.status_code == 400 and conferir(r) == {"type": "invalid_request", "code": "idempotency_key_required", "message": "Idempotency-Key header is required"}
    r = agente.post("/checkout_sessions", corpo, chave="k", **{"Request-Id": "pedido-7"})
    assert r.headers["idempotency-key"] == "k" and r.headers["request-id"] == "pedido-7" and "idempotent-replayed" not in r.headers
    assert agente.get("/checkout_sessions/nao-existe").status_code == 404
    fechada = Agente(criar_app(app.state.loja, token="segredo"))
    assert fechada.criar("bone/preto/U").status_code == 401                                 # com segredo configurado, só ele serve
    assert Agente(criar_app(app.state.loja, token="segredo"), {**CABECALHOS, "Authorization": "Bearer segredo"}).criar("bone/preto/U").status_code == 201


def test_a_mesma_chave_nao_faz_duas_vezes(agente, loja):
    corpo = {"line_items": [{"id": "bone/preto/U"}], "currency": "brl", "capabilities": {}, "fulfillment_details": ENDERECO}
    primeira, segunda = agente.post("/checkout_sessions", corpo, chave="criar-1"), agente.post("/checkout_sessions", corpo, chave="criar-1")
    assert segunda.json() == primeira.json() and segunda.headers["idempotent-replayed"] == "true" and segunda.status_code == 201
    r = agente.post("/checkout_sessions", {**corpo, "line_items": [{"id": "bone/bege/U"}]}, chave="criar-1")
    assert r.status_code == 422 and conferir(r)["code"] == "idempotency_conflict"

    s = agente.pronta("bone/preto/U")
    pagas = [agente.post(f"/checkout_sessions/{s['id']}/complete", PAGAR, chave="pagar-1") for _ in range(3)]
    assert [p.status_code for p in pagas] == [200, 200, 200] and pagas[1].json() == pagas[0].json()
    assert len(loja.pedidos()) == 1 and loja.estoque("bone/preto/U") == 6                 # três pedidos iguais, um pedido só
    r = agente.post(f"/checkout_sessions/{s['id']}/complete", PAGAR, chave="pagar-2")
    assert r.status_code == 405 and conferir(r)["code"] == "session_completed" and len(loja.pedidos()) == 1


# ------------------------------------------------------------------ o que o caixa não aceita

def test_so_fecha_o_que_esta_pronto(agente, loja):
    s = conferir(agente.criar("bone/preto/U"))
    r = agente.post(f"/checkout_sessions/{s['id']}/complete", PAGAR)
    assert r.status_code == 400 and conferir(r)["code"] == "not_ready_for_payment"
    s = agente.pronta("bone/preto/U")
    for corpo, codigo in (({}, "missing"), ({"payment_data": {"handler_id": "cartao", "instrument": PAGAR["payment_data"]["instrument"]}}, "unsupported_payment_handler"),
                          ({"payment_data": {"handler_id": PAGAMENTO}}, "missing"), ({"payment_data": "pix"}, "missing")):
        r = agente.post(f"/checkout_sessions/{s['id']}/complete", corpo)
        assert r.status_code == 400 and conferir(r)["code"] == codigo
    assert loja.pedidos() == []


def test_cancelar(agente, loja):
    s = agente.pronta("bone/preto/U")
    r = agente.post(f"/checkout_sessions/{s['id']}/cancel", {"intent_trace": {"reason_code": "shipping_cost"}})
    assert r.status_code == 200 and conferir(r)["status"] == "canceled"
    for caminho, corpo in ((f"/checkout_sessions/{s['id']}/cancel", {}), (f"/checkout_sessions/{s['id']}", {"line_items": []}), (f"/checkout_sessions/{s['id']}/complete", PAGAR)):
        r = agente.post(caminho, corpo)
        assert r.status_code == 405 and conferir(r)["code"] == "session_canceled"
    assert loja.pedidos() == [] and loja.estoque("bone/preto/U") == 7


@pytest.mark.parametrize("corpo, codigo, param", [
    ({"line_items": [{"id": "sapato/preto/M"}], "currency": "brl", "capabilities": {}}, "invalid_item", "$.line_items[0].id"),
    ({"line_items": [{"id": "bone/preto/U"}, {"nome": "x"}], "currency": "brl", "capabilities": {}}, "invalid_item", "$.line_items[1].id"),
    ({"line_items": [{"id": "bone/preto/U", "quantity": 1.5}], "currency": "brl", "capabilities": {}}, "invalid", "$.line_items[0].quantity"),
    ({"line_items": [{"id": "bone/preto/U", "quantity": 0}], "currency": "brl", "capabilities": {}}, "invalid", "$.line_items[0].quantity"),
    ({"line_items": [], "currency": "brl", "capabilities": {}}, "missing", "$.line_items"),
    ({"line_items": [{"id": "bone/preto/U"}], "currency": "usd", "capabilities": {}}, "unsupported_currency", "$.currency"),
    ({"line_items": [{"id": "bone/preto/U"}], "currency": "brl"}, "missing", "$.capabilities"),
    ({"line_items": [{"id": "bone/preto/U"}], "currency": "brl", "capabilities": {}, "discounts": {"codes": "PRIMEIRA10"}}, "invalid", "$.discounts.codes"),
])
def test_pedido_torto(agente, corpo, codigo, param):
    r = agente.post("/checkout_sessions", corpo)
    erro = conferir(r)
    assert r.status_code == 400 and erro["code"] == codigo and erro["param"] == param


def test_corpo_que_nao_e_json_e_endereco_que_nao_serve(agente):
    r = agente.http.post("/checkout_sessions", content=b"isto nao e json", headers={**CABECALHOS, "Idempotency-Key": "x"})
    assert r.status_code == 400 and conferir(r)["code"] == "invalid_json"
    r = agente.http.post("/checkout_sessions", content=b"[1, 2]", headers={**CABECALHOS, "Idempotency-Key": "y"})
    assert r.status_code == 400 and conferir(r)["code"] == "invalid"
    fora = {**ENDERECO, "address": {**ENDERECO["address"], "country": "US", "postal_code": "94131"}}
    s = conferir(agente.criar("bone/preto/U", fulfillment_details=fora))
    assert codigos(s) == ["missing", "region_restricted"] and s["fulfillment_options"] == []
    torto = {**ENDERECO, "address": {**ENDERECO["address"], "postal_code": "2901"}}
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"fulfillment_details": torto, "selected_fulfillment_options": [{"type": "shipping", "option_id": "drone", "item_ids": []}]}))
    assert codigos(s) == ["missing", "invalid", "missing"]
    s = conferir(agente.post(f"/checkout_sessions/{s['id']}", {"fulfillment_details": ENDERECO, "selected_fulfillment_options": [{"type": "shipping", "option_id": "drone", "item_ids": []}]}))
    assert codigos(s) == ["missing", "invalid"] and s["status"] == "not_ready_for_payment"
