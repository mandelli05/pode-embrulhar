"""O ouvido: lê o que o comprador escreveu e preenche uma ficha. São regras, sem modelo nenhum.

A ficha diz o que a pessoa quer (intenção) e os dados que ela deu: itens (produto, cor, tamanho, quantidade), CEP,
entrega, cupom, sim ou não. O ouvido não sabe preço e não mexe na sacola.

No servidor, ele decide uma coisa só: se a resposta ao resumo do caixa foi um sim limpo. É a mesma lógica de
js/ouvido.js, com as mesmas regras de dados/lingua.json, e um teste confere que os dois preenchem a mesma ficha.
"""
from __future__ import annotations

import json
import re
import unicodedata

from .caixa import achar_dados

A = re.ASCII        # \b, \w e \d valem só para o ASCII, como no JavaScript


def carregar_lingua() -> dict:
    return json.loads((achar_dados() / "lingua.json").read_text("utf-8"))


def sem_acento(texto: str) -> str:
    return re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", texto))


def ficha_vazia() -> dict:
    """troca: "na verdade", "prefiro": a pessoa mudou de ideia. mais: "mais uma", "outra". todos: "as duas no M"."""
    return {"intencao": None, "sim": None, "sobra": [], "duvida": False, "itens": [], "todos": False, "mais": False, "troca": False,
            "quer_fechar": False, "cep": None, "cupom": None, "entrega": None, "saudou": False}


def tem_dado(f: dict) -> bool:
    return bool(f["itens"]) or f["cep"] is not None or f["cupom"] is not None or f["entrega"] is not None


def entendeu(f: dict) -> bool:
    return f["intencao"] is not None or f["sim"] is not None or tem_dado(f) or f["saudou"] or f["duvida"]


def sim_limpo(f: dict) -> bool:
    """Um sim e mais nada: sem palavra que o ouvido não entendeu e sem dado novo junto. Só este sim fecha uma compra."""
    return f["sim"] is True and not f["sobra"] and not tem_dado(f)


class Ouvido:
    def __init__(self, lingua: dict | None = None, cadastro: dict | None = None):
        from .caixa import carregar_cadastro
        lingua, cadastro = lingua or carregar_lingua(), cadastro or carregar_cadastro()
        re_ = lambda p: re.compile(p, A)                                                         # noqa: E731
        self.saudacao, self.cep, self.cupom, self.cupom_solto = (re_(lingua[x]) for x in ("saudacao", "cep", "cupom", "cupom_solto"))
        self.juntas, self.todos, self.troca = re_(lingua["juntas"]), re_(lingua["todos"]), re_(lingua["troca"])
        self.mais = re_(r"\b(mais (" + "|".join(lingua["numeros"]) + r"|\d+)|outr[oa] (igual|dess[ea]s?|del[ea]s?|dest[ea]s?))\b")     # "mais uma", "outra igual"
        self.codigos = [c.lower() for c in cadastro["cupons"]]
        self.intencoes = [(nome, re_(p)) for nome, p in lingua["intencoes"]]
        self.fechar = next(p for nome, p in self.intencoes if nome == "fechar")
        self.sim_frases, self.sim, self.nao, self.duvida = (re_(lingua[x]) for x in ("sim_frases", "sim", "nao", "duvida"))
        self.nao_no_fim, self.enche, self.acabei = re_("(?:" + lingua["nao"] + ")$"), lingua["sim_enchimento"], re_(lingua["acabei"])
        self.tamanhos = [(t, re_(p)) for t, p in lingua["tamanhos"]]
        self.entregas = [(e, re_(p)) for e, p in lingua["entregas"]]
        self.numeros = lingua["numeros"]

        def mais_comprido_primeiro(lista):          # "camiseta listrada" antes de "camiseta", "azul marinho" antes de "azul"
            return [(re_(r"\b" + re.escape(palavra) + r"\b"), valor) for palavra, valor in sorted(lista, key=lambda x: -len(x[0]))]

        self.produtos = mais_comprido_primeiro(
            [(s, {"produto": p["id"]}) for p in cadastro["produtos"] for s in p["sinonimos"]]
            + [(palavra, {"opcoes": opcoes}) for palavra, opcoes in lingua["ambiguos"].items()])
        self.cores = mais_comprido_primeiro(
            [(s, {"cor": cor}) for cor, d in cadastro["cores"].items() for s in d["sinonimos"]]
            + [(s, {"cor_que_nao_tem": s}) for s in lingua["cores_que_nao_tem"]])

    @staticmethod
    def _limpar(texto: str) -> str:
        """Minúsculas, sem acento, sem pontuação. A vírgula fica, separada, porque separa um item do outro."""
        s = re.sub(r"[,;]+", " , ", sem_acento(texto.lower()))
        return re.sub(r" +", " ", re.sub(r"[^a-z0-9, ]+", " ", s)).strip()

    def _sim_ou_nao(self, s: str) -> bool | None:
        """Vale a primeira palavra de sim ou de não. Um não depois do sim desfaz o sim: no fim da fala ele nega, no meio fica a dúvida.

        "só isso" e "mais nada" dizem que a pessoa acabou de escolher: não são sim nem não.
        """
        polar = " ".join(self.acabei.sub(" ", self.sim_frases.sub("sim", s)).split())
        m_sim, m_nao = self.sim.search(polar), self.nao.search(polar)
        if m_nao and (not m_sim or m_nao.start() < m_sim.start()):
            return False
        if not m_sim or self.duvida.search(polar):
            return None
        if m_nao:
            return False if self.nao_no_fim.search(polar) else None
        return True if polar[:m_sim.start()].count(" ") <= 2 or polar.count(" ") + 1 <= 5 else None

    def _sobra(self, s: str, intencao: str | None) -> list[str]:
        """Junto de um sim, as palavras que o ouvido não entendeu. Com sobra, o vendedor não fecha a compra."""
        conhecidas = set(self.enche)
        for padrao in (self.sim_frases, self.sim, self.acabei):
            for m in padrao.finditer(s):
                conhecidas.update(m.group(0).split())
        if intencao == "fechar":
            conhecidas.update(self.fechar.search(s).group(0).split())
        return [p for p in s.split(" ") if p != "," and p not in conhecidas]

    def _item(self, pedaco: str) -> dict:
        """Um pedaço da fala vira um item: produto, cor, tamanho e quantidade, o que tiver."""
        item = {"produto": None, "opcoes": None, "cor": None, "cor_que_nao_tem": None, "tamanho": None, "quantidade": None}
        resto = " " + pedaco + " "

        def tirar(padrao):
            nonlocal resto
            m = padrao.search(resto)
            if m:
                resto = resto[:m.start()] + " " + resto[m.end():]
            return m

        for lista in (self.produtos, self.cores):
            for padrao, valor in lista:
                if tirar(padrao):
                    item.update(valor)
                    break
        for tamanho, padrao in self.tamanhos:
            if tirar(padrao):
                item["tamanho"] = tamanho
                break
        for palavra in resto.split(" "):
            n = self.numeros.get(palavra) or (int(palavra) if re.fullmatch(r"\d{1,2}", palavra, A) else None)
            if n:
                item["quantidade"] = n
                break
        return item

    def ouvir(self, texto: str, esperando: str | None = None) -> dict:
        """Preenche a ficha de uma fala. `esperando` é a pergunta que estava no ar."""
        f = ficha_vazia()
        bruto = sem_acento(str(texto).lower())
        cep = self.cep.search(bruto)
        if cep:
            f["cep"] = (cep.group(1) or cep.group(3)) + (cep.group(2) or cep.group(4) + cep.group(5))
            bruto = bruto[:cep.start()] + " " + bruto[cep.end():]
        s = self._limpar(bruto)
        sem_oi = self.saudacao.sub("", s, count=1).strip()
        if sem_oi != s:
            f["saudou"], s = True, sem_oi
        if not s:
            return f

        # o código vem depois da palavra cupom, ou sozinho na fala, ou é um dos cupons que a loja conhece
        achado = self.cupom.search(s) or self.cupom_solto.search(s)
        if achado:
            codigo, inicio, fim = achado.group(1), achado.start(), achado.end()
        else:
            codigo = next((p for p in s.split(" ") if p in self.codigos), None)
            inicio = (" " + s + " ").find(" " + codigo + " ") if codigo else -1
            fim = inicio + len(codigo) if codigo else -1
        if codigo:
            f["cupom"] = codigo.upper()
            s = re.sub(r" +", " ", s[:inicio] + " cupom " + s[fim:]).strip()

        f["intencao"] = next((nome for nome, padrao in self.intencoes if padrao.search(s)), None)
        f["quer_fechar"] = bool(self.fechar.search(s))          # "..., pode fechar" no fim de uma fala que pede outra coisa
        f["sim"] = self._sim_ou_nao(s)
        f["duvida"] = bool(self.duvida.search(s))                # "não sei" e "ainda não" são um não e uma dúvida ao mesmo tempo
        if f["sim"] is True:                                     # sim com pergunta junto não é sim limpo
            f["sobra"] = self._sobra(s, f["intencao"]) + (["?"] if "?" in str(texto) else [])

        f["entrega"] = next((e for e, padrao in self.entregas if padrao.search(s)), None)
        # "a primeira" e "a segunda" só são entrega quando a pergunta era a entrega
        if f["entrega"] and esperando != "entrega" and not re.search(r"\b(economic[ao]|express[ao])\b", s) and f["intencao"] != "frete":
            f["entrega"] = None
        # "quanto é a expressa?" pergunta o preço: não escolhe a entrega
        if f["entrega"] and re.search(r"\b(quanto|qual|quais|que)\b", s) and esperando != "entrega":
            f["entrega"] = None
        # "qual chega antes?" também é pergunta: com interrogação, ou começando por qual ou quanto, só escolhe se disser o nome da entrega
        if f["entrega"] and ("?" in str(texto) or re.match(r"(qual|quais|quanto)\b", s)) and not re.search(r"\b(economic[ao]|express[ao])\b", s):
            f["entrega"] = None

        f["mais"], f["troca"] = bool(self.mais.search(s)), bool(self.troca.search(s))
        e_todos = self.todos.search(s)
        if e_todos:
            f["todos"], s = True, s[:e_todos.start()] + " " + s[e_todos.end():]
        anterior = None
        for pedaco in self.juntas.split(s):
            item = self._item(pedaco)
            if not any(item.values()):
                continue
            com_cor = bool(item["cor"] or item["cor_que_nao_tem"])
            if not item["produto"] and not item["opcoes"] and anterior and (com_cor or item["tamanho"]):
                # "jaqueta amarela, G" e "..., as duas no M": o pedaço sem produto e sem quantidade traz o que faltava ao pedaço de antes
                alvos = [x for x in f["itens"] if x["produto"] or x["opcoes"]] if f["todos"] else [anterior]
                if not item["quantidade"] and all((not com_cor or not (x["cor"] or x["cor_que_nao_tem"])) and (not item["tamanho"] or not x["tamanho"]) for x in alvos):
                    for x in alvos:
                        if com_cor:
                            x["cor"], x["cor_que_nao_tem"] = item["cor"], item["cor_que_nao_tem"]
                        if item["tamanho"]:
                            x["tamanho"] = item["tamanho"]
                    continue
                # "camiseta preta e branca", "preta M e G", "uma preta e uma branca": é outro item, do mesmo produto do pedaço de antes
                item["produto"], item["opcoes"] = anterior["produto"], anterior["opcoes"]
                if not com_cor:
                    item["cor"], item["cor_que_nao_tem"] = anterior["cor"], anterior["cor_que_nao_tem"]
                # "dois moletons, um cinza P e um preto P": o pedaço de antes só dizia o produto e a conta. Era o título da lista, não um item
                if (anterior["quantidade"] or 0) >= 2 and not (anterior["cor"] or anterior["cor_que_nao_tem"] or anterior["tamanho"]) and f["intencao"] != "tirar":
                    f["itens"] = [x for x in f["itens"] if x is not anterior]
            f["itens"].append(item)
            if item["produto"] or item["opcoes"]:
                anterior = item
        # um número solto só é quantidade se vier com produto, cor ou tamanho, com "mais", ou sozinho na fala ("quero duas")
        solto = bool(re.fullmatch(r"(quero |sao |so |apenas |na verdade |vou querer )*\w+( dess[ea]s?| del[ea]s?| dest[ea]s?| iguais| unidades?| pecas?)?", s, A)) \
            and not re.search(r"outr[oa]s?$", s)
        f["itens"] = [i for i in f["itens"] if i["produto"] or i["opcoes"] or i["cor"] or i["cor_que_nao_tem"] or i["tamanho"] or f["mais"] or solto]
        return f
