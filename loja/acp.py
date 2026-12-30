"""A mesma loja, para o agente dos outros: o caixa atendendo o ACP (Agentic Commerce Protocol), versão 2026-04-17.

    GET  /.well-known/acp.json                 o que esta loja atende
    GET  /produtos                             os itens que dá para pôr numa sessão (não é o feed do ACP: é só a lista)
    POST /checkout_sessions                    cria a sessão, que é a sacola
    POST /checkout_sessions/{id}               muda os itens, o endereço, a entrega e o cupom
    GET  /checkout_sessions/{id}               o estado de agora
    POST /checkout_sessions/{id}/complete      fecha a compra
    POST /checkout_sessions/{id}/cancel        desiste

Aqui não tem vendedor: quem conversa com a pessoa é o agente de fora. O que não muda é o caixa. Preço, frete, cupom e
total só saem dele, e a compra só fecha se a sessão ainda estiver igual à última resposta que o agente recebeu.

O pagamento é de mentira: o único jeito de pagar é o `pix_de_mentira`, que aceita qualquer coisa e não cobra nada.
Do endereço, o servidor guarda só o CEP. Nome, e-mail e telefone que chegarem são jogados fora.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import secrets
import threading

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .caixa import Compra, Loja

VERSAO = "2026-04-17"
PAGAMENTO = "pix_de_mentira"
PAGINA = "https://mandelli05.github.io/pode-embrulhar"
REPOSITORIO = "https://github.com/mandelli05/pode-embrulhar"
AVISO = "Loja de exemplo: nada é cobrado e nada é entregue. Do endereço, só o CEP é guardado."


class Recusa(Exception):
    """Uma resposta de erro no formato do protocolo: {type, code, message, param}."""

    def __init__(self, status: int, codigo: str, mensagem: str, param: str | None = None, tipo: str = "invalid_request", **extra):
        self.status = status
        self.corpo = {"type": tipo, "code": codigo, "message": mensagem, **({"param": param} if param else {}), **extra}


def dias_uteis(inicio: dt.datetime, dias: int) -> dt.datetime:
    """Soma dias úteis: sábado e domingo não contam."""
    dia = inicio
    while dias > 0:
        dia += dt.timedelta(days=1)
        if dia.weekday() < 5:
            dias -= 1
    return dia


def forma_de_pagar() -> dict:
    return {"id": PAGAMENTO, "name": "io.github.mandelli05.pix_de_mentira", "display_name": "Pix de mentira (nada é cobrado)", "version": VERSAO,
            "spec": REPOSITORIO + "/blob/main/dados/pix_de_mentira/LEIAME.md", "requires_delegate_payment": False, "requires_pci_compliance": False, "psp": "nenhum",
            "config_schema": PAGINA + "/dados/pix_de_mentira/config.json", "instrument_schemas": [PAGINA + "/dados/pix_de_mentira/instrumento.json"],
            "config": {"environment": "de_mentira"}}


class Sessao:
    def __init__(self, compra: Compra):
        self.id = "cs_" + secrets.token_hex(8)
        self.compra = compra
        self.estado = "aberta"               # aberta, completa ou cancelada
        self.codigos: list[str] = []         # os cupons que o agente pediu, na ordem
        self.recusados: list[dict] = []
        self.avisos: list[dict] = []         # o que não deu para fazer no último pedido
        self.selo: str | None = None         # o selo do estado que o agente viu por último
        self.pedido: dict | None = None


def criar_app(loja: Loja | None = None, token: str | None = None, endereco: str | None = None, agora=None) -> FastAPI:
    """O servidor do ACP em cima de um caixa. `token` é o segredo do Bearer: sem ele, qualquer Bearer serve (é uma loja de exemplo).

    `agora()` devolve a data e a hora, com fuso. Serve para a validade dos cupons e para o prazo das entregas.
    """
    loja = loja or Loja(caminho=os.environ.get("LOJA_BANCO", ":memory:"))
    token = token if token is not None else os.environ.get("LOJA_TOKEN") or None
    endereco = (endereco or os.environ.get("LOJA_ENDERECO") or "http://localhost:8000").rstrip("/")
    agora = agora or (lambda: dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))))        # o horário de Brasília
    cadastro = loja.cadastro
    sessoes: dict[str, Sessao] = {}
    repetidos: dict[tuple, dict] = {}        # (quem, caminho, chave) -> {impressao, resposta}
    trava = threading.Lock()
    app = FastAPI(title="Pode embrulhar", version=VERSAO, docs_url=None, redoc_url=None, openapi_url=None)

    # ------------------------------------------------------------------ do caixa para o formato do protocolo

    def total(tipo: str, texto: str, valor: int) -> dict:
        return {"type": tipo, "display_text": texto, "amount": valor}

    def erro(codigo: str, texto: str, param: str | None = None) -> dict:
        return {"type": "error", "code": codigo, "content_type": "plain", "content": texto, **({"param": param} if param else {})}

    def em_acp(s: Sessao) -> dict:
        """A sessão do jeito que o protocolo descreve. Todos os números vêm do resumo do caixa."""
        r = s.pedido if s.pedido else s.compra.resumo()
        entregas = [s.pedido["entrega"]] if s.pedido else r["entregas"]
        escolhida = s.pedido["entrega"]["id"] if s.pedido else r["entrega"]
        momento = agora()
        linhas = []
        for x in r["linhas"]:
            tem = loja.estoque(x["sku"])
            linhas.append({
                "id": "li:" + x["sku"], "item": {"id": x["sku"], "name": x["nome"], "unit_amount": x["preco"]}, "quantity": x["quantidade"],
                "name": x["nome"], "unit_amount": x["preco"], "sku": x["sku"], "product_id": x["sku"].split("/")[0],
                **({} if s.pedido else {"availability_status": "out_of_stock" if tem == 0 else "low_stock" if tem < x["quantidade"] else "in_stock",
                                        "available_quantity": tem}),
                "max_quantity_per_order": cadastro["maximo_por_item"],
                "totals": [total("items_base_amount", "Itens", x["total"]), total("total", "Total da linha", x["total"])]})
        totais = [total("items_base_amount", "Itens", r["itens"])]
        if r["desconto"]:
            totais.append(total("discount", "Cupom " + r["cupom"]["codigo"], r["desconto"]))
        totais.append(total("subtotal", "Subtotal", r["itens"] - r["desconto"]))
        if r["frete"] is not None:
            totais.append(total("fulfillment", next(e["nome"] for e in entregas if e["id"] == escolhida), r["frete"]))
        totais.append(total("total", "Total", r["total"]))

        mensagens = [{"type": "info", "content_type": "plain", "content": AVISO}]
        if s.estado == "aberta":
            falta = r["falta"]
            if "sacola" in falta:
                mensagens.append(erro("missing", "A sessão não tem itens.", "$.line_items"))
            for i, x in enumerate(r["linhas"]):
                if x["sku"] in r["esgotou"]:
                    tem = loja.estoque(x["sku"])
                    mensagens.append(erro("out_of_stock" if tem == 0 else "low_stock", f"{x['nome']}: o estoque não dá mais para essa quantidade.", f"$.line_items[{i}]"))
            if "cep" in falta:
                mensagens.append(erro("missing", "Falta o endereço de entrega, com o CEP.", "$.fulfillment_details.address"))
            elif "entrega" in falta:
                mensagens.append(erro("missing", "Falta escolher a entrega.", "$.selected_fulfillment_options"))
            mensagens.extend(s.avisos)

        cupom = r["cupom"]
        descontos = {"codes": list(s.codigos), "applied": [], "rejected": list(s.recusados)}
        if cupom and cupom["vale"]:
            regra = cadastro["cupons"][cupom["codigo"]]
            descontos["applied"].append({"id": cupom["codigo"], "code": cupom["codigo"], "amount": r["desconto"], "automatic": False,
                                         "coupon": {"id": cupom["codigo"], "name": cupom["descricao"],
                                                    **({"percent_off": regra["valor"]} if regra["tipo"] == "percentual" else {})}})
        elif cupom:
            descontos["rejected"].append({"code": cupom["codigo"], "reason": "discount_code_minimum_not_met",
                                          "message": "O cupom fica na sessão e passa a valer quando os itens chegarem ao mínimo."})

        resposta = {
            "id": s.id, "protocol": {"version": VERSAO},
            "status": {"completa": "completed", "cancelada": "canceled"}.get(s.estado, "not_ready_for_payment" if r.get("falta") else "ready_for_payment"),
            "currency": cadastro["moeda"], "locale": "pt-BR", "timezone": "America/Sao_Paulo",
            "capabilities": {"payment": {"handlers": [forma_de_pagar()]}},
            "line_items": linhas, "totals": totais,
            "fulfillment_options": [{"type": "shipping", "id": e["id"], "title": e["nome"], "description": f"Chega em até {e['dias']} dias úteis.",
                                     "latest_delivery_time": dias_uteis(momento, e["dias"]).isoformat(timespec="seconds"),
                                     "totals": [total("total", e["nome"], e["preco"])]} for e in entregas],
            "messages": mensagens, "links": [{"type": "about_us", "url": REPOSITORIO}],
        }
        if escolhida:
            resposta["selected_fulfillment_options"] = [{"type": "shipping", "option_id": escolhida, "item_ids": [x["sku"] for x in r["linhas"]]}]
        if s.codigos or cupom:
            resposta["discounts"] = descontos
        if s.pedido:
            numero = s.pedido["numero"]
            resposta["order"] = {
                "id": numero, "checkout_session_id": s.id, "order_number": numero, "permalink_url": f"{endereco}/pedidos/{numero}", "status": "confirmed",
                "confirmation": {"confirmation_number": numero, "confirmation_email_sent": False},
                "line_items": [{"id": "li:" + x["sku"], "title": x["nome"], "product_id": x["sku"].split("/")[0], "unit_price": x["preco"], "subtotal": x["total"],
                                "quantity": {"ordered": x["quantidade"], "current": x["quantidade"]}} for x in r["linhas"]],
                "totals": totais}
        if s.estado == "aberta":
            s.selo = s.compra.resumo()["selo"]          # é este estado que o agente vai mostrar à pessoa, e é ele que o complete fecha
        return resposta

    # ------------------------------------------------------------------ do pedido do agente para o caixa

    def por_itens(s: Sessao, itens, caminho: str = "$.line_items") -> None:
        """A lista do pedido vira a sacola inteira. A quantidade vem em `quantity` ou repetindo o id do item."""
        if not isinstance(itens, list):
            raise Recusa(400, "invalid", "line_items tem que ser uma lista.", caminho)
        queridos: dict[str, int] = {}
        de_onde: dict[str, int] = {}
        for i, item in enumerate(itens):
            sku = item.get("id") if isinstance(item, dict) else None
            quantidade = item.get("quantity", 1) if isinstance(item, dict) else None
            if not isinstance(sku, str) or not loja.variacao(sku):
                raise Recusa(400, "invalid_item", "Não existe item com esse id. A lista está em /produtos.", f"{caminho}[{i}].id")
            if not isinstance(quantidade, int) or isinstance(quantidade, bool) or quantidade < 1:
                raise Recusa(400, "invalid", "quantity tem que ser um inteiro a partir de 1.", f"{caminho}[{i}].quantity")
            queridos[sku] = queridos.get(sku, 0) + quantidade
            de_onde.setdefault(sku, i)
        for sku in [x for x in s.compra.sacola if x not in queridos]:
            s.compra.tirar(sku)
        for sku, quantidade in queridos.items():
            if s.compra.mudar(sku, quantidade)["ok"]:
                continue
            # não coube: passa do máximo por item ou do estoque. Fica o que cabe, e o agente é avisado
            nome, onde = loja.variacao(sku)["nome"], f"{caminho}[{de_onde[sku]}]"
            tem, maximo = loja.estoque(sku), cadastro["maximo_por_item"]
            if tem <= 0:
                s.compra.tirar(sku)
                s.avisos.append(erro("out_of_stock", f"{nome} acabou e ficou fora da sessão.", onde))
            elif tem < maximo:
                s.compra.mudar(sku, tem)
                s.avisos.append(erro("low_stock", f"{nome}: só tem {tem} no estoque. A quantidade foi ajustada.", onde))
            else:
                s.compra.mudar(sku, maximo)
                s.avisos.append(erro("quantity_exceeded", f"{nome}: o caixa só deixa levar até {maximo} de cada item. A quantidade foi ajustada.", onde))

    def por_endereco(s: Sessao, detalhes) -> None:
        endereco_ = detalhes.get("address") if isinstance(detalhes, dict) else None
        if not isinstance(endereco_, dict):
            return
        if str(endereco_.get("country", "")).upper() not in ("BR", "BRA"):
            s.avisos.append(erro("region_restricted", "A loja só entrega no Brasil.", "$.fulfillment_details.address.country"))
        elif not s.compra.cep(str(endereco_.get("postal_code", "")))["ok"]:
            s.avisos.append(erro("invalid", "O CEP tem que ter oito números.", "$.fulfillment_details.address.postal_code"))

    def por_entrega(s: Sessao, escolhas) -> None:
        if not isinstance(escolhas, list) or not escolhas:
            return
        opcao = escolhas[0].get("option_id") if isinstance(escolhas[0], dict) else None
        feito = s.compra.entrega(opcao) if isinstance(opcao, str) else {"ok": False, "motivo": "nao_existe"}
        if not feito["ok"]:
            texto = "Sem o CEP não dá para escolher a entrega." if feito["motivo"] == "falta_cep" else "Essa entrega não existe. As opções estão em fulfillment_options."
            s.avisos.append(erro("missing" if feito["motivo"] == "falta_cep" else "invalid", texto, "$.selected_fulfillment_options[0].option_id"))

    def por_cupons(s: Sessao, corpo: dict) -> None:
        """O caixa aceita um cupom por compra: vale o último código bom da lista."""
        descontos = corpo.get("discounts")
        codigos = descontos.get("codes") if isinstance(descontos, dict) and "codes" in descontos else corpo.get("coupons")
        if codigos is None:
            return
        if not isinstance(codigos, list) or not all(isinstance(c, str) for c in codigos):
            raise Recusa(400, "invalid", "Os códigos de cupom têm que ser uma lista de textos.", "$.discounts.codes")
        s.codigos, s.recusados = ["".join(c.upper().split()) for c in codigos], []
        s.compra.cupom(None)
        bons = []
        for codigo in s.codigos:
            feito = s.compra.cupom(codigo)
            if feito["ok"]:
                bons.append(codigo)
            else:
                vencido = feito["motivo"] == "cupom_expirado"
                s.recusados.append({"code": codigo, "reason": "discount_code_expired" if vencido else "discount_code_invalid",
                                    "message": "Esse cupom já venceu." if vencido else "O caixa não conhece esse cupom."})
        for codigo in bons[:-1]:
            s.recusados.append({"code": codigo, "reason": "discount_code_combination_disallowed", "message": "O caixa aceita um cupom por compra."})

    # ------------------------------------------------------------------ os cabeçalhos, a chave de repetição e as respostas

    def responder(pedido: Request, status: int, corpo: dict, repetida: bool = False, **cabecalhos) -> JSONResponse:
        extras = {k: v for k, v in (("Idempotency-Key", pedido.headers.get("idempotency-key")), ("Request-Id", pedido.headers.get("request-id"))) if v}
        if repetida:
            extras["Idempotent-Replayed"] = "true"
        return JSONResponse(corpo, status_code=status, headers={**extras, **cabecalhos})

    def conferir_cabecalhos(pedido: Request) -> str:
        """Devolve quem está pedindo. Sem Bearer, com o segredo errado ou com versão que a loja não atende, recusa."""
        autorizacao = pedido.headers.get("authorization", "")
        quem = autorizacao[7:].strip() if autorizacao.lower().startswith("bearer ") else ""
        if not quem or (token and not secrets.compare_digest(quem.encode(), token.encode())):
            raise Recusa(401, "unauthorized", "Falta o cabeçalho Authorization: Bearer com o segredo desta loja.")
        versao = pedido.headers.get("api-version")
        if versao != VERSAO:
            raise Recusa(400, "unsupported_api_version" if versao else "missing_api_version",
                         "Esta loja atende a versão " + VERSAO + " do protocolo, no cabeçalho API-Version.", supported_versions=[VERSAO])
        return hashlib.sha256(quem.encode()).hexdigest()[:16]

    async def atender(pedido: Request, fazer) -> JSONResponse:
        """O caminho de todo POST: cabeçalhos, chave de repetição, corpo, e só então o caixa."""
        try:
            quem = conferir_cabecalhos(pedido)
            chave = pedido.headers.get("idempotency-key", "")
            if not 1 <= len(chave) <= 255:
                raise Recusa(400, "idempotency_key_required", "Idempotency-Key header is required")
            cru = await pedido.body()
            marca, impressao = (quem, pedido.url.path, chave), hashlib.sha256(cru).hexdigest()
            with trava:
                visto = repetidos.get(marca)
                if visto and visto["impressao"] != impressao:
                    raise Recusa(422, "idempotency_conflict", "Idempotency-Key has already been used with a different request body")
                if visto and visto["resposta"] is None:
                    return responder(pedido, 409, Recusa(409, "idempotency_in_flight", "A request with this Idempotency-Key is currently being processed").corpo,
                                     **{"Retry-After": "1"})
                if visto:
                    return responder(pedido, *visto["resposta"], repetida=True)
                if len(repetidos) >= 5000:
                    del repetidos[next(iter(repetidos))]
                repetidos[marca] = {"impressao": impressao, "resposta": None}
            try:
                try:
                    corpo = json.loads(cru or b"{}")
                except ValueError:
                    raise Recusa(400, "invalid_json", "O corpo do pedido tem que ser JSON.") from None
                if not isinstance(corpo, dict):
                    raise Recusa(400, "invalid", "O corpo do pedido tem que ser um objeto JSON.")
                with trava:
                    resposta = fazer(corpo, chave)
            except Recusa as recusa:
                resposta = (recusa.status, recusa.corpo)
            except Exception:                            # nada de pedido preso: a chave fica livre para tentar de novo
                with trava:
                    repetidos.pop(marca, None)
                raise
            with trava:
                repetidos[marca] = {"impressao": impressao, "resposta": resposta}
            return responder(pedido, *resposta)
        except Recusa as recusa:
            return responder(pedido, recusa.status, recusa.corpo)

    def achar(numero: str, aberta: bool = False) -> Sessao:
        s = sessoes.get(numero)
        if not s:
            raise Recusa(404, "not_found", "Não existe sessão com esse id.")
        if aberta and s.estado != "aberta":
            raise Recusa(405, "session_completed" if s.estado == "completa" else "session_canceled", "Essa sessão já terminou e não muda mais.")
        return s

    # ------------------------------------------------------------------ as rotas

    @app.get("/")
    def raiz():
        return {"loja": cadastro["nome"], "aviso": AVISO, "protocolo": "/.well-known/acp.json", "produtos": "/produtos", "pagina": PAGINA}

    @app.get("/.well-known/acp.json")
    def descoberta():
        return JSONResponse({
            "protocol": {"name": "acp", "version": VERSAO, "supported_versions": [VERSAO], "documentation_url": REPOSITORIO},
            "api_base_url": endereco, "transports": ["rest"],
            "capabilities": {"services": ["checkout"], "supported_currencies": [cadastro["moeda"]], "supported_locales": ["pt-BR"]},
        }, headers={"Cache-Control": "public, max-age=3600"})

    @app.get("/produtos")
    def produtos():
        """Os itens que dá para pôr numa sessão. O id de cada um é produto/cor/tamanho."""
        return {"currency": cadastro["moeda"], "items": [
            {"id": v["sku"], "name": v["nome"], "unit_amount": v["preco"], "in_stock": loja.estoque(v["sku"]) > 0}
            for p in cadastro["produtos"] for cor in p["cores"] for tamanho in p["tamanhos"] for v in [loja.variacao(f"{p['id']}/{cor}/{tamanho}")]]}

    @app.get("/pedidos/{numero}")
    def pedido_feito(numero: str):
        pedido = loja.pedido(numero)
        if not pedido:
            return JSONResponse({"type": "invalid_request", "code": "not_found", "message": "Não existe pedido com esse número."}, status_code=404)
        return {"numero": pedido["numero"], "estado": pedido["estado"], "linhas": pedido["linhas"], "itens": pedido["itens"], "desconto": pedido["desconto"],
                "frete": pedido["frete"], "total": pedido["total"], "aviso": AVISO}

    @app.post("/checkout_sessions")
    async def criar(pedido: Request):
        def fazer(corpo: dict, chave: str):
            if not isinstance(corpo.get("line_items"), list) or not corpo["line_items"]:
                raise Recusa(400, "missing", "line_items tem que trazer pelo menos um item.", "$.line_items")
            if str(corpo.get("currency", "")).lower() != cadastro["moeda"]:
                raise Recusa(400, "unsupported_currency", "A loja só vende em " + cadastro["moeda"] + ".", "$.currency")
            if not isinstance(corpo.get("capabilities"), dict):
                raise Recusa(400, "missing", "capabilities é obrigatório, mesmo vazio.", "$.capabilities")
            s = Sessao(Compra(loja, agora().date().isoformat()))
            por_itens(s, corpo["line_items"])
            por_endereco(s, corpo.get("fulfillment_details"))
            por_cupons(s, corpo)
            if len(sessoes) >= 2000:
                del sessoes[next(iter(sessoes))]
            sessoes[s.id] = s
            return 201, em_acp(s)
        return await atender(pedido, fazer)

    @app.post("/checkout_sessions/{numero}")
    async def mudar(numero: str, pedido: Request):
        def fazer(corpo: dict, chave: str):
            s = achar(numero, aberta=True)
            s.avisos = []
            if "line_items" in corpo:
                por_itens(s, corpo["line_items"])
            por_endereco(s, corpo.get("fulfillment_details"))
            por_entrega(s, corpo.get("selected_fulfillment_options"))
            por_cupons(s, corpo)
            return 200, em_acp(s)
        return await atender(pedido, fazer)

    @app.get("/checkout_sessions/{numero}")
    def ver(numero: str, pedido: Request):
        try:
            conferir_cabecalhos(pedido)
            with trava:
                return responder(pedido, 200, em_acp(achar(numero)))
        except Recusa as recusa:
            return responder(pedido, recusa.status, recusa.corpo)

    @app.post("/checkout_sessions/{numero}/complete")
    async def completar(numero: str, pedido: Request):
        def fazer(corpo: dict, chave: str):
            s = achar(numero, aberta=True)
            pagamento = corpo.get("payment_data")
            if not isinstance(pagamento, dict):
                raise Recusa(400, "missing", "payment_data é obrigatório.", "$.payment_data")
            if pagamento.get("handler_id") != PAGAMENTO:
                raise Recusa(400, "unsupported_payment_handler", "Esta loja só aceita o " + PAGAMENTO + ", que não cobra nada.", "$.payment_data.handler_id")
            credencial = pagamento["instrument"].get("credential") if isinstance(pagamento.get("instrument"), dict) else None
            if not isinstance(credencial, dict) or not isinstance(credencial.get("token"), str):
                raise Recusa(400, "missing", "payment_data.instrument.credential.token é obrigatório. Pode ser qualquer texto.", "$.payment_data.instrument")
            falta = s.compra.resumo()["falta"]
            if falta:
                if "estoque" in falta:
                    raise Recusa(409, "out_of_stock", "O estoque mudou e não dá mais para fechar assim. Peça a sessão de novo para ver o que mudou.")
                raise Recusa(400, "not_ready_for_payment", "A sessão ainda não está pronta para pagar. Veja o que falta em messages.")
            feito = loja.fechar(s.compra, s.selo, f"{s.id}/{chave}")
            if not feito["ok"]:                          # o estoque acabou no meio, ou a sessão mudou depois da última resposta
                codigo = "out_of_stock" if feito["motivo"] in ("sem_estoque", "falta") else "session_changed"
                raise Recusa(409, codigo, "A sessão não está mais como na última resposta. Peça de novo e confira antes de fechar.")
            s.pedido = loja.pagar(feito["pedido"]["numero"])["pedido"]        # o pagamento é de mentira: só muda o estado
            s.estado, s.avisos = "completa", []
            return 200, em_acp(s)
        return await atender(pedido, fazer)

    @app.post("/checkout_sessions/{numero}/cancel")
    async def cancelar(numero: str, pedido: Request):
        def fazer(corpo: dict, chave: str):
            s = achar(numero, aberta=True)
            s.estado, s.avisos = "cancelada", []           # a sacola não reservava estoque: não tem o que devolver
            return 200, em_acp(s)
        return await atender(pedido, fazer)

    app.state.loja, app.state.sessoes = loja, sessoes
    return app
