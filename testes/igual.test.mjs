/* O JavaScript da página tem que fazer a mesma conta que o Python do servidor.
   testes/referencia.json é gravado pelo Python (testes/gerar_referencia.py). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Compra, Loja, reais, seloDe } from '../js/caixa.js';
import { criarOuvido, fichaVazia } from '../js/ouvido.js';
import { conferir } from '../js/trava.js';

const ler = (caminho) => JSON.parse(readFileSync(new URL('../' + caminho, import.meta.url), 'utf8'));
const cadastro = ler('dados/loja.json'), ref = ler('testes/referencia.json');
const semIndefinido = (x) => JSON.parse(JSON.stringify(x));
/* o JSON com as chaves em ordem, igual nos dois lados */
const canonico = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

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
      // o resumo e os valores vêm na referência como um selo do texto inteiro
      const resumo = c.resumo(), valores = ref.valores.map(([nome, de]) => c.valor(nome, de));
      assert.equal(seloDe(canonico([resumo, valores])), passo.confere, onde + ': o resumo ou os valores saíram diferentes do Python\n' + JSON.stringify(resumo));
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

test(`o ouvido preenche a mesma ficha em ${ref.ouvido.length} falas`, () => {
  const ouvir = criarOuvido(ler('dados/lingua.json'), cadastro), vazia = fichaVazia();
  // a referência guarda a ficha enxuta, sem os campos vazios, e com os nomes do Python: quer_fechar e cor_que_nao_tem
  const nome = (k) => ({ querFechar: 'quer_fechar', corQueNaoTem: 'cor_que_nao_tem' }[k] ?? k);
  const enxuta = (f) => {
    const curta = {};
    for (const [k, v] of Object.entries(f)) if (k !== 'itens' && v !== vazia[k] && !(Array.isArray(v) && !v.length)) curta[nome(k)] = v;
    if (f.itens.length) curta.itens = f.itens.map((i) => Object.fromEntries(Object.entries(i).filter(([, v]) => v !== null).map(([k, v]) => [nome(k), v])));
    return curta;
  };
  for (const [fala, esperando, ficha] of ref.ouvido) assert.deepEqual(enxuta(ouvir(fala, esperando)), ficha, `${fala} (esperando ${esperando})`);
});
