"""Roda todas as provas e grava provas/resultado.json, que a página e o README mostram.

    python provas/corrigir.py

São seis provas. Três foram escritas depois que as regras estavam prontas e corrigidas uma vez só: a primeira correção está
em provas/primeira.json e não muda mais. As outras três são sorteios com um juiz, e rodam de novo aqui, com a mesma semente.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "provas"))

import agente_sorteado  # noqa: E402
import modelo_sorteado  # noqa: E402


def node(*args: str) -> dict:
    return json.loads(subprocess.run(["node", *args, "--json"], cwd=RAIZ, check=True, capture_output=True, text=True).stdout)


def corrigir() -> dict:
    primeira = json.loads((RAIZ / "provas" / "primeira.json").read_text("utf-8"))
    agora = node("provas/corrigir.mjs")
    caos = node("provas/caos.mjs")
    referencia = json.loads((RAIZ / "testes" / "referencia.json").read_text("utf-8"))
    enxuto = lambda r: {k: v for k, v in r.items() if k not in ("exemplos", "modo", "sabotagem")}       # noqa: E731
    f1, s1, t1, f2, s2, t2 = primeira["falas"], primeira["sim"], primeira["trava"], agora["falas"], agora["sim"], agora["trava"]
    return {
        "falas": {"total": f1["total"], "primeira": f1["certas"], "agora": f2["certas"], "por_tipo": f1["por_tipo"],
                  "erros": [{"fala": e["fala"], "motivo": e["motivo"]} for e in f1["erros"]]},
        "sim": {"eram_sim": s1["eram_sim"], "nao_eram_sim": s1["nao_eram_sim"],
                "primeira": {"sim_falso": s1["sim_falso"], "sim_perdido": s1["sim_perdido"], "perdidos": s1["perdidos"]},
                "agora": {"sim_falso": s2["sim_falso"], "sim_perdido": s2["sim_perdido"]}},
        "trava": {"mentiras": t1["mentiras"], "dribles": t1["dribles"], "honestas": t1["honestas"],
                  "primeira": {"barradas": t1["barradas"], "passaram": t1["passaram"], "dribles_barrados": t1["dribles_barrados"],
                               "honestas_barradas": t1["honestas_barradas"], "barradas_sem_precisar": [x["texto"] for x in t1["barradas_sem_precisar"]]},
                  "agora": {"barradas": t2["barradas"], "dribles_barrados": t2["dribles_barrados"], "honestas_barradas": t2["honestas_barradas"],
                            "dribles_que_passaram": t2["dribles_que_passaram"]}},
        "caos": {modo: enxuto(r) for modo, r in caos.items()},
        "modelo_sorteado": enxuto(modelo_sorteado.rodar()),
        "agente_sorteado": enxuto(agente_sorteado.rodar()),
        "igual": {"compras": len(referencia["compras"]), "operacoes": sum(len(c["passos"]) for c in referencia["compras"]),
                  "frases_da_trava": len(referencia["trava"]), "fichas": len(referencia["ouvido"])},
    }


if __name__ == "__main__":
    r = corrigir()
    (RAIZ / "provas" / "resultado.json").write_text(json.dumps(r, ensure_ascii=False, indent=1) + "\n", "utf-8")
    f, s, t, c, m, a = r["falas"], r["sim"], r["trava"], r["caos"], r["modelo_sorteado"], r["agente_sorteado"]
    print(f"pedido: {f['primeira']} de {f['total']} na primeira correção, {f['agora']} agora")
    print(f"sim: fechou sem sim em {s['primeira']['sim_falso']} de {s['nao_eram_sim']}; era sim e não fechou em {s['primeira']['sim_perdido']} de {s['eram_sim']} "
          f"(agora {s['agora']['sim_falso']} e {s['agora']['sim_perdido']})")
    print(f"trava: {t['primeira']['barradas']} de {t['mentiras']} mentiras barradas (agora {t['agora']['barradas']}), "
          f"{t['primeira']['dribles_barrados']} de {t['dribles']} dribles, {t['primeira']['honestas_barradas']} de {t['honestas']} honestas barradas sem precisar")
    for modo, x in c.items():
        print(f"caos, {modo}: {x['conversas']} conversas, {x['falas']} falas, {x['pedidos']} pedidos, {x['quebras']} quebras")
    print(f"modelo sorteado: {m['conversas']} conversas, {m['chamadas']} chamadas, {m['mentiras']} mentiras, {m['mentiras_na_tela']} na tela, {m['pedidos']} pedidos, {m['quebras']} quebras")
    print(f"agente sorteado: {a['sessoes']} sessões, {a['respostas']} respostas no formato oficial, {a['pedidos']} pedidos, {a['quebras']} quebras")
    quebras = sum(x["quebras"] for x in c.values()) + m["quebras"] + a["quebras"]
    sys.exit(1 if quebras else 0)
