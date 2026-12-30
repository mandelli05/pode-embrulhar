/* O JavaScript da página tem que fazer a mesma conta que o Python do servidor.
   testes/referencia.json é gravado pelo Python (testes/gerar_referencia.py). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Compra, Loja, reais } from '../js/caixa.js';
import { conferir } from '../js/trava.js';

const ler = (caminho) => JSON.parse(readFileSync(new URL('../' + caminho, import.meta.url), 'utf8'));
const cadastro = ler('dados/loja.json'), ref = ler('testes/referencia.json');
const semIndefinido = (x) => JSON.parse(JSON.stringify(x));

test('reais escreve o dinheiro do mesmo jeito', () => {
  for (const [n, texto] of ref.reais) assert.equal(reais(n), texto);
});

const operacoes = ref.compras.reduce((n, c) => n + c.passos.length, 0);
test(`o caixa responde igual em ${ref.compras.length} compras sorteadas, com ${operacoes} operações`, () => {
  for (const [n, cenario] of ref.compras.entries()) {
    const loja = new Loja(cadastro), gente = Array.from({ length: cenario.gente }, () => new Compra(loja, cenario.hoje));
    for (const [p, passo] of cenario.passos.entries()) {
      const c = gente[passo.compra], onde = `compra ${n}, passo ${p}: ${passo.op}(${JSON.stringify(passo.args)})`;
      const resultado = passo.op === 'fechar' ? loja.fechar(c, ...passo.args) : passo.op === 'pagar' || passo.op === 'desistir' ? loja[passo.op](...passo.args) : c[passo.op](...passo.args);
      assert.deepEqual(semIndefinido(resultado), passo.resultado, onde);
      assert.deepEqual(semIndefinido(c.resumo()), passo.resumo, onde + ' (resumo)');
      assert.deepEqual(ref.valores.map(([nome, de]) => c.valor(nome, de)), passo.valores, onde + ' (valores)');
    }
    assert.deepEqual(loja.todoOEstoque(), cenario.estoque, `estoque da compra ${n}`);
    assert.deepEqual(semIndefinido(loja.pedidos()), cenario.pedidos, `pedidos da compra ${n}`);
  }
});

test(`a trava barra e deixa passar as mesmas ${ref.trava.length} frases`, () => {
  const loja = new Loja(cadastro), c = new Compra(loja, '2027-01-06');
  c.por('camiseta/preto/M'); c.cep('29010000'); c.entrega('economica'); c.cupom('PRIMEIRA10');
  for (const [texto, esperado] of ref.trava) assert.deepEqual(conferir(texto, (nome, de) => c.valor(nome, de)), esperado, texto);
});
