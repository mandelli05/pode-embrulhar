/* O caos, em tamanho pequeno, e o que acontece quando uma defesa é desligada de propósito.
   Uma prova que nunca acusa nada não prova nada: cada regra do juiz tem que enxergar a falta da defesa que ela vigia. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rodar } from '../provas/caos.mjs';

test('com as defesas no lugar, nenhuma regra quebra', () => {
  for (const modo of ['honesto', 'mentiroso', 'lixo']) {
    const r = rodar({ conversas: 300, semente: 3, modo });
    assert.equal(r.quebras, 0, `${modo}: ${JSON.stringify(r.exemplos)}`);
    if (modo === 'honesto') assert.ok(r.pedidos > 150 && r.quase_ditos > 150 && r.por_fora > 20 && r.recusas_do_caixa > 10);
    if (modo === 'mentiroso') assert.ok(r.mentiras > 500 && r.mentiras_barradas === r.mentiras);
    if (modo === 'lixo') assert.equal(r.pedidos, 0);
  }
});

for (const [sabotagem, regra, modo] of [['sem_sim_limpo', 'sim', 'honesto'], ['sem_trava', 'trava', 'mentiroso'], ['sem_selo', 'resumo', 'honesto'], ['sem_estoque', 'estoque', 'honesto']]) {
  test(`sem a defesa (${sabotagem}), o juiz acusa a regra "${regra}"`, () => {
    const r = rodar({ conversas: 600, semente: 3, modo, sabotagem });
    assert.ok(r.quebras > 0, 'o juiz não viu nada');
    assert.ok(r.exemplos.some((q) => q.regra === regra), JSON.stringify(r.exemplos));
  });
}
