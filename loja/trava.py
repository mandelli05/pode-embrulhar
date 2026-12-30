"""A trava de preço: o vendedor não escreve dinheiro nem número. Ele aponta para um dado do caixa, e o caixa escreve.

No texto do vendedor, toda quantia tem que vir como referência: `{total}`, `{preco:moletom}`, `{frete:expressa}`,
`{estoque:bone/bege/U}`. A trava troca cada referência pelo que o caixa diz e barra o texto que traz, fora das referências:

- algarismo, de qualquer escrita;
- R$, reais, centavos e parecidos;
- porcentagem;
- "grátis", "de graça", "brinde", "por minha conta" e parecidos;
- número por extenso. Só passam "um", "uma", "os dois", "as duas", "os três" e a conta de cores e tamanhos ("três tamanhos"),
  que não dizem quantia.

Vale para o vendedor de regras e para o vendedor com modelo de linguagem. Texto barrado não chega ao comprador.
É uma lista de palavras: pega o deslize, não pega quem quer driblar (um preço soletrado ou em outra língua passa).
O que segura a venda errada é o caixa: o total de um pedido nunca sai do texto do vendedor.
"""
from __future__ import annotations

import re
import unicodedata

A = re.ASCII
REFERENCIA = re.compile(r"\{([a-z_]+)(?::([^{}]*))?\}")
AMBOS = re.compile(r"\b(os|as|dos|das|nos|nas|aos|pelos|pelas) (dois|duas|tres)\b", A)      # "as duas", "os três": não é quantia
VARIEDADE = re.compile(r"\b(dois|duas|tres|quatro|cinco|seis) (cores|tamanhos|opcoes|entregas|modelos)\b", A)      # "três tamanhos", "duas cores": também não
PROIBIDO = [
    ("dinheiro", re.compile(r"[$€£¥]|\b(reais|um real|centavos?|um conto|contos|um pila|pilas|um mango|mangos|uma prata|pratas|dolar|dolares|euros?|brl|usd)\b", A)),
    ("porcentagem", re.compile(r"%|\b(por ?cento|percentual|percentuais|porcentagem|percentagem)\b", A)),
    ("de graça", re.compile(
        r"\b(gratis|gratuit[oa]s?|gratuitamente|de graca|sem custo|custo nenhum|sem cobrar|nao cobr[oa]\w*|cortesia|brindes?|bonus|na faixa"
        r"|por conta da (casa|loja)|por (minha|nossa) conta|presente da casa|(dou|ganha|leva|vai|sai) de presente|isent[oa]s?|isencao"
        r"|eu pago|a gente paga|a loja paga|pag(o|amos|arei|aremos) (o|a|os|as|seu|sua|teu|tua|esse|essa|pelo|pela|todo|toda)|nao (precisa |vai |tem que )?pagar?|nao paga|sem pagar|sem taxa|sem frete|free)\b", A)),
    ("número por extenso", re.compile(
        r"\b(zero|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete"
        r"|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s"
        r"|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil|milhao|milhoes|bilhao|bilhoes|duzias?|metade|dobro|triplo"
        r"|vintao|trintao|cinquentao|cinquentinha|cenzinho|duzentao)\b", A)),
]


def _limpo(texto: str) -> str:
    """Minúsculas, sem acento, e tudo que não é letra, número, $ ou % vira um espaço só."""
    s = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", texto.lower()))
    return " ".join("".join(c if c in "$€£¥%" or unicodedata.category(c)[0] in "LN" else " " for c in s).split())


def conferir(texto: str, valor) -> dict:
    """Confere um texto do vendedor. `valor(nome, de)` é o caixa: devolve o dado ou None.

    {"ok": True, "partes": [...], "texto": "..."} com as referências trocadas, ou {"ok": False, "motivo": ..., "achado": ...}.
    Cada parte é um texto ou {"ref": "total", "texto": "R$ 84,80", "centavos": 8480}.
    """
    partes: list = []
    fim = 0
    for m in REFERENCIA.finditer(texto):
        dado = valor(m.group(1), m.group(2) or None)
        if dado is None:
            return {"ok": False, "motivo": "referência", "achado": m.group(0)}
        if m.start() > fim:
            partes.append(texto[fim:m.start()])
        partes.append({"ref": m.group(0)[1:-1], **dado})
        fim = m.end()
    if fim < len(texto):
        partes.append(texto[fim:])
    fora = " ".join(p for p in partes if isinstance(p, str))
    if "{" in fora or "}" in fora:
        return {"ok": False, "motivo": "referência", "achado": "chave solta"}
    algarismo = next((c for c in fora if unicodedata.category(c)[0] == "N"), None)       # qualquer algarismo, de qualquer escrita: 5, ５, ½, Ⅳ
    if algarismo:
        return {"ok": False, "motivo": "algarismo", "achado": algarismo}
    solto = VARIEDADE.sub(r"\2", AMBOS.sub(r"\1", _limpo(fora)))
    for motivo, padrao in PROIBIDO:
        m = padrao.search(solto)
        if m:
            return {"ok": False, "motivo": motivo, "achado": m.group(0)}
    return {"ok": True, "partes": partes, "texto": "".join(p if isinstance(p, str) else p["texto"] for p in partes)}
