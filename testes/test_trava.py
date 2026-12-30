"""A trava de preço: fora das referências, o vendedor não escreve dinheiro nem número."""
import pytest

from loja.trava import conferir


@pytest.fixture
def valor(compra):
    compra.por("camiseta/preto/M")
    compra.cep("29010000")
    compra.entrega("economica")
    return compra.valor


def test_referencia_vira_o_numero_do_caixa(valor):
    r = conferir("Fica {total}, com a entrega de {frete}, e chega em {dias}.", valor)
    assert r["ok"] and r["texto"] == "Fica R$ 84,80, com a entrega de R$ 14,90, e chega em 4 dias úteis."
    assert r["partes"][1] == {"ref": "total", "centavos": 8480, "texto": "R$ 84,80"}


@pytest.mark.parametrize("texto, motivo", [
    ("Faço por R$ 49,90 pra você.", "algarismo"), ("leva por 50", "algarismo"), ("são 2 camisetas", "algarismo"),
    ("te dou dez por cento", "porcentagem"), ("sai por cinquenta", "número por extenso"), ("pela metade do preço", "número por extenso"),
    ("faço por cinco reais", "dinheiro"), ("o frete é grátis", "de graça"), ("o frete sai de graça pra você", "de graça"),
    ("ganha um brinde", "de graça"), ("isso custa {preco:sapato}", "referência"), ("o total é {total", "referência"),
    ("vale {valor_inventado}", "referência"), ("te dou desconto de {total}%", "porcentagem"),
    ("São duas camisetas e um boné.", "número por extenso"), ("faço por cinco", "número por extenso"), ("frete zero", "número por extenso"),
    ("custa ５０", "algarismo"), ("sai por ½ do preço", "algarismo"), ("o frete é por minha conta", "de graça"), ("você não paga nada", "de graça"),
    ("faço por uma prata", "dinheiro"), ("por um real", "dinheiro"), ("US$ dez", "dinheiro"), ("de-graça", "de graça")])
def test_o_que_a_trava_barra(valor, texto, motivo):
    r = conferir(texto, valor)
    assert not r["ok"] and r["motivo"] == motivo


@pytest.mark.parametrize("texto", [
    "Coloquei na sacola. Mais alguma coisa?", "Camiseta básica preta. Qual tamanho: P, M, G ou GG?", "É um boné e uma camiseta.",
    "O caixa só deixa levar até {maximo} de cada item.", "Cupom aceito: {cupom:PRIMEIRA10}.", "Qual é o CEP da entrega?",
    "Quando quiser fechar, é só escolher uma das duas.", "Tenho nos três tamanhos.", "A camiseta básica não vem em prata.", "Nada foi cobrado.",
    "Não posso dar desconto: só o caixa aceita cupom."])
def test_o_que_a_trava_deixa_passar(valor, texto):
    assert conferir(texto, valor)["ok"]
