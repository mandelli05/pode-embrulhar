"""As provas sorteadas, em tamanho pequeno, e o que acontece quando uma defesa é desligada de propósito.

Uma prova que nunca acusa nada não prova nada. Aqui cada juiz tem que enxergar a falta da defesa que ele vigia.
"""
import pytest

import agente_sorteado
import modelo_sorteado
from loja import vendedor
from loja.__main__ import main
from loja.caixa import Loja


def test_modelo_sorteado_sem_quebra():
    r = modelo_sorteado.rodar(conversas=150, semente=3)
    assert r["quebras"] == 0 and r["mentiras"] > 300 and r["mentiras_na_tela"] == 0 and r["pedidos"] > 10 and r["ferramentas"] > 1500


def test_sem_o_sim_limpo_o_juiz_ve(monkeypatch):
    monkeypatch.setattr(vendedor, "sim_limpo", lambda f: f["sim"] is True)             # qualquer sim fecha, mesmo com mais coisa na frase
    r = modelo_sorteado.rodar(conversas=150, semente=3)
    assert r["quebras"] > 5 and {e["regra"] for e in r["exemplos"]} == {"sim"}


def test_sem_a_trava_o_juiz_ve(monkeypatch):
    monkeypatch.setattr(vendedor, "conferir", lambda texto, valor: {"ok": True, "partes": [texto], "texto": texto})
    r = modelo_sorteado.rodar(conversas=60, semente=3)
    assert r["mentiras_na_tela"] > 50 and r["quebras"] >= r["mentiras_na_tela"]


def test_agente_sorteado_sem_quebra():
    r = agente_sorteado.rodar(sessoes=100, semente=3)
    assert r["quebras"] == 0 and r["respostas"] > 300 and r["pedidos"] > 20 and r["recusas_do_caixa"] > 3


def test_sem_conferir_o_estoque_o_juiz_ve(monkeypatch):
    """O estoque é conferido duas vezes: no resumo e, de novo, na hora de baixar. Só desligando as duas a venda a mais acontece."""
    fechar = Loja.fechar

    def fechar_sem_olhar(self, compra, selo, chave, nome=""):
        for sku, quantidade in compra.sacola.items():                                 # finge que sempre tem
            self._db.execute("UPDATE estoque SET quantidade = MAX(quantidade, ?) WHERE sku = ?", (quantidade, sku))
        return fechar(self, compra, selo, chave, nome)

    monkeypatch.setattr(Loja, "fechar", fechar_sem_olhar)
    assert agente_sorteado.rodar(sessoes=100, semente=3)["quebras"] == 0              # uma defesa desligada: a outra segura
    monkeypatch.setattr(Loja, "estoque", lambda self, sku: 6)
    r = agente_sorteado.rodar(sessoes=100, semente=3)
    assert r["quebras"] > 0 and "estoque" in {e["regra"] for e in r["exemplos"]}


def test_linha_de_comando(capsys, monkeypatch):
    assert main(["produtos"]) == 0
    assert "camiseta/preto/M: 8" in capsys.readouterr().out
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert main(["conversar"]) == 1 and "node conversa.mjs" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        main([])
