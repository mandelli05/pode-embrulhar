"""A loja pelo terminal.

    python -m loja servir            # sobe a loja para agentes de fora, no protocolo ACP
    python -m loja conversar         # compra conversando com o vendedor Claude (precisa de ANTHROPIC_API_KEY)
    python -m loja produtos          # os itens, os preços e o estoque
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sys

from .caixa import Compra, Loja, reais


def hoje() -> str:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date().isoformat()        # o dia em Brasília, para a validade dos cupons


def servir(args) -> int:
    import uvicorn

    from .acp import criar_app
    endereco = args.endereco or f"http://{args.host}:{args.porta}"
    print(f"Pode embrulhar, loja de exemplo. Nada é cobrado.\n  o que a loja atende: {endereco}/.well-known/acp.json\n  os itens:            {endereco}/produtos")
    uvicorn.run(criar_app(Loja(caminho=args.banco), endereco=endereco), host=args.host, port=args.porta, log_level="warning")
    return 0


def conversar(args) -> int:
    from .papel import em_texto
    from .vendedor import VendedorClaude, pedir_do_ambiente
    pedir = pedir_do_ambiente()
    if not pedir:
        print("Sem ANTHROPIC_API_KEY, o vendedor Claude não roda.\nO vendedor de regras, o mesmo da página, roda sem chave: node conversa.mjs", file=sys.stderr)
        return 1
    loja = Loja(caminho=args.banco)
    conversa = VendedorClaude(loja, Compra(loja, hoje()), pedir)
    print("\n".join(em_texto(conversa.abrir())))
    while not conversa.fim:
        try:
            fala = input("Você: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not fala:
            break
        resposta = conversa.receber(fala)
        print("\n".join(em_texto(resposta)))
        for barrada in resposta["barradas"]:
            print(f"    [a trava barrou uma fala do vendedor: {barrada['motivo']}]")
    return 0


def produtos(args) -> int:
    loja = Loja(caminho=args.banco)
    for p in loja.cadastro["produtos"]:
        print(f"{p['nome']} · {reais(p['preco'])}")
        for cor in p["cores"]:
            skus = [p["id"] + "/" + cor + "/" + tamanho for tamanho in p["tamanhos"]]
            print("   " + "  ".join(f"{sku}: {loja.estoque(sku)}" for sku in skus))
    return 0


def main(argv: list[str] | None = None) -> int:
    comando = argparse.ArgumentParser(prog="loja", description="Pode embrulhar: uma loja de exemplo em que a compra inteira acontece na conversa.")
    comando.add_argument("--banco", default=":memory:", help="arquivo SQLite do estoque e dos pedidos. Sem isso, tudo fica na memória")
    sub = comando.add_subparsers(dest="comando", required=True)
    s = sub.add_parser("servir", help="sobe a loja para agentes de fora, no protocolo ACP")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--porta", type=int, default=8000)
    s.add_argument("--endereco", help="o endereço público da loja, se não for http://host:porta")
    s.set_defaults(fazer=servir)
    sub.add_parser("conversar", help="compra conversando com o vendedor Claude").set_defaults(fazer=conversar)
    sub.add_parser("produtos", help="os itens, os preços e o estoque").set_defaults(fazer=produtos)
    args = comando.parse_args(argv)
    try:
        codigo = args.fazer(args)
        sys.stdout.flush()
        return codigo
    except BrokenPipeError:                     # a saída ia para um `head`, que já fechou
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
