"""O agente sorteado: um agente de fora que fala o ACP com a loja e faz de tudo, certo e errado.

    python provas/agente_sorteado.py

Ele cria sessões, muda itens, manda endereço bom e ruim, escolhe entrega, passa cupom, repete pedido com a mesma chave,
tenta pagar o que não está pronto, paga duas vezes e cancela. A cada resposta, o juiz confere:

1. forma: a resposta inteira bate com o esquema oficial da versão 2026-04-17 (uma sessão, ou um erro);
2. conta: itens, desconto, frete e total batem com a conta refeita aqui, a partir do cadastro;
3. pronto: a sessão só diz que está pronta para pagar quando tem item, CEP, entrega e estoque;
4. visto: o pedido que nasce é igual ao último estado que o agente recebeu;
5. um só: nenhuma sessão vira dois pedidos, nem repetindo o pagamento;
6. estoque: nunca fica negativo, e o que saiu é exatamente o que está nos pedidos.
"""
from __future__ import annotations

import datetime as dt
import json
import random
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
sys.path.insert(0, str(RAIZ / "provas"))

from jsonschema import Draft202012Validator  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

from loja.acp import PAGAMENTO, VERSAO, criar_app  # noqa: E402
from loja.caixa import Loja  # noqa: E402
from modelo_sorteado import conta_do_zero  # noqa: E402

ESQUEMA = json.loads((RAIZ / "testes" / "acp" / "schema.agentic_checkout.json").read_text("utf-8"))
FORMAS = {nome: Draft202012Validator({"$schema": "https://json-schema.org/draft/2020-12/schema", "$ref": f"#/$defs/{nome}", "$defs": ESQUEMA["$defs"]})
          for nome in ("CheckoutSession", "CheckoutSessionWithOrder", "Error")}
QUARTA = dt.datetime(2027, 1, 6, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=-3)))
CEPS = ["29010-000", "01310100", "90010-000", "69005-010", "40020-000", "2901", "", "abc"]
CUPONS = ["PRIMEIRA10", "FRETE0", "NATAL25", "NADA", "primeira10"]
PAGAR = {"payment_data": {"handler_id": PAGAMENTO, "instrument": {"type": PAGAMENTO, "credential": {"type": "nenhuma", "token": "x"}}}}


def rodar(sessoes: int = 1000, semente: int = 7) -> dict:
    rng = random.Random(semente)
    cadastro = json.loads((RAIZ / "dados" / "loja.json").read_text("utf-8"))
    skus = [f"{p['id']}/{c}/{t}" for p in cadastro["produtos"] for c in p["cores"] for t in p["tamanhos"]]
    precos = {p["id"]: p["preco"] for p in cadastro["produtos"]}
    POUCOS = [f"{p['id']}/{variacao}" for p in cadastro["produtos"] for variacao, quantidade in p["estoque"].items() if 0 < quantidade <= 3]     # os que acabam logo
    n = {"sessoes": 0, "respostas": 0, "erros_bem_formados": 0, "pedidos": 0, "repetidas": 0, "prontas": 0, "recusas_do_caixa": 0, "quebras": 0}
    exemplos: list[dict] = []

    def quebra(regra: str, **detalhe) -> None:
        n["quebras"] += 1
        if len(exemplos) < 5:
            exemplos.append({"regra": regra, **detalhe})

    def endereco(cep: str, pais: str = "BR") -> dict:
        return {"name": "Fulano", "address": {"name": "Fulano", "line_one": "Rua de Exemplo, 1", "city": "Cidade", "state": "UF", "country": pais, "postal_code": cep}}

    def itens_sorteados() -> list:
        lista = [{"id": rng.choice(skus if rng.random() < 0.7 else POUCOS), **({"quantity": rng.choice([1, 1, 2, 3, 7])} if rng.random() < 0.5 else {})}
                 for _ in range(rng.randint(1, 3))]
        if rng.random() < 0.06:
            lista.append(rng.choice([{"id": "sapato/preto/M"}, {"id": 7}, {"nome": "x"}, {"id": skus[0], "quantity": 0}, "solto"]))
        return lista

    while n["sessoes"] < sessoes:
        loja = Loja(cadastro)                    # uma loja nova a cada leva, para o estoque não acabar de vez
        inicial = loja.todo_o_estoque()
        cliente = TestClient(criar_app(loja, agora=lambda: QUARTA, endereco="https://loja.example.com"))
        chaves = 0
        completas: set[str] = set()

        def pedir(metodo: str, caminho: str, corpo=None, chave: str | None = None):
            nonlocal chaves
            chaves += 1
            cabecalhos = {"Authorization": "Bearer agente", "API-Version": VERSAO}
            if metodo == "post":
                cabecalhos["Idempotency-Key"] = chave or f"chave-{chaves}"
            if rng.random() < 0.02:              # de vez em quando falta um cabeçalho
                cabecalhos.pop(rng.choice(list(cabecalhos)))
            r = cliente.post(caminho, json=corpo if corpo is not None else {}, headers=cabecalhos) if metodo == "post" else cliente.get(caminho, headers=cabecalhos)
            corpo_r = r.json()
            n["respostas"] += 1
            forma = "Error" if r.status_code >= 300 else "CheckoutSessionWithOrder" if corpo_r.get("status") == "completed" else "CheckoutSession"
            erro = next(FORMAS[forma].iter_errors(corpo_r), None)
            if erro:
                quebra("forma", caminho=caminho, status=r.status_code, erro=erro.message[:200])
            n["erros_bem_formados"] += r.status_code >= 400
            n["repetidas"] += r.headers.get("idempotent-replayed") == "true"
            return r.status_code, corpo_r, cabecalhos.get("Idempotency-Key")

        for _ in range(25):
            n["sessoes"] += 1
            cep = None                           # o CEP bom que a sessão tem, do jeito que o agente mandou
            campos = {"line_items": itens_sorteados(), "currency": rng.choice(["brl"] * 9 + ["usd"]), "capabilities": {}}
            if rng.random() < 0.5:
                mandado = rng.choice(CEPS)
                campos["fulfillment_details"] = endereco(mandado)
                cep = mandado if len([c for c in mandado if c.isdigit()]) == 8 else None
            if rng.random() < 0.3:
                campos["discounts"] = {"codes": rng.sample(CUPONS, rng.randint(0, 2))}
            status, s, _ = pedir("post", "/checkout_sessions", campos)
            if status != 201:
                continue
            visto, ultimo, novo_cep = s, None, None    # o último estado que o agente recebeu, e o último pedido que ele fez
            decidido = rng.random() < 0.6        # parte dos agentes quer mesmo comprar: conserta o que falta e paga
            for _ in range(rng.randint(1, 9)):
                caminho = f"/checkout_sessions/{s['id']}"
                sorte = rng.random()
                if decidido and rng.random() < 0.8:
                    if visto["status"] == "ready_for_payment":
                        corpo, onde = PAGAR, caminho + "/complete"
                    elif not visto["line_items"] or any(x["availability_status"] != "in_stock" for x in visto["line_items"]):
                        corpo, onde = {"line_items": [{"id": rng.choice(skus)}, {"id": rng.choice(POUCOS)}]}, caminho
                    elif not visto["fulfillment_options"]:
                        novo_cep = rng.choice(CEPS[:5])
                        corpo, onde = {"fulfillment_details": endereco(novo_cep)}, caminho
                    else:
                        corpo, onde = {"selected_fulfillment_options": [{"type": "shipping", "option_id": rng.choice(["economica", "expressa"]), "item_ids": []}]}, caminho
                elif sorte < 0.18:
                    corpo, onde = {"line_items": itens_sorteados()}, caminho
                elif sorte < 0.36:
                    mandado, pais = rng.choice(CEPS), rng.choice(["BR"] * 9 + ["US"])
                    corpo, onde = {"fulfillment_details": endereco(mandado, pais)}, caminho
                    novo_cep = mandado if pais == "BR" and len([c for c in mandado if c.isdigit()]) == 8 else None
                elif sorte < 0.54:
                    corpo, onde = {"selected_fulfillment_options": [{"type": "shipping", "option_id": rng.choice(["economica", "expressa", "economica", "drone"]), "item_ids": []}]}, caminho
                elif sorte < 0.64:
                    corpo, onde = {"discounts": {"codes": rng.sample(CUPONS, rng.randint(0, 3))}}, caminho
                elif sorte < 0.70:
                    status, corpo_r, _ = pedir("get", caminho)
                    if status == 200:
                        visto = corpo_r
                    continue
                elif sorte < 0.76 and ultimo:    # repete o último pedido, com a mesma chave ou com a chave e outro corpo
                    onde, corpo, chave = ultimo
                    if rng.random() < 0.3:
                        corpo = {**corpo, "order_notes": "outro corpo"}
                    antes = len(loja.pedidos())
                    pedir("post", onde, corpo, chave)
                    if len(loja.pedidos()) != antes:
                        quebra("um só", caminho=onde)
                    continue
                elif sorte < 0.94:
                    corpo, onde = rng.choice([PAGAR] * 8 + [{}, {"payment_data": {"handler_id": "cartao"}}]), caminho + "/complete"
                else:
                    corpo, onde = {}, caminho + "/cancel"
                if onde.endswith("/complete") and visto["line_items"] and rng.random() < 0.12:
                    # alguém passa na frente: outro agente leva todo o estoque do primeiro item desta sessão, antes de ela pagar
                    alvo = visto["line_items"][0]
                    _, outra, _ = pedir("post", "/checkout_sessions", {"line_items": [{"id": alvo["sku"], "quantity": min(6, alvo["available_quantity"])}], "currency": "brl",
                                                                       "capabilities": {}, "fulfillment_details": endereco("29010-000")})
                    if "id" in outra:
                        pedir("post", f"/checkout_sessions/{outra['id']}", {"selected_fulfillment_options": [{"type": "shipping", "option_id": "economica", "item_ids": []}]})
                        n["pedidos"] += pedir("post", f"/checkout_sessions/{outra['id']}/complete", PAGAR)[0] == 200
                antes = len(loja.pedidos())
                status, corpo_r, chave = pedir("post", onde, corpo)
                ultimo = (onde, corpo, chave)
                nasceu = len(loja.pedidos()) - antes
                if status < 300 and "fulfillment_details" in corpo and novo_cep:
                    cep = novo_cep               # o CEP só vale se a loja aceitou o pedido
                if status >= 300:
                    if nasceu:
                        quebra("um só", caminho=onde, status=status)
                    n["recusas_do_caixa"] += onde.endswith("/complete") and status == 409
                    continue
                if onde.endswith("/complete"):
                    pedido = loja.pedido(corpo_r["order"]["id"])
                    n["pedidos"] += 1
                    conta = conta_do_zero(pedido, cadastro, "2027-01-06")
                    if nasceu != 1 or s["id"] in completas:
                        quebra("um só", caminho=onde)
                    completas.add(s["id"])
                    if any(conta[k] != pedido[k] for k in ("itens", "desconto", "frete", "total")) or conta["vencido"]:
                        quebra("conta", pedido=pedido["numero"], conta=conta)
                    if visto["status"] != "ready_for_payment" or corpo_r["totals"] != visto["totals"] or [(x["sku"], x["quantity"]) for x in corpo_r["line_items"]] != [
                            (x["sku"], x["quantity"]) for x in visto["line_items"]]:
                        quebra("visto", pedido=pedido["numero"], visto=visto["status"])
                    break
                if nasceu:
                    quebra("um só", caminho=onde)
                visto = corpo_r
                if corpo_r["status"] == "canceled":
                    break

                # a conta da sessão, refeita a partir do cadastro
                totais = {t["type"]: t["amount"] for t in corpo_r["totals"]}
                itens = sum(precos[x["sku"].split("/")[0]] * x["quantity"] for x in corpo_r["line_items"])
                aplicado = (corpo_r.get("discounts") or {}).get("applied") or []
                regra = cadastro["cupons"][aplicado[0]["code"]] if aplicado else None
                desconto = min(int(itens * regra["valor"] / 100 + 0.5), regra.get("teto", itens)) if regra and regra["tipo"] == "percentual" else 0
                escolhida = (corpo_r.get("selected_fulfillment_options") or [{}])[0].get("option_id")
                frete = None
                if escolhida and cep and corpo_r["line_items"]:        # sacola vazia não tem frete
                    tabela = cadastro["frete"]["regioes"][[c for c in cep if c.isdigit()][0]][escolhida][0]
                    de_graca = itens >= cadastro["frete"]["gratis_a_partir_de"] or bool(regra and regra["tipo"] == "frete" and itens >= regra.get("minimo", 0))
                    frete = 0 if de_graca and escolhida == "economica" else tabela
                esperado = {"items_base_amount": itens, "subtotal": itens - desconto, "total": itens - desconto + (frete or 0),
                            **({"discount": desconto} if desconto else {}), **({"fulfillment": frete} if frete is not None else {})}
                if totais != esperado:
                    quebra("conta", sessao=s["id"], veio=totais, esperado=esperado)
                tudo = bool(corpo_r["line_items"]) and frete is not None and all(x["availability_status"] == "in_stock" for x in corpo_r["line_items"])
                if (corpo_r["status"] == "ready_for_payment") != tudo:
                    quebra("pronto", sessao=s["id"], status=corpo_r["status"])
                n["prontas"] += corpo_r["status"] == "ready_for_payment"

            saiu: dict[str, int] = {}
            for pedido in loja.pedidos():
                for linha in pedido["linhas"]:
                    saiu[linha["sku"]] = saiu.get(linha["sku"], 0) + linha["quantidade"]
            if any(q < 0 or q != inicial[sku] - saiu.get(sku, 0) for sku, q in loja.todo_o_estoque().items()):
                quebra("estoque", sessao=s["id"])
    return {"semente": semente, **n, "exemplos": exemplos}


if __name__ == "__main__":
    r = rodar()
    print(f"{r['sessoes']} sessões, {r['respostas']} respostas conferidas com o esquema oficial ({r['erros_bem_formados']} eram erros), "
          f"{r['pedidos']} pedidos, {r['repetidas']} repetições, {r['recusas_do_caixa']} recusas do caixa, {r['quebras']} quebras")
    for exemplo in r["exemplos"]:
        print("   ", json.dumps(exemplo, ensure_ascii=False)[:400])
