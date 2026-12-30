"""O caixa: preço, estoque, frete, cupom, total e o fechamento da compra."""
from loja.caixa import Compra, reais, selo_de

from conftest import HOJE


def pronta(compra, sku="camiseta/preto/M", quantidade=1, entrega="economica"):
    compra.por(sku, quantidade)
    compra.cep("29010-000")
    compra.entrega(entrega)
    return compra.resumo()


def test_reais():
    assert [reais(n) for n in (0, 5, 990, 6990, 123456, 100000000, -1298)] == \
        ["R$ 0,00", "R$ 0,05", "R$ 9,90", "R$ 69,90", "R$ 1.234,56", "R$ 1.000.000,00", "-R$ 12,98"]


def test_o_nome_da_variacao_concorda_com_o_produto(loja):
    assert loja.variacao("camiseta/preto/M")["nome"] == "camiseta básica preta M"
    assert loja.variacao("moletom/preto/GG")["nome"] == "moletom canguru preto GG"
    assert loja.variacao("meia/branco/U")["nome"] == "par de meias brancas"
    assert loja.variacao("bone/bege/U")["nome"] == "boné bege"
    assert loja.variacao("camiseta/rosa/M") is None and loja.variacao("camiseta/preto/XG") is None and loja.variacao("sapato/preto/M") is None


def test_a_conta(compra):
    assert compra.por("camiseta/preto/M", 2) == {"ok": True, "sku": "camiseta/preto/M", "quantidade": 2}
    compra.por("bone/bege/U")
    r = compra.resumo()
    assert (r["itens"], r["desconto"], r["frete"], r["total"], r["falta"]) == (2 * 6990 + 5990, 0, None, 19970, ["cep", "entrega"])
    compra.cep("29.010-000")
    assert [(e["id"], e["preco"], e["dias"]) for e in compra.resumo()["entregas"]] == [("economica", 1490, 4), ("expressa", 2490, 2)]
    compra.entrega("expressa")
    r = compra.resumo()
    assert (r["frete"], r["total"], r["falta"]) == (2490, 19970 + 2490, [])


def test_nao_poe_o_que_nao_tem(compra, loja):
    assert compra.por("moletom/preto/G") == {"ok": False, "motivo": "sem_estoque", "sku": "moletom/preto/G", "disponivel": 0}
    assert compra.por("camiseta/verde/P", 2)["disponivel"] == 1
    assert compra.por("camiseta/preto/M", 7) == {"ok": False, "motivo": "maximo", "maximo": 6}
    assert compra.por("camiseta/preto/M", 0)["motivo"] == compra.por("camiseta/preto/M", -1)["motivo"] == compra.por("camiseta/preto/M", True)["motivo"] == "quantidade"
    assert compra.por("camiseta/rosa/M")["motivo"] == "nao_existe" and compra.sacola == {}


def test_cep(compra):
    for torto in ("", "2901", "abcdefgh", "290100000", "29010-00"):
        assert compra.cep(torto) == {"ok": False, "motivo": "cep_invalido"}
    assert compra.entrega("economica") == {"ok": False, "motivo": "falta_cep"}
    assert compra.cep("01310-100") == {"ok": True, "cep": "01310100"}
    assert compra.entrega("drone")["motivo"] == "nao_existe"


def test_cupom_percentual_tem_teto(compra):
    compra.por("camiseta/preto/M")
    assert compra.cupom(" primeira10 ") == {"ok": True, "cupom": "PRIMEIRA10"}
    assert compra.resumo()["desconto"] == 699                       # 10% de 69,90
    compra.por("jaqueta/preto/M", 2)
    r = compra.resumo()
    assert (r["itens"], r["desconto"]) == (6990 + 2 * 24990, 3000)   # o teto é R$ 30,00
    compra.cupom(None)
    assert compra.resumo()["desconto"] == 0


def test_cupom_vencido_e_cupom_que_nao_existe(compra, loja):
    assert compra.cupom("NATAL25") == {"ok": False, "motivo": "cupom_expirado", "validade": "2026-12-25"}
    assert Compra(loja, "2026-12-25").cupom("NATAL25")["ok"]
    assert compra.cupom("QUALQUER")["motivo"] == "cupom_invalido" and compra.cupom_ is None


def test_cupom_de_frete_so_vale_com_o_minimo(compra):
    compra.por("camiseta/preto/M")
    compra.cep("29010000")
    assert compra.cupom("FRETE0")["ok"]
    r = compra.resumo()
    assert r["cupom"]["vale"] is False and r["aviso"] == {"motivo": "cupom_minimo", "minimo": 15000}
    assert [e["preco"] for e in r["entregas"]] == [1490, 2490]
    compra.por("moletom/cinza/M")                                    # agora passa de R$ 150,00
    r = compra.resumo()
    assert r["cupom"]["vale"] and r["aviso"] is None and [(e["preco"], e["gratis"]) for e in r["entregas"]] == [(0, True), (2490, False)]


def test_frete_gratis_a_partir_do_valor(compra):
    compra.cep("90010000")
    compra.por("jaqueta/preto/M")
    assert compra.resumo()["entregas"][0]["preco"] == 2190
    compra.por("moletom/cinza/M")
    compra.entrega("economica")
    r = compra.resumo()
    assert r["entregas"][0]["gratis"] and (r["frete"], r["total"]) == (0, 24990 + 18990)


def test_o_selo_muda_com_qualquer_coisa_que_o_comprador_viu(compra):
    vistos = {pronta(compra)["selo"]}
    for mexer in (lambda: compra.por("camiseta/preto/M"), lambda: compra.por("bone/preto/U"), lambda: compra.entrega("expressa"),
                  lambda: compra.cep("01310100"), lambda: compra.cupom("PRIMEIRA10"), lambda: compra.tirar("bone/preto/U")):
        mexer()
        selo = compra.resumo()["selo"]
        assert selo not in vistos
        vistos.add(selo)
    assert compra.resumo()["selo"] == compra.resumo()["selo"] and selo_de("a") != selo_de("b")


def test_fechar_baixa_o_estoque_uma_vez_so(compra, loja):
    r = pronta(compra, quantidade=2)
    antes = loja.estoque("camiseta/preto/M")
    feito = loja.fechar(compra, r["selo"], "sim-1")
    assert feito["ok"] and not feito["repetido"]
    pedido = feito["pedido"]
    assert (pedido["numero"], pedido["estado"], pedido["total"], pedido["pix"]) == ("PE-0001", "aguardando", 2 * 6990 + 1490, "PIX-DE-MENTIRA-PE-0001")
    assert loja.estoque("camiseta/preto/M") == antes - 2
    de_novo = loja.fechar(compra, r["selo"], "sim-1")               # a mesma confirmação, de novo
    assert de_novo["repetido"] and de_novo["pedido"] == pedido and loja.estoque("camiseta/preto/M") == antes - 2
    assert loja.fechar(compra, r["selo"], "sim-2") == {"ok": False, "motivo": "fechada"}
    assert compra.por("bone/preto/U") == {"ok": False, "motivo": "fechada"} and len(loja.pedidos()) == 1


def test_nao_fecha_com_o_selo_de_um_resumo_antigo(compra, loja):
    r = pronta(compra)
    compra.por("bone/preto/U")                                       # a sacola mudou depois do resumo
    assert loja.fechar(compra, r["selo"], "sim-1") == {"ok": False, "motivo": "selo"}
    assert loja.pedidos() == [] and loja.estoque("camiseta/preto/M") == 8


def test_nao_fecha_faltando_coisa(compra, loja):
    assert loja.fechar(compra, compra.resumo()["selo"], "a") == {"ok": False, "motivo": "falta", "falta": ["sacola", "cep", "entrega"]}
    compra.por("bone/preto/U")
    compra.cep("29010000")
    assert loja.fechar(compra, compra.resumo()["selo"], "b")["falta"] == ["entrega"]


def test_dois_compradores_e_a_ultima_peca(loja):
    um, outro = Compra(loja, HOJE), Compra(loja, HOJE)
    selos = [pronta(c, "camiseta/verde/P")["selo"] for c in (um, outro)]     # só tem uma
    assert loja.fechar(um, selos[0], "um")["ok"]
    assert outro.resumo()["falta"] == ["estoque"] and outro.resumo()["esgotou"] == ["camiseta/verde/P"]
    assert loja.fechar(outro, selos[1], "outro")["motivo"] == "falta"
    assert loja.estoque("camiseta/verde/P") == 0 and len(loja.pedidos()) == 1


def test_pagar_e_desistir(compra, loja):
    r = pronta(compra)
    numero = loja.fechar(compra, r["selo"], "k")["pedido"]["numero"]
    assert loja.desistir(numero)["pedido"]["estado"] == "desfeito" and loja.estoque("camiseta/preto/M") == 8
    assert loja.pagar(numero)["pedido"]["estado"] == "desfeito"       # pedido desfeito não vira pago
    assert loja.pagar("PE-9999") == {"ok": False, "motivo": "nao_existe"}
    outra = Compra(loja, HOJE)
    numero = loja.fechar(outra, pronta(outra)["selo"], "k2")["pedido"]["numero"]
    assert loja.pagar(numero)["pedido"]["estado"] == "pago"
    assert loja.desistir(numero) == {"ok": False, "motivo": "pago"} and loja.estoque("camiseta/preto/M") == 7


def test_o_que_o_caixa_sabe_dizer(compra):
    assert compra.valor("preco", "moletom") == {"centavos": 18990, "texto": "R$ 189,90"}
    assert compra.valor("total") is None and compra.valor("frete") is None and compra.valor("preco", "sapato") is None
    pronta(compra, quantidade=2)
    assert compra.valor("linha", "camiseta/preto/M")["texto"] == "R$ 139,80" and compra.valor("qtd", "camiseta/preto/M") == {"texto": "2"}
    assert compra.valor("total")["centavos"] == 2 * 6990 + 1490 and compra.valor("frete")["texto"] == "R$ 14,90"
    assert compra.valor("dias", "expressa") == {"texto": "2 dias úteis"} and compra.valor("cep") == {"texto": "29010-000"}
    assert compra.valor("falta_gratis")["centavos"] == 29900 - 2 * 6990 and compra.valor("desconto") is None
    assert compra.valor("cupom", "PRIMEIRA10") == {"texto": "10% nos itens, até R$ 30,00"} and compra.valor("inventado") is None


def test_a_chave_de_uma_compra_nao_devolve_o_pedido_de_outra(loja):
    """Duas compras iguais têm o mesmo selo. Se a chave da confirmação fosse só o selo, uma pegaria o pedido da outra."""
    ana, bia = Compra(loja, HOJE), Compra(loja, HOJE)
    selo_ana, selo_bia = pronta(ana)["selo"], pronta(bia)["selo"]
    assert selo_ana == selo_bia and ana.id != bia.id
    assert loja.fechar(ana, selo_ana, "mesma-chave")["pedido"]["numero"] == "PE-0001"
    assert loja.fechar(bia, selo_bia, "mesma-chave") == {"ok": False, "motivo": "chave"}
    assert loja.fechar(bia, selo_bia, "outra-chave")["pedido"]["numero"] == "PE-0002"
