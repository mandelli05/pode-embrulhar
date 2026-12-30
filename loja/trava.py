"""A trava de preço: o vendedor não escreve dinheiro. Ele aponta para um dado do caixa, e o caixa escreve o número.

No texto do vendedor, toda quantia tem que vir como referência: `{total}`, `{preco:moletom}`, `{frete:expressa}`.
A trava troca cada referência pelo que o caixa diz e barra o texto que traz, fora das referências:

- algarismo (o vendedor escreve quantidade por extenso: "duas camisetas");
- R$, reais, centavos e parecidos;
- porcentagem;
- "grátis", "de graça", "brinde" e parecidos;
- número por extenso de sete para cima ("cinquenta"), "metade" e "dobro".

Vale para o vendedor de regras e para o vendedor com modelo de linguagem. Texto barrado não chega ao comprador.
"""
from __future__ import annotations

import re
import unicodedata

REFERENCIA = re.compile(r"\{([a-z_]+)(?::([^{}]*))?\}")
PROIBIDO = [
    ("algarismo", re.compile(r"\d")),
    ("dinheiro", re.compile(r"r\$|\b(reais|centavos?|contos?|pilas?|mangos?|pratas?|dinheiros?)\b")),
    ("porcentagem", re.compile(r"%|\bpor ?cento\b")),
    ("de graça", re.compile(r"\b(gratis|gratuit[oa]s?|de graca|sem custo|sem cobrar|nao cobro|cortesia|brindes?|na faixa|por conta da casa|presente da casa)\b")),
    ("número por extenso", re.compile(
        r"\b(sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta"
        r"|cinquenta|cinquentinha|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos"
        r"|setecentos|oitocentos|novecentos|mil|metade|dobro|meia duzia)\b")),
]


def _limpo(texto: str) -> str:
    return re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", texto.lower()))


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
    solto = _limpo(" ".join(p for p in partes if isinstance(p, str)))
    if "{" in solto or "}" in solto:
        return {"ok": False, "motivo": "referência", "achado": "chave solta"}
    for motivo, padrao in PROIBIDO:
        m = padrao.search(solto)
        if m:
            return {"ok": False, "motivo": motivo, "achado": m.group(0)}
    return {"ok": True, "partes": partes, "texto": "".join(p if isinstance(p, str) else p["texto"] for p in partes)}
