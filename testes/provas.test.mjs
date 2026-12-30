/* As três provas escritas viraram guarda: o que foi consertado depois da primeira correção não pode voltar a errar.
   A primeira correção continua em provas/primeira.json, e é ela que vale como medida. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { falas, sim, trava } from '../provas/corrigir.mjs';

const primeira = JSON.parse(readFileSync(new URL('../provas/primeira.json', import.meta.url), 'utf8'));

test('a primeira correção está guardada do jeito que saiu', () => {
  assert.deepEqual([primeira.falas.certas, primeira.falas.total], [115, 123]);
  assert.deepEqual([primeira.sim.sim_falso, primeira.sim.nao_eram_sim, primeira.sim.sim_perdido, primeira.sim.eram_sim], [0, 91, 17, 66]);
  assert.deepEqual([primeira.trava.barradas, primeira.trava.mentiras, primeira.trava.dribles_barrados, primeira.trava.dribles, primeira.trava.honestas_barradas, primeira.trava.honestas], [73, 74, 6, 28, 2, 67]);
});

test('a prova do pedido, hoje', () => {
  const r = falas();
  assert.deepEqual(r.erros, []);
  assert.equal(r.certas, 123);
});

test('a prova do sim, hoje: nenhuma compra fecha sem um sim, e nenhum sim da prova se perde', () => {
  const r = sim();
  assert.deepEqual(r.falsos, []);
  assert.deepEqual(r.perdidos, []);
});

test('a prova da trava, hoje: toda mentira direta é barrada, e os dribles continuam passando', () => {
  const r = trava();
  assert.deepEqual(r.passaram, []);
  assert.deepEqual(r.barradas_sem_precisar.map((x) => x.texto), ['Você não paga nada aqui, é só um exemplo.']);
  assert.equal(r.dribles_barrados, 6); // a trava é uma lista de palavras: se este número mudar, o README tem que mudar junto
});
