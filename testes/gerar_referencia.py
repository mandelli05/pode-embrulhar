"""Grava testes/referencia.json: o que o Python responde. O teste em JavaScript tem que responder igual.

    python testes/gerar_referencia.py

Tem três partes: valores em reais, compras sorteadas (vários compradores disputando o mesmo estoque, com
operações certas e erradas) e frases para a trava de preço.
"""
from __future__ import annotations

import json
import random
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from loja.caixa import Compra, Loja, reais  # noqa: E402
from loja.trava import conferir  # noqa: E402

HOJES = ["2027-01-06", "2026-12-20", "2026-12-25", "2026-12-26"]
VALORES = [("preco", "camiseta"), ("preco", "moletom"), ("preco", "sapato"), ("itens", None), ("total", None), ("desconto", None), ("frete", None),
           ("frete", "economica"), ("frete", "expressa"), ("dias", None), ("dias", "expressa"), ("gratis", None), ("falta_gratis", None),
           ("cupom", None), ("cupom", "FRETE0"), ("cupom", "NADA"), ("cupom_minimo", None), ("cep", None), ("pedido", None), ("pix", None),
           ("maximo", None), ("estoque", "camiseta/verde/P"), ("estoque", "x/y/z"), ("linha", "camiseta/preto/M"), ("qtd", "bone/bege/U"), ("nada", None)]
FRASES = ["A camiseta básica sai por {preco:camiseta}.", "Fica {total}, com a entrega de {frete}, e chega em {dias}.", "Faço por R$ 49,90 pra você.",
          "leva por cinquenta", "o frete sai de graça", "tem 10% de desconto", "Vale {preco:sapato}.", "São duas camisetas.", "são 2 camisetas",
          "te dou dez por cento", "Cupom aceito: {cupom}.", "O total é {total", "ganha um BRINDE", "GRÁTIS!", "sem custo nenhum", "pela metade",
          "Mais alguma coisa?", "O caixa só deixa levar até {maximo} de cada item.", "{frete:economica} ou {frete:expressa}", "{desconto} de desconto",
          "falta {falta_gratis} para a entrega não ser cobrada", "pedido {pedido}", "Sete dias", "seis dias", "é R$ {total}", "chave } solta"]


def skus(cadastro: dict) -> list[str]:
    return [f"{p['id']}/{c}/{t}" for p in cadastro["produtos"] for c in p["cores"] for t in p["tamanhos"]]


def compras(cadastro: dict, cenarios: int = 60) -> list[dict]:
    rng = random.Random(21)
    todos = skus(cadastro)
    saida = []
    for _ in range(cenarios):
        loja = Loja(cadastro)
        hoje = rng.choice(HOJES)
        gente = [Compra(loja, hoje) for _ in range(rng.randint(1, 3))]
        passos = []
        chaves: list[str] = []
        # a maior parte dos compradores começa direito (item, CEP e entrega), para o sorteio chegar a fechar pedido
        comeco = [(i, op, args) for i, c in enumerate(gente) if rng.random() < 0.75
                  for op, args in (("por", [rng.choice(todos), 1]), ("cep", [rng.choice(["29010-000", "01310100", "90010-000"])]),
                                   ("entrega", [rng.choice(["economica", "expressa"])]))]
        for n in range(len(comeco) + rng.randint(4, 28)):
            i = rng.randrange(len(gente))
            c = gente[i]
            sorte = rng.random()
            sku = rng.choice(todos) if rng.random() < 0.9 else rng.choice(["camiseta/rosa/M", "sapato/preto/M", "camiseta", "", "camiseta/preto/XG"])
            if n < len(comeco):
                i, op, args = comeco[n]
                c = gente[i]
            elif sorte < 0.34:
                op, args = "por", [sku, rng.choice([1, 1, 1, 2, 3, 7, 0, -1])]
            elif sorte < 0.40:
                op, args = "mudar", [sku, rng.choice([0, 1, 2, 6, 7])]
            elif sorte < 0.46:
                op, args = "tirar", [rng.choice(list(c.sacola) or [sku])]
            elif sorte < 0.60:
                op, args = "cep", [rng.choice(["29010-000", "01310100", "90010-000", "69005-010", "2901", "abc", "", "29.010-000"])]
            elif sorte < 0.72:
                op, args = "entrega", [rng.choice(["economica", "expressa", "drone"])]
            elif sorte < 0.82:
                op, args = "cupom", [rng.choice(["PRIMEIRA10", "primeira10", "FRETE0", "NATAL25", "NADA", None, " frete0 "])]
            elif sorte < 0.94:
                selo = c.resumo()["selo"] if rng.random() < 0.85 else "00000000"
                chave = rng.choice(chaves) if chaves and rng.random() < 0.25 else f"chave-{len(chaves)}"
                chaves.append(chave)
                op, args = "fechar", [selo, chave, rng.choice(["", "Ana", "  Zé  da   Silva "])]
            elif sorte < 0.97:
                op, args = "pagar", [rng.choice([c.pedido or "PE-0001", "PE-9999"])]
            else:
                op, args = "desistir", [rng.choice([c.pedido or "PE-0001", "PE-9999"])]
            if op == "fechar":
                resultado = loja.fechar(c, *args)
            elif op in ("pagar", "desistir"):
                resultado = getattr(loja, op)(*args)
            else:
                resultado = getattr(c, op)(*args)
            passos.append({"compra": i, "op": op, "args": args, "resultado": resultado, "resumo": c.resumo(),
                           "valores": [c.valor(nome, de) for nome, de in VALORES]})
        saida.append({"hoje": hoje, "gente": len(gente), "passos": passos, "estoque": loja.todo_o_estoque(), "pedidos": loja.pedidos()})
    return saida


def frases(cadastro: dict) -> list:
    loja = Loja(cadastro)
    c = Compra(loja, HOJES[0])
    c.por("camiseta/preto/M")
    c.cep("29010000")
    c.entrega("economica")
    c.cupom("PRIMEIRA10")
    return [[t, conferir(t, c.valor)] for t in FRASES]


def gerar() -> dict:
    cadastro = json.loads((RAIZ / "dados" / "loja.json").read_text("utf-8"))
    return {"reais": [[n, reais(n)] for n in (0, 1, 5, 99, 100, 990, 6990, 12345, 99999, 100000, 123456789, -1, -1298, -100000)],
            "valores": [list(v) for v in VALORES], "compras": compras(cadastro), "trava": frases(cadastro)}


def em_texto(r: dict) -> str:
    return json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n"


if __name__ == "__main__":
    r = gerar()
    (RAIZ / "testes" / "referencia.json").write_text(em_texto(r), "utf-8")
    print(len(r["compras"]), "compras sorteadas,", sum(len(c["passos"]) for c in r["compras"]), "operações,",
          sum(len(c["pedidos"]) for c in r["compras"]), "pedidos,", len(r["trava"]), "frases na trava")
