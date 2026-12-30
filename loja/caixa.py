"""O caixa: a única parte da loja que sabe preço, estoque, frete, cupom e total.

O vendedor conversa. Quem faz conta é o caixa, e toda quantia que aparece na conversa sai daqui.
Dinheiro é sempre um inteiro, em centavos.

    loja = Loja(cadastro)             # catálogo, estoque e pedidos (em SQLite)
    compra = Compra(loja, "2027-01-06")
    compra.por("camiseta/preto/M")
    compra.cep("29010-000"); compra.entrega("economica")
    r = compra.resumo()               # as linhas, o desconto, o frete, o total e o selo
    loja.fechar(compra, r["selo"], chave="uma-vez-so")
"""
from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path


def achar_dados() -> Path:
    aqui = Path(__file__).resolve().parent
    for pasta in (aqui / "dados", aqui.parent / "dados"):
        if (pasta / "loja.json").exists():
            return pasta
    raise FileNotFoundError("não achei a pasta dados/")


def carregar_cadastro() -> dict:
    return json.loads((achar_dados() / "loja.json").read_text("utf-8"))


def reais(centavos: int) -> str:
    """1234567 vira 'R$ 12.345,67'."""
    inteiro, resto = divmod(abs(centavos), 100)
    milhar = f"{inteiro:,}".replace(",", ".")
    return ("-" if centavos < 0 else "") + f"R$ {milhar},{resto:02d}"


def selo_de(texto: str) -> str:
    """Um número curto que muda quando o texto muda (FNV-1a de 32 bits). Não é criptografia: é a versão do resumo."""
    h = 0x811C9DC5
    for b in texto.encode("utf-8"):
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def so_digitos(texto: str) -> str:
    return "".join(c for c in str(texto) if c.isdigit())


class Loja:
    """O que é da loja inteira: o catálogo, o estoque e os pedidos."""

    def __init__(self, cadastro: dict | None = None, caminho: str = ":memory:"):
        self.cadastro = cadastro or carregar_cadastro()
        self.produtos = {p["id"]: p for p in self.cadastro["produtos"]}
        self._trava = threading.Lock()
        self._compras = 0
        self._db = sqlite3.connect(caminho, check_same_thread=False, isolation_level=None, timeout=10)
        self._db.executescript("""
            CREATE TABLE IF NOT EXISTS estoque (sku TEXT PRIMARY KEY, quantidade INTEGER NOT NULL CHECK (quantidade >= 0));
            CREATE TABLE IF NOT EXISTS pedidos (numero TEXT PRIMARY KEY, dados TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS chaves (chave TEXT PRIMARY KEY, numero TEXT NOT NULL, compra TEXT NOT NULL);
        """)
        for p in self.cadastro["produtos"]:
            for variacao, quantidade in p["estoque"].items():
                self._db.execute("INSERT OR IGNORE INTO estoque VALUES (?, ?)", (p["id"] + "/" + variacao, quantidade))

    def nova_compra(self) -> str:
        """O nome de uma compra nova. Serve para a chave de uma confirmação nunca valer para a compra de outra pessoa."""
        with self._trava:
            self._compras += 1
            return f"compra-{self._compras}"

    # ------------------------------------------------------------------ o catálogo

    def variacao(self, sku: str) -> dict | None:
        """'camiseta/preto/M' vira o produto, a cor, o tamanho, o nome por extenso e o preço."""
        partes = str(sku).split("/")
        p = self.produtos.get(partes[0]) if len(partes) == 3 else None
        if not p or partes[1] not in p["cores"] or partes[2] not in p["tamanhos"]:
            return None
        cor = self.cadastro["cores"][partes[1]][p["genero"]]
        nome = p["nome"] + " " + cor + ("" if partes[2] == "U" else " " + partes[2])
        return {"sku": sku, "produto": p["id"], "cor": partes[1], "tamanho": partes[2], "nome": nome, "preco": p["preco"]}

    def vitrine(self) -> list[dict]:
        """O que tem na loja, com o preço de cada produto. O vendedor pede esta lista pronta: ele não lê preço."""
        return [{"id": p["id"], "nome": p["nome"], "preco": p["preco"]} for p in self.cadastro["produtos"]]

    def estoque(self, sku: str) -> int:
        linha = self._db.execute("SELECT quantidade FROM estoque WHERE sku = ?", (sku,)).fetchone()
        return linha[0] if linha else 0

    def todo_o_estoque(self) -> dict[str, int]:
        return dict(self._db.execute("SELECT sku, quantidade FROM estoque ORDER BY sku").fetchall())

    # ------------------------------------------------------------------ os pedidos

    def pedido(self, numero: str) -> dict | None:
        linha = self._db.execute("SELECT dados FROM pedidos WHERE numero = ?", (numero,)).fetchone()
        return json.loads(linha[0]) if linha else None

    def pedidos(self) -> list[dict]:
        return [json.loads(d) for (d,) in self._db.execute("SELECT dados FROM pedidos ORDER BY numero").fetchall()]

    def fechar(self, compra: "Compra", selo: str, chave: str, nome: str = "") -> dict:
        """Vira pedido o resumo que o comprador viu, e só ele. É aqui, e só aqui, que o estoque baixa.

        `selo` é o do resumo mostrado: se a sacola mudou depois, não fecha. `chave` identifica a confirmação:
        a mesma chave, da mesma compra, devolve o mesmo pedido, sem baixar estoque duas vezes.
        """
        with self._trava:
            ja = self._db.execute("SELECT numero, compra FROM chaves WHERE chave = ?", (chave,)).fetchone()
            if ja:
                if ja[1] != compra.id:          # a chave é de outra compra: não devolve o pedido de outra pessoa
                    return {"ok": False, "motivo": "chave"}
                return {"ok": True, "pedido": self.pedido(ja[0]), "repetido": True}
            if compra.pedido:
                return {"ok": False, "motivo": "fechada"}
            r = compra.resumo()
            if r["falta"]:
                return {"ok": False, "motivo": "falta", "falta": r["falta"]}
            if selo != r["selo"]:
                return {"ok": False, "motivo": "selo"}
            self._db.execute("BEGIN IMMEDIATE")
            try:
                for linha in r["linhas"]:
                    baixou = self._db.execute("UPDATE estoque SET quantidade = quantidade - ? WHERE sku = ? AND quantidade >= ?",
                                              (linha["quantidade"], linha["sku"], linha["quantidade"]))
                    if baixou.rowcount != 1:
                        self._db.execute("ROLLBACK")
                        return {"ok": False, "motivo": "sem_estoque", "sku": linha["sku"], "disponivel": self.estoque(linha["sku"])}
                numero = "PE-%04d" % (self._db.execute("SELECT COUNT(*) FROM pedidos").fetchone()[0] + 1)
                entrega = next(e for e in r["entregas"] if e["id"] == r["entrega"])
                pedido = {"numero": numero, "estado": "aguardando", "nome": " ".join(str(nome).split())[:60],
                          "linhas": r["linhas"], "itens": r["itens"], "desconto": r["desconto"], "cupom": r["cupom"],
                          "cep": r["cep"], "entrega": entrega, "frete": r["frete"], "total": r["total"], "selo": r["selo"],
                          "pix": "PIX-DE-MENTIRA-" + numero}
                self._db.execute("INSERT INTO pedidos VALUES (?, ?)", (numero, json.dumps(pedido, ensure_ascii=False)))
                self._db.execute("INSERT INTO chaves VALUES (?, ?, ?)", (chave, numero, compra.id))
                self._db.execute("COMMIT")
            except Exception:
                self._db.execute("ROLLBACK")
                raise
            compra.pedido = numero
            return {"ok": True, "pedido": pedido, "repetido": False}

    def pagar(self, numero: str) -> dict:
        """O pagamento é de mentira: nada é cobrado. Só muda o estado do pedido."""
        with self._trava:
            pedido = self.pedido(numero)
            if not pedido:
                return {"ok": False, "motivo": "nao_existe"}
            if pedido["estado"] == "aguardando":
                pedido["estado"] = "pago"
                self._db.execute("UPDATE pedidos SET dados = ? WHERE numero = ?", (json.dumps(pedido, ensure_ascii=False), numero))
            return {"ok": True, "pedido": pedido}

    def desistir(self, numero: str) -> dict:
        """Pedido que ainda não foi pago pode ser desfeito: o estoque volta."""
        with self._trava:
            pedido = self.pedido(numero)
            if not pedido or pedido["estado"] != "aguardando":
                return {"ok": False, "motivo": "nao_existe" if not pedido else "pago"}
            pedido["estado"] = "desfeito"
            self._db.execute("BEGIN IMMEDIATE")
            for linha in pedido["linhas"]:
                self._db.execute("UPDATE estoque SET quantidade = quantidade + ? WHERE sku = ?", (linha["quantidade"], linha["sku"]))
            self._db.execute("UPDATE pedidos SET dados = ? WHERE numero = ?", (json.dumps(pedido, ensure_ascii=False), numero))
            self._db.execute("COMMIT")
            return {"ok": True, "pedido": pedido}


class Compra:
    """Uma compra em andamento: a sacola, o CEP, a entrega escolhida e o cupom."""

    def __init__(self, loja: Loja, hoje: str):
        self.loja, self.hoje = loja, hoje          # hoje é AAAA-MM-DD: serve para a validade dos cupons
        self.id = loja.nova_compra()
        self.sacola: dict[str, int] = {}           # sku -> quantidade, na ordem em que entrou
        self.cep_: str | None = None
        self.entrega_: str | None = None
        self.cupom_: str | None = None
        self.pedido: str | None = None             # o número do pedido, depois de fechada

    # ------------------------------------------------------------------ a sacola

    def por(self, sku: str, quantidade: int = 1) -> dict:
        """Põe na sacola. Não reserva nada: o estoque só baixa quando a compra fecha."""
        return self.mudar(sku, self.sacola.get(sku, 0) + quantidade) if self._inteiro(quantidade) else {"ok": False, "motivo": "quantidade"}

    def tirar(self, sku: str) -> dict:
        return self.mudar(sku, 0)

    def mudar(self, sku: str, quantidade: int) -> dict:
        if self.pedido:
            return {"ok": False, "motivo": "fechada"}
        v = self.loja.variacao(sku)
        if not v:
            return {"ok": False, "motivo": "nao_existe"}
        if not self._inteiro(quantidade, minimo=0):
            return {"ok": False, "motivo": "quantidade"}
        if quantidade == 0:
            self.sacola.pop(sku, None)
            return {"ok": True, "sku": sku, "quantidade": 0}
        if quantidade > self.loja.cadastro["maximo_por_item"]:
            return {"ok": False, "motivo": "maximo", "maximo": self.loja.cadastro["maximo_por_item"]}
        disponivel = self.loja.estoque(sku)
        if quantidade > disponivel:
            return {"ok": False, "motivo": "sem_estoque", "sku": sku, "disponivel": disponivel}
        self.sacola[sku] = quantidade
        return {"ok": True, "sku": sku, "quantidade": quantidade}

    @staticmethod
    def _inteiro(n, minimo: int = 1) -> bool:
        return isinstance(n, int) and not isinstance(n, bool) and n >= minimo

    # ------------------------------------------------------------------ entrega e cupom

    def cep(self, texto: str) -> dict:
        if self.pedido:
            return {"ok": False, "motivo": "fechada"}
        digitos = so_digitos(texto)
        if len(digitos) != 8 or digitos[0] not in self.loja.cadastro["frete"]["regioes"]:
            return {"ok": False, "motivo": "cep_invalido"}
        self.cep_ = digitos
        return {"ok": True, "cep": digitos}

    def entrega(self, opcao: str) -> dict:
        if self.pedido:
            return {"ok": False, "motivo": "fechada"}
        if not self.cep_:
            return {"ok": False, "motivo": "falta_cep"}
        if opcao not in self.loja.cadastro["frete"]["opcoes"]:
            return {"ok": False, "motivo": "nao_existe"}
        self.entrega_ = opcao
        return {"ok": True, "entrega": opcao}

    def cupom(self, codigo: str | None) -> dict:
        """Um cupom por compra. `None` tira o cupom."""
        if self.pedido:
            return {"ok": False, "motivo": "fechada"}
        if codigo is None:
            self.cupom_ = None
            return {"ok": True, "cupom": None}
        codigo = "".join(str(codigo).upper().split())
        regra = self.loja.cadastro["cupons"].get(codigo)
        if not regra:
            return {"ok": False, "motivo": "cupom_invalido"}
        if regra.get("validade") and self.hoje > regra["validade"]:
            return {"ok": False, "motivo": "cupom_expirado", "validade": regra["validade"]}
        self.cupom_ = codigo
        return {"ok": True, "cupom": codigo}

    # ------------------------------------------------------------------ a conta

    def resumo(self) -> dict:
        """A conta inteira, do jeito que o comprador tem que ver antes de fechar."""
        loja, cadastro = self.loja, self.loja.cadastro
        linhas, esgotou = [], []
        for sku, quantidade in self.sacola.items():
            v = loja.variacao(sku)
            linhas.append({"sku": sku, "nome": v["nome"], "quantidade": quantidade, "preco": v["preco"], "total": v["preco"] * quantidade})
            if not self.pedido and quantidade > loja.estoque(sku):      # alguém levou antes: não dá mais para fechar assim
                esgotou.append(sku)
        itens = sum(x["total"] for x in linhas)

        cupom, desconto, frete_do_cupom, aviso = None, 0, False, None
        regra = cadastro["cupons"].get(self.cupom_) if self.cupom_ else None
        if regra:
            cupom = {"codigo": self.cupom_, "descricao": regra["descricao"], "vale": True}
            if regra["tipo"] == "percentual":
                desconto = (itens * regra["valor"] + 50) // 100
                if "teto" in regra:
                    desconto = min(desconto, regra["teto"])
            elif itens >= regra.get("minimo", 0):
                frete_do_cupom = True
            else:                                   # o cupom fica na compra, mas ainda não vale
                cupom["vale"], aviso = False, {"motivo": "cupom_minimo", "minimo": regra["minimo"]}

        entregas = []
        if self.cep_:
            regiao = cadastro["frete"]["regioes"][self.cep_[0]]
            gratis = itens > 0 and (frete_do_cupom or itens >= cadastro["frete"]["gratis_a_partir_de"])
            for opcao, nome in cadastro["frete"]["opcoes"].items():
                preco, dias = regiao[opcao]
                de_graca = gratis and opcao == "economica"
                entregas.append({"id": opcao, "nome": nome, "preco": 0 if de_graca else preco, "dias": dias, "gratis": de_graca})
        # sacola vazia não tem frete: sem item, o total é zero mesmo com a entrega escolhida
        escolhida = next((e for e in entregas if e["id"] == self.entrega_), None)
        frete = escolhida["preco"] if escolhida and linhas else None

        falta = [x for x, tem in (("sacola", linhas), ("estoque", not esgotou), ("cep", self.cep_), ("entrega", escolhida)) if not tem]
        total = itens - desconto + (frete or 0)
        entrega = self.entrega_ if escolhida else None
        # o selo muda se mudar qualquer coisa que o comprador viu: item, quantidade, preço, cupom, CEP, entrega ou valor
        selo = selo_de("|".join([f"{x['sku']}*{x['quantidade']}@{x['preco']}" for x in linhas]
                                + [str(itens), self.cupom_ or "-", str(desconto), self.cep_ or "-", entrega or "-",
                                   "-" if frete is None else str(frete), str(total)]))
        return {"linhas": linhas, "itens": itens, "cupom": cupom, "desconto": desconto, "aviso": aviso, "cep": self.cep_,
                "entregas": entregas, "entrega": entrega, "frete": frete, "total": total, "esgotou": esgotou, "falta": falta,
                "selo": selo}

    # ------------------------------------------------------------------ o que o caixa sabe dizer

    def valor(self, nome: str, de: str | None = None) -> dict | None:
        """Um dado da compra, pelo nome. É por aqui que toda quantia chega na conversa: o vendedor escreve
        `{total}` ou `{preco:moletom}`, e o número vem daqui. Devolve None se o dado não existe agora.

        {"centavos": n, "texto": "R$ 1,00"} para dinheiro, {"texto": "..."} para o resto.
        """
        loja, cadastro, r = self.loja, self.loja.cadastro, self.resumo()

        def dinheiro(n, zero: str | None = None):
            return None if n is None else {"centavos": n, "texto": zero if zero and n == 0 else reais(n)}

        def texto(x):
            return None if x is None else {"texto": str(x)}

        if nome == "preco":
            return dinheiro(loja.produtos[de]["preco"]) if de in loja.produtos else None
        if nome in ("linha", "qtd"):
            linha = next((x for x in r["linhas"] if x["sku"] == de), None)
            return None if not linha else dinheiro(linha["total"]) if nome == "linha" else texto(linha["quantidade"])
        if nome in ("itens", "total"):
            return dinheiro(r[nome]) if r["linhas"] else None
        if nome == "desconto":
            return dinheiro(r["desconto"]) if r["desconto"] else None
        if nome in ("frete", "dias"):
            entrega = next((e for e in r["entregas"] if e["id"] == (de or r["entrega"])), None)
            if not entrega:
                return None
            return dinheiro(entrega["preco"], "grátis") if nome == "frete" else texto(f"{entrega['dias']} dias úteis")
        if nome == "gratis":
            return dinheiro(cadastro["frete"]["gratis_a_partir_de"])
        if nome == "falta_gratis":
            falta = cadastro["frete"]["gratis_a_partir_de"] - r["itens"]
            return dinheiro(falta) if falta > 0 else None
        if nome == "cupom":
            regra = cadastro["cupons"].get(de or self.cupom_ or "")
            return texto(regra["descricao"]) if regra else None
        if nome == "cupom_minimo":
            return dinheiro(r["aviso"]["minimo"]) if r["aviso"] else None
        if nome == "cep":
            return texto(self.cep_[:5] + "-" + self.cep_[5:]) if self.cep_ else None
        if nome == "pedido":
            return texto(self.pedido)
        if nome == "pix":
            return texto("PIX-DE-MENTIRA-" + self.pedido) if self.pedido else None
        if nome == "maximo":
            return texto(cadastro["maximo_por_item"])
        if nome == "estoque":
            return texto(loja.estoque(de)) if loja.variacao(de) else None
        return None
