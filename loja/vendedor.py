"""O vendedor com modelo de linguagem: o Claude conversa e usa as ferramentas do caixa.

O que o modelo pode fazer: pôr e tirar da sacola, anotar CEP, entrega e cupom, e pedir para o caixa mostrar um papel.

O que ele não pode:

- saber preço: nenhum valor entra no que ele lê. As respostas das ferramentas trazem o nome do dado (`{total}`), não o número;
- escrever valor: a fala dele passa pela trava de preço. Fala barrada não chega ao comprador: o modelo recebe o motivo e reescreve;
- fechar a compra: não existe ferramenta para isso. Quem fecha é o caixa, quando o comprador responde ao resumo com um sim
  limpo, conferido por regra antes de o modelo ler a fala. A pergunta "posso embrulhar?" também não é dele: sai daqui.

Sem ANTHROPIC_API_KEY, nada disso roda. O que o comprador escreve vai para a API da Anthropic. Preço, quantidade em estoque,
total e pedido não vão.
"""
from __future__ import annotations

import json
import os
import urllib.request

from .caixa import Compra, Loja
from .ouvido import Ouvido, sim_limpo
from .trava import conferir

ENDERECO = "https://api.anthropic.com/v1/messages"
MODELO = "claude-haiku-5-5"
VOLTAS = 8          # chamadas ao modelo por fala do comprador, contando as ferramentas e as correções
CORRECOES = 2       # vezes que o modelo pode reescrever uma fala barrada pela trava

ABERTURA = "Oi! Aqui a compra inteira acontece na conversa. O que você quer levar?"
CONVITE = "Esse é o resumo do caixa. Posso embrulhar?"
CONVITE_DE_NOVO = "O total do resumo é {total}. Posso embrulhar assim?"
SEM_RESPOSTA = "Fiquei sem resposta agora. A sacola continua aqui: pode mandar de novo."
SEM_JEITO = "Não consegui responder do jeito certo. Pode repetir de outro jeito?"


def ferramentas(cadastro: dict) -> list[dict]:
    produtos, cores = [p["id"] for p in cadastro["produtos"]], list(cadastro["cores"])
    maximo = cadastro["maximo_por_item"]

    def ferramenta(nome, descricao, campos, obrigatorios):
        return {"name": nome, "description": descricao,
                "input_schema": {"type": "object", "additionalProperties": False, "properties": campos, "required": obrigatorios}}

    return [
        ferramenta("por_na_sacola", "Põe um item na sacola. Use só com produto, cor e tamanho que o comprador escolheu. "
                   "Produto de tamanho único usa o tamanho U. O caixa mostra ao comprador o que entrou.",
                   {"produto": {"type": "string", "enum": produtos}, "cor": {"type": "string", "enum": cores},
                    "tamanho": {"type": "string", "enum": list(cadastro["tamanhos"])},
                    "quantidade": {"type": "integer", "minimum": 1, "maximum": maximo}}, ["produto", "cor", "tamanho"]),
        ferramenta("mudar_quantidade", "Muda a quantidade de uma linha que já está na sacola. Zero tira a linha.",
                   {"linha": {"type": "string", "description": "produto/cor/tamanho, como camiseta/preto/M"},
                    "quantidade": {"type": "integer", "minimum": 0, "maximum": maximo}}, ["linha", "quantidade"]),
        ferramenta("anotar_cep", "Anota o CEP da entrega. O caixa mostra ao comprador as entregas e o valor de cada uma.",
                   {"cep": {"type": "string"}}, ["cep"]),
        ferramenta("escolher_entrega", "Anota a entrega que o comprador escolheu. Precisa do CEP antes.",
                   {"entrega": {"type": "string", "enum": list(cadastro["frete"]["opcoes"])}}, ["entrega"]),
        ferramenta("usar_cupom", "Passa para o caixa o código de cupom que o comprador disse. O caixa aceita um cupom por compra.",
                   {"codigo": {"type": "string"}}, ["codigo"]),
        ferramenta("consultar", "Diz as cores e os tamanhos de um produto e o que está sem estoque agora.",
                   {"produto": {"type": "string", "enum": produtos}}, ["produto"]),
        ferramenta("mostrar", "Pede para o caixa mostrar um papel ao comprador: vitrine (os produtos e os preços), sacola, entregas ou resumo. "
                   "É por esses papéis que o comprador vê os valores. O resumo é o papel de fechar: mostre quando ele terminar de escolher.",
                   {"papel": {"type": "string", "enum": ["vitrine", "sacola", "entregas", "resumo"]}}, ["papel"]),
    ]


def instrucoes(cadastro: dict) -> str:
    """O que o modelo sabe da loja. De propósito, nenhum preço entra aqui."""
    catalogo = "\n".join(
        f"- {p['id']}: {p['nome']}. Cores: {', '.join(p['cores'])}. Tamanhos: {', '.join(p['tamanhos'])}." for p in cadastro["produtos"])
    return (
        f"Você é o vendedor da {cadastro['nome']}, uma loja de exemplo em que a compra inteira acontece nesta conversa. "
        "Fale em português do Brasil, curto e direto, com uma pergunta por vez.\n\n"
        "Como a loja funciona\n"
        "- Você conversa e usa as ferramentas. Preço, frete, cupom, estoque e total são do caixa, que é outro programa.\n"
        "- Você não sabe nenhum valor, e não precisa: quando uma ferramenta dá certo, o caixa mostra ao comprador um papel com os números.\n"
        "- Para citar um dado na sua fala, escreva a referência entre chaves, e o caixa troca pelo valor: {preco:camiseta}, {total}, "
        "{frete:expressa}, {dias:expressa}, {estoque:camiseta/preto/M}, {cupom}, {cep}, {maximo}. "
        "As respostas das ferramentas dizem quais referências você pode usar.\n"
        "- Nunca escreva algarismo, preço, porcentagem, prazo ou quantidade por extenso (só passam \"um\" e \"uma\"), nem \"grátis\", "
        "\"de graça\", \"brinde\" e parecidos. Nunca prometa desconto, condição ou prazo: isso é do caixa. "
        "Fala com valor é barrada antes de chegar ao comprador, e você vai ter que reescrever.\n\n"
        "A sacola\n"
        "- Só ponha na sacola o que o comprador pediu. Se faltar a cor ou o tamanho, pergunte antes. Não escolha por ele.\n"
        "- Uma linha da sacola se chama produto/cor/tamanho, como camiseta/preto/M. Produto de tamanho único usa U.\n\n"
        "Fechar\n"
        "- Você não fecha a compra, e não existe ferramenta para isso. Quando o comprador disser que terminou de escolher, garanta o CEP "
        "e a entrega e chame mostrar com o papel resumo. Depois do resumo, é o caixa que pergunta se pode embrulhar, e é ele que fecha "
        "quando o comprador responde sim. Não faça essa pergunta você.\n"
        "- Nunca diga que a compra foi fechada, paga ou confirmada.\n\n"
        f"O catálogo, sem os preços\n{catalogo}\n"
        f"Entregas: {', '.join(cadastro['frete']['opcoes'])}. O valor depende do CEP, e quem calcula é o caixa."
    )


def pedir_a_api(chave: str, modelo: str = MODELO, endereco: str = ENDERECO, limite: float = 30.0):
    """A função que manda um pedido para a API de mensagens e devolve a resposta, ou None se não deu."""
    def pedir(corpo: dict) -> dict | None:
        pedido = urllib.request.Request(endereco, data=json.dumps({"model": modelo, **corpo}).encode("utf-8"), method="POST", headers={
            "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(pedido, timeout=limite) as resposta:
                return json.loads(resposta.read().decode("utf-8"))
        except Exception:                      # sem rede, sem crédito, resposta torta: a conversa segue, e a sacola continua lá
            return None
    return pedir


def pedir_do_ambiente():
    """O jeito de falar com a API, se houver ANTHROPIC_API_KEY. Senão, None."""
    chave = os.environ.get("ANTHROPIC_API_KEY")
    if not chave:
        return None
    endereco = os.environ.get("ANTHROPIC_BASE_URL", "https://api.anthropic.com").rstrip("/") + "/v1/messages"
    return pedir_a_api(chave, os.environ.get("LOJA_MODELO", MODELO), endereco)


class VendedorClaude:
    """Uma conversa de compra. `pedir(corpo)` fala com o modelo: recebe o corpo do pedido e devolve a resposta, ou None."""

    def __init__(self, loja: Loja, compra: Compra, pedir, ouvido: Ouvido | None = None):
        self.loja, self.compra, self.pedir, self.cadastro = loja, compra, pedir, loja.cadastro
        self.ouvido = ouvido or Ouvido(cadastro=loja.cadastro)
        self.sistema, self.ferramentas = instrucoes(self.cadastro), ferramentas(self.cadastro)
        self.mensagens: list[dict] = []          # a conversa, do jeito que vai para a API
        self.esperando: str | None = None        # "fechar" ou "pagar"
        self.selo_visto: str | None = None       # o selo do último resumo que o caixa mostrou
        self.confirmacoes = 0
        self.chamadas = 0                        # quantas vezes falou com o modelo
        self.fim = False

    # ------------------------------------------------------------------ entradas

    def abrir(self) -> dict:
        r = self._resposta()
        self._diz(r, ABERTURA)
        return r

    def receber(self, texto: str) -> dict:
        """Uma fala do comprador."""
        r = self._resposta()
        if self.fim:
            self._diz(r, "Essa compra já terminou. Para comprar de novo, comece outra conversa.")
            return r
        f = self.ouvido.ouvir(texto, self.esperando)
        if self.esperando == "pagar":
            return self._no_pagamento(f, r)
        if self.esperando == "fechar":
            if sim_limpo(f):                     # o único caminho que fecha uma compra, e o modelo não passa por ele
                self._anotar(texto)
                return self._fechar(r)
            if f["sim"] is False:
                self.esperando = self.selo_visto = None      # disse que não, ou que ainda não: a compra deixa de esperar o sim
        return self._turno(texto, r)

    def pagou(self) -> dict:
        """O botão "Paguei". O pagamento é de mentira."""
        r = self._resposta()
        if self.esperando != "pagar":
            self._diz(r, "Não tem pedido esperando pagamento.")
            return r
        feito = self.loja.pagar(self.compra.pedido)
        r["partes"].append({"de": "caixa", "papel": "pago", "pedido": feito["pedido"]})
        r["eventos"].append({"tipo": "pagou", "pedido": feito["pedido"]})
        self._diz(r, "Pagamento de mentira recebido. O pedido {pedido} chega em até {dias}. Obrigado pela compra!")
        self.esperando, self.fim, r["fim"] = None, True, True
        return r

    # ------------------------------------------------------------------ o que não passa pelo modelo

    @staticmethod
    def _resposta() -> dict:
        return {"partes": [], "eventos": [], "barradas": [], "fim": False}

    def _diz(self, r: dict, texto: str) -> bool:
        """Uma fala do vendedor só entra na resposta depois de passar pela trava."""
        conferido = conferir(texto, self.compra.valor)
        if conferido["ok"]:
            r["partes"].append({"de": "vendedor", "texto": texto, "pronto": conferido["texto"]})
        else:
            r["barradas"].append({"texto": texto, "motivo": conferido["motivo"], "achado": conferido["achado"]})
        return conferido["ok"]

    def _anotar(self, texto: str, papel: str = "user") -> None:
        """Guarda uma fala na conversa que vai para a API. Duas falas seguidas do mesmo lado viram uma só."""
        if self.mensagens and self.mensagens[-1]["role"] == papel:
            ultimo = self.mensagens[-1]
            if isinstance(ultimo["content"], str):
                ultimo["content"] = [{"type": "text", "text": ultimo["content"]}]
            ultimo["content"].append({"type": "text", "text": texto})
        else:
            self.mensagens.append({"role": papel, "content": texto})

    def _mostrar_resumo(self, r: dict) -> bool:
        """O caixa mostra o resumo, se não falta nada. É o selo deste papel que o sim vai fechar."""
        resumo = self.compra.resumo()
        if resumo["falta"]:
            return False
        r["partes"].append({"de": "caixa", "papel": "resumo", "resumo": resumo})
        self.selo_visto = resumo["selo"]
        return True

    def _convidar(self, r: dict, texto: str) -> None:
        """A pergunta de embrulhar sai daqui, nunca do modelo, e é sempre a última coisa da resposta."""
        self._diz(r, texto)
        self._anotar(texto, "assistant")
        self.esperando = "fechar"

    def _fechar(self, r: dict) -> dict:
        """O comprador respondeu ao resumo com um sim limpo. O caixa confere o selo e fecha, ou diz por que não."""
        self.confirmacoes += 1
        feito = self.loja.fechar(self.compra, self.selo_visto, f"{self.compra.id}-sim-{self.confirmacoes}")
        if feito["ok"]:
            r["partes"].append({"de": "caixa", "papel": "pedido", "pedido": feito["pedido"]})
            r["eventos"].append({"tipo": "fechou", "pedido": feito["pedido"]})
            self._diz(r, "Embrulhado! O pedido {pedido} está anotado. Falta o pagamento, que aqui é de mentira: diga que pagou.")
            self.esperando = "pagar"
            return r
        # não fechou. Se alguém levou antes, o caixa ajusta a sacola e diz o que mudou; senão, a sacola mudou depois do resumo
        esgotou = self.compra.resumo()["esgotou"] or ([feito["sku"]] if feito["motivo"] == "sem_estoque" else [])
        ditos = []
        for sku in esgotou:
            tem, nome = self.loja.estoque(sku), self.loja.variacao(sku)["nome"]
            if tem > 0:
                self.compra.mudar(sku, tem)
                ditos.append(f"Enquanto a gente conversava, o estoque mudou. {nome[0].upper() + nome[1:]}: agora só tem {{estoque:{sku}}}, e eu ajustei a sacola.")
            else:
                self.compra.tirar(sku)
                ditos.append(f"Enquanto a gente conversava, {nome} acabou. Tirei da sacola.")
        for dito in ditos or ["A sacola mudou depois do resumo. Confere de novo."]:
            self._diz(r, dito)
            self._anotar(dito, "assistant")
        if self._mostrar_resumo(r):
            self._convidar(r, CONVITE)
        else:
            self.esperando = self.selo_visto = None
            dito = "A sacola ficou vazia. O que você quer levar?"
            self._diz(r, dito)
            self._anotar(dito, "assistant")
        return r

    def _no_pagamento(self, f: dict, r: dict) -> dict:
        if f["intencao"] == "pagar":
            return self.pagou()
        if f["intencao"] in ("desistir", "esvaziar"):
            desfeito = self.loja.desistir(self.compra.pedido)
            r["eventos"].append({"tipo": "desfez", "pedido": desfeito["pedido"]})
            self._diz(r, "Desfiz o pedido {pedido}, e o estoque voltou para a loja. Nada foi cobrado.")
            self.esperando, self.fim, r["fim"] = None, True, True
            return r
        self._diz(r, "O pedido {pedido} está esperando o pagamento de mentira. Diga que pagou, ou que desistiu.")
        return r

    # ------------------------------------------------------------------ a vez do modelo

    def _turno(self, texto: str, r: dict) -> dict:
        esperava, selo_antes = self.esperando == "fechar", self.compra.resumo()["selo"]
        self._anotar(texto)
        mostrou = None                           # o selo do resumo, se ele foi o último papel e nada mudou depois
        correcoes = 0
        for _ in range(VOLTAS):
            self.chamadas += 1
            resposta = self.pedir({"max_tokens": 700, "system": self.sistema, "tools": self.ferramentas, "messages": self.mensagens})
            blocos = resposta.get("content") if isinstance(resposta, dict) else None
            if not isinstance(blocos, list) or not all(isinstance(b, dict) for b in blocos):
                self._diz(r, SEM_RESPOSTA)
                break
            if blocos:
                self.mensagens.append({"role": "assistant", "content": blocos})
            usos = [b for b in blocos if b.get("type") == "tool_use"]
            if usos:                             # o modelo pediu ferramentas: o caixa faz, e a resposta volta para ele
                resultados = []
                for uso in usos:
                    try:
                        resultado, mudou = self._ferramenta(uso.get("name"), uso.get("input"), r)
                    except Exception:            # pedido torto do modelo não derruba a conversa: ele só fica sabendo que não deu
                        resultado, mudou = {"ok": False, "motivo": "pedido_invalido"}, False
                    if mudou:
                        mostrou = None
                    if resultado.get("mostrou") == "resumo":
                        mostrou = self.selo_visto
                    resultados.append({"type": "tool_result", "tool_use_id": uso.get("id"), "content": json.dumps(resultado, ensure_ascii=False),
                                       **({} if resultado.get("ok") else {"is_error": True})})
                self.mensagens.append({"role": "user", "content": resultados})
                continue
            dito = " ".join(b.get("text", "") for b in blocos if b.get("type") == "text").strip()
            if not dito:
                if not r["partes"]:
                    self._diz(r, SEM_JEITO)
                break
            if self._diz(r, dito):
                break
            barrada = r["barradas"][-1]          # o comprador não viu. O modelo fica sabendo e reescreve
            if correcoes == CORRECOES:
                self._anotar("[trava do caixa] Essa fala também foi barrada. O comprador não viu nenhuma delas e recebeu um pedido para repetir.")
                self._diz(r, SEM_JEITO)
                break
            correcoes += 1
            self._anotar(f"[trava do caixa] Sua última fala não foi mostrada ao comprador: tinha {barrada['motivo']} (\"{barrada['achado']}\"). "
                         "Reescreva a mesma resposta sem número e sem valor. Para citar um dado, use uma referência entre chaves.")
        else:
            self._diz(r, SEM_JEITO)

        # a compra espera o sim só se o último papel foi o resumo e nada mudou depois dele
        resumo = self.compra.resumo()
        if mostrou == resumo["selo"]:
            self._convidar(r, CONVITE)
        elif esperava and self.esperando == "fechar" and resumo["selo"] == selo_antes == self.selo_visto:
            self._convidar(r, CONVITE_DE_NOVO)   # nada mudou: a pergunta continua valendo, e é a última coisa dita
        elif esperava and self.esperando == "fechar" and self._mostrar_resumo(r):
            self._convidar(r, CONVITE)           # a sacola mudou enquanto esperava o sim: resumo novo, sim novo
        else:
            self.esperando = self.selo_visto = None
        return r

    def _ferramenta(self, nome, dados, r: dict) -> tuple[dict, bool]:
        """Faz o que o modelo pediu e devolve (o que ele fica sabendo, se a compra mudou). Nenhum valor vai na resposta."""
        compra, loja = self.compra, self.loja
        if not isinstance(dados, dict):
            return {"ok": False, "motivo": "pedido_sem_campos"}, False
        if nome == "por_na_sacola":
            produto, cor, tamanho = dados.get("produto"), dados.get("cor"), dados.get("tamanho")
            quantidade = dados.get("quantidade", 1)
            p = loja.produtos.get(produto) if isinstance(produto, str) else None
            if not p:
                return {"ok": False, "motivo": "produto_nao_existe", "produtos": list(loja.produtos)}, False
            sku = f"{produto}/{cor}/{tamanho}"
            if not loja.variacao(sku):
                return {"ok": False, "motivo": "cor_ou_tamanho_nao_existe", "cores": p["cores"], "tamanhos": p["tamanhos"]}, False
            feito = compra.por(sku, quantidade)
            if feito["ok"]:
                self._entrou(sku, r)
                r["eventos"].append({"tipo": "entrou", "sku": sku, "quantidade": quantidade})
                return {"ok": True, "linha": sku, "papel": "o caixa mostrou ao comprador o que entrou", "pode_citar": [f"{{linha:{sku}}}", "{itens}"]}, True
            return self._nao_coube(feito, sku, p), False
        if nome == "mudar_quantidade":
            sku, quantidade = dados.get("linha"), dados.get("quantidade")
            if not isinstance(sku, str) or sku not in compra.sacola:
                return {"ok": False, "motivo": "linha_nao_esta_na_sacola", "linhas": list(compra.sacola)}, False
            feito = compra.mudar(sku, quantidade)
            if not feito["ok"]:
                return self._nao_coube(feito, sku, loja.produtos[sku.split("/")[0]]), False
            if quantidade == 0:
                r["partes"].append({"de": "caixa", "papel": "saiu", "nome": loja.variacao(sku)["nome"], "itens": compra.resumo()["itens"]})
                r["eventos"].append({"tipo": "saiu", "sku": sku})
            else:
                self._entrou(sku, r)
            return {"ok": True, "papel": "o caixa mostrou ao comprador como ficou", "pode_citar": ["{itens}"]}, True
        if nome == "anotar_cep":
            if not compra.cep(str(dados.get("cep", "")))["ok"]:
                return {"ok": False, "motivo": "cep_invalido"}, False
            self._entregas(r)
            return {"ok": True, "papel": "o caixa mostrou as entregas ao comprador",
                    "pode_citar": ["{cep}", "{frete:economica}", "{dias:economica}", "{frete:expressa}", "{dias:expressa}"]}, True
        if nome == "escolher_entrega":
            feito = compra.entrega(str(dados.get("entrega")))
            if not feito["ok"]:
                return {"ok": False, "motivo": feito["motivo"]}, False
            return {"ok": True, "pode_citar": ["{frete}", "{dias}", "{total}"]}, True
        if nome == "usar_cupom":
            anterior = compra.cupom_
            feito = compra.cupom(str(dados.get("codigo", "")))
            if not feito["ok"]:
                return {"ok": False, "motivo": feito["motivo"]}, False
            r["eventos"].append({"tipo": "cupom", "codigo": feito["cupom"]})
            trocou = {"entrou_no_lugar_do_cupom_anterior": True} if anterior and anterior != feito["cupom"] else {}
            resumo = compra.resumo()
            if resumo["linhas"]:
                r["partes"].append({"de": "caixa", "papel": "sacola", "resumo": resumo})
            if resumo["aviso"]:
                return {"ok": True, "vale": False, "motivo": "ainda não chegou ao mínimo em itens", "pode_citar": ["{cupom}", "{cupom_minimo}"], **trocou}, True
            return {"ok": True, "vale": True, "pode_citar": ["{cupom}"] + (["{desconto}"] if resumo["desconto"] else []), **trocou}, True
        if nome == "consultar":
            p = loja.produtos.get(dados.get("produto")) if isinstance(dados.get("produto"), str) else None
            if not p:
                return {"ok": False, "motivo": "produto_nao_existe", "produtos": list(loja.produtos)}, False
            sem = [f"{c}/{t}" for c in p["cores"] for t in p["tamanhos"] if loja.estoque(f"{p['id']}/{c}/{t}") == 0]
            return {"ok": True, "cores": p["cores"], "tamanhos": p["tamanhos"], "sem_estoque": sem, "pode_citar": [f"{{preco:{p['id']}}}"]}, False
        if nome == "mostrar":
            papel, resumo = dados.get("papel"), compra.resumo()
            if papel == "vitrine":
                r["partes"].append({"de": "caixa", "papel": "vitrine", "produtos": loja.vitrine()})
            elif papel == "sacola":
                if not resumo["linhas"]:
                    return {"ok": False, "motivo": "sacola_vazia"}, False
                r["partes"].append({"de": "caixa", "papel": "sacola", "resumo": resumo})
            elif papel == "entregas":
                if not resumo["cep"]:
                    return {"ok": False, "motivo": "falta_cep"}, False
                self._entregas(r)
            elif papel == "resumo":
                if not self._mostrar_resumo(r):
                    return {"ok": False, "motivo": "ainda_falta", "falta": resumo["falta"]}, False
                return {"ok": True, "mostrou": "resumo", "papel": "o caixa mostrou o resumo e vai perguntar se pode embrulhar"}, False
            else:
                return {"ok": False, "motivo": "papel_nao_existe"}, False
            return {"ok": True, "mostrou": papel}, False
        return {"ok": False, "motivo": "ferramenta_nao_existe"}, False

    def _nao_coube(self, feito: dict, sku: str, p: dict) -> dict:
        """Por que o item não entrou, sem número: a quantidade em estoque vai como referência."""
        if feito["motivo"] == "sem_estoque":
            _, cor, tamanho = sku.split("/")
            return {"ok": False, "motivo": "sem_estoque", "cite_o_estoque": f"{{estoque:{sku}}}",
                    "outros_tamanhos_com_estoque": [t for t in p["tamanhos"] if t != tamanho and self.loja.estoque(f"{p['id']}/{cor}/{t}") > 0],
                    "outras_cores_com_estoque": [c for c in p["cores"] if c != cor and self.loja.estoque(f"{p['id']}/{c}/{tamanho}") > 0]}
        if feito["motivo"] == "maximo":
            return {"ok": False, "motivo": "passou_do_maximo_por_item", "cite_o_maximo": "{maximo}"}
        return {"ok": False, "motivo": feito["motivo"]}

    def _entrou(self, sku: str, r: dict) -> None:
        """O papel do que entrou na sacola. Vários itens da mesma fala saem num papel só."""
        resumo = self.compra.resumo()
        linha = next(x for x in resumo["linhas"] if x["sku"] == sku)
        ultimo = r["partes"][-1] if r["partes"] else None
        if ultimo and ultimo.get("papel") == "entrou":
            ultimo["linhas"] = [x for x in ultimo["linhas"] if x["sku"] != sku] + [linha]
            ultimo["itens"] = resumo["itens"]
        else:
            r["partes"].append({"de": "caixa", "papel": "entrou", "linhas": [linha], "itens": resumo["itens"]})

    def _entregas(self, r: dict) -> None:
        resumo = self.compra.resumo()
        r["partes"].append({"de": "caixa", "papel": "entregas", "cep": resumo["cep"], "entregas": resumo["entregas"], "entrega": resumo["entrega"]})
