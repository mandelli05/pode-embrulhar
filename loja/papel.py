"""A conversa em texto puro, para o terminal e os testes: a fala do vendedor e o papel do caixa em linhas de cupom."""
from __future__ import annotations

from .caixa import reais


def _coluna(a: str, b: str, largura: int = 44) -> str:
    return a + " " + "." * max(2, largura - len(a) - len(b)) + " " + b


def papel_em_texto(p: dict) -> list[str]:
    """O papelzinho do caixa, em linhas de texto."""
    linhas: list[str] = []

    def conta(r: dict, entrega: dict | None) -> None:
        linhas.extend(_coluna(f"{x['quantidade']} x {x['nome']}", reais(x["total"])) for x in r["linhas"])
        if r["desconto"]:
            linhas.append(_coluna(f"cupom {r['cupom']['codigo']}", "-" + reais(r["desconto"])))
        if entrega:
            linhas.append(_coluna(entrega["nome"], reais(entrega["preco"]) if entrega["preco"] else "grátis"))
        linhas.append(_coluna("TOTAL" if entrega else "itens", reais(r["total"])))

    papel = p["papel"]
    if papel == "entrou":
        linhas.extend(_coluna(f"{x['quantidade']} x {x['nome']}", reais(x["total"])) for x in p["linhas"])
        linhas.append(_coluna("itens", reais(p["itens"])))
    elif papel == "saiu":
        linhas.extend([f"saiu: {p['nome']}", _coluna("itens", reais(p["itens"]))])
    elif papel in ("sacola", "resumo"):
        r = p["resumo"]
        conta(r, next((e for e in r["entregas"] if e["id"] == r["entrega"]), None))
    elif papel == "entregas":
        linhas.extend(_coluna(f"{e['nome']}, {e['dias']} dias úteis", reais(e["preco"]) if e["preco"] else "grátis") for e in p["entregas"])
    elif papel == "vitrine":
        linhas.extend(_coluna(x["nome"], reais(x["preco"])) for x in p["produtos"])
    elif papel == "pedido":
        conta(p["pedido"], p["pedido"]["entrega"])
        linhas.extend([f"pedido {p['pedido']['numero']}", p["pedido"]["pix"], "nada será cobrado"])
    elif papel == "pago":
        linhas.append(f"pedido {p['pedido']['numero']}: PAGO (de mentira)")
    return linhas


def em_texto(resposta: dict) -> list[str]:
    """A resposta inteira em linhas, do jeito que o comprador vê. Fala barrada pela trava não aparece."""
    linhas: list[str] = []
    for parte in resposta["partes"]:
        if parte["de"] == "caixa":
            linhas.extend("    | " + linha for linha in papel_em_texto(parte))
        else:
            linhas.append("Vendedor: " + parte["pronto"])
    return linhas
