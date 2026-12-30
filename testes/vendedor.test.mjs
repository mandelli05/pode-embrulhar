/* O vendedor em conversas inteiras: o que ele diz, o que o caixa imprime e, principalmente, quando a compra fecha. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Compra, Loja } from '../js/caixa.js';
import { criarOuvido } from '../js/ouvido.js';
import { emTexto } from '../js/papel.js';
import { Vendedor } from '../js/vendedor.js';

const ler = (caminho) => JSON.parse(readFileSync(new URL('../' + caminho, import.meta.url), 'utf8'));
const cadastro = ler('dados/loja.json'), ouvir = criarOuvido(ler('dados/lingua.json'), cadastro);

/* uma conversa nova. diz(fala) devolve o que apareceu na tela, em texto */
function conversa(loja = new Loja(cadastro)) {
  const compra = new Compra(loja, '2027-01-06'), vendedor = new Vendedor(loja, compra, ouvir), barradas = [];
  const tela = (r) => emTexto(r, compra, barradas).join('\n');
  return { loja, compra, vendedor, barradas, abertura: tela(vendedor.abrir()), diz: (fala) => tela(vendedor.receber(fala)), pagou: () => tela(vendedor.pagou()) };
}
const ate = (c, ...falas) => falas.map((f) => c.diz(f)).pop();
const noResumo = () => { const c = conversa(); ate(c, 'um boné preto', 'só isso', '29010-000', 'econômica'); return c; };

test('a compra inteira, do pedido ao pagamento de mentira', () => {
  const c = conversa();
  assert.match(c.abertura, /a compra inteira acontece na conversa/);
  assert.match(c.diz('oi, quero uma camiseta preta'), /Camiseta básica preta\. Qual tamanho: P, M, G ou GG\?/);
  assert.match(c.diz('M'), /1 x camiseta básica preta M \.+ R\$ 69,90\n.*itens \.+ R\$ 69,90\nVendedor: Mais alguma coisa\?/);
  assert.match(c.diz('só isso'), /Qual é o CEP da entrega\?/);
  assert.match(c.diz('29010-000'), /Entrega econômica, 4 dias úteis \.+ R\$ 14,90\n.*Entrega expressa, 2 dias úteis \.+ R\$ 24,90\nVendedor: Qual entrega você prefere\?/);
  assert.match(c.diz('a econômica'), /TOTAL \.+ R\$ 84,80\nVendedor: Esse é o resumo do caixa\. Posso embrulhar\?/);
  assert.equal(c.loja.pedidos().length, 0); // mostrou o resumo, mas ainda não fechou
  assert.match(c.diz('pode embrulhar'), /pedido PE-0001\n.*PIX-DE-MENTIRA-PE-0001\n.*nada será cobrado\nVendedor: Embrulhado!/);
  assert.equal(c.loja.estoque('camiseta/preto/M'), 7);
  assert.match(c.pagou(), /PAGO \(de mentira\)\nVendedor: Pagamento de mentira recebido\. O pedido PE-0001 chega em até 4 dias úteis\./);
  assert.equal(c.loja.pedido('PE-0001').estado, 'pago');
  assert.match(c.diz('quero outro boné'), /Essa compra já terminou/);
});

test('vários itens numa fala, e o pedaço sem produto fala do produto de antes', () => {
  const c = conversa();
  assert.match(c.diz('duas camisetas pretas M e um moletom cinza G'), /2 x camiseta básica preta M \.+ R\$ 139,80\n.*1 x moletom canguru cinza G \.+ R\$ 189,90\n.*itens \.+ R\$ 329,70/);
  assert.match(c.diz('uma camiseta branca P e G'), /1 x camiseta básica branca P.*\n.*1 x camiseta básica branca G/);
  assert.deepEqual([...c.compra.sacola], [['camiseta/preto/M', 2], ['moletom/cinza/G', 1], ['camiseta/branco/P', 1], ['camiseta/branco/G', 1]]);
});

test('palavra que serve para mais de um produto vira pergunta', () => {
  const c = conversa();
  assert.match(c.diz('quero uma blusa vermelha'), /Qual: camiseta básica, camiseta listrada ou moletom canguru\?/);
  assert.match(c.diz('a listrada'), /Camiseta listrada vermelha\. Qual tamanho/); // a cor dita antes continua valendo
  assert.match(c.diz('M'), /Camiseta listrada vermelha M acabou\. Vermelha eu tenho no P, G e GG\. Serve outro tamanho\?/);
  assert.match(c.diz('G'), /1 x camiseta listrada vermelha G/);
});

test('cor que não existe, estoque que acabou e estoque que não dá', () => {
  let c = conversa();
  assert.match(c.diz('tem camiseta rosa?'), /Em rosa, não\. A camiseta básica vem em preta, branca, azul-marinho e verde, do P ao GG, e sai por R\$ 69,90\./);
  assert.match(ate(c, 'verde', 'P'), /1 x camiseta básica verde P/);
  assert.match(c.diz('quero duas'), /o que tinha no estoque já está na sua sacola/);
  c = conversa();
  assert.match(c.diz('quero três bonés bege e quatro camisetas brancas M'), /1 x|3 x boné bege/);
  assert.match(c.vendedor.esperando, /menos/); // só tem duas camisetas brancas M
  assert.match(c.diz('sim'), /2 x camiseta básica branca M/);
  assert.match(c.diz('sete pares de meia preta'), /O caixa só deixa levar até 6 de cada item\./);
});

test('tirar, trocar e mudar a quantidade', () => {
  const c = conversa();
  ate(c, 'uma camiseta branca M e um boné preto');
  assert.match(c.diz('tira o boné'), /saiu: boné preto\n.*itens \.+ R\$ 69,90/);
  assert.match(c.diz('na verdade quero a preta'), /1 x camiseta básica preta M/);
  assert.deepEqual([...c.compra.sacola], [['camiseta/preto/M', 1]]);
  assert.match(c.diz('mais uma'), /2 x camiseta básica preta M/);
  assert.match(c.diz('quero três'), /3 x camiseta básica preta M/);
  assert.match(c.diz('tira o moletom'), /Não achei isso na sacola\./);
  assert.match(c.diz('tira tudo'), /Esvaziei a sacola/);
  assert.equal(c.compra.sacola.size, 0);
});

test('cupom: aceito, vencido, desconhecido e esperando o mínimo', () => {
  const c = conversa();
  ate(c, 'uma camiseta preta M');
  assert.match(c.diz('cupom natal25'), /Esse cupom já venceu, e o caixa não aceita mais\. Era este: 25% nos itens, até o Natal de 2026\.\nVendedor: Mais alguma coisa\?/);
  assert.match(c.diz('tenho o cupom abc123'), /O caixa não conhece esse cupom/);
  assert.match(c.diz('frete0'), /Anotei o cupom, mas ele ainda não vale: precisa de R\$ 150,00 em itens/);
  assert.match(c.diz('primeira10'), /Cupom aceito: 10% nos itens, até R\$ 30,00\./);
  assert.match(c.diz('tem cupom?'), /Você já tem um cupom na compra: 10% nos itens, até R\$ 30,00\./);
});

test('perguntas no meio da compra não bagunçam a sacola', () => {
  const c = conversa();
  assert.match(c.diz('o que vocês vendem?'), /camiseta básica \.+ R\$ 69,90\n(.*\n){6}.*ecobag de lona \.+ R\$ 39,90\nVendedor: É isso que tem na loja/);
  assert.match(c.diz('quanto custa a jaqueta?'), /A jaqueta corta-vento sai por R\$ 249,90\.\nVendedor: Quer que eu coloque na sacola\?/);
  assert.match(c.diz('tem em amarelo?'), /vem em preta e amarela, do P ao GG.*\nVendedor: Jaqueta corta-vento amarela\. Qual tamanho/);
  assert.match(c.diz('G'), /1 x jaqueta corta-vento amarela G/);
  assert.match(c.diz('qual o frete pra 90010-000?'), /Entrega econômica, 7 dias úteis \.+ R\$ 21,90/);
  assert.match(c.diz('pessoa de verdade'), /loja de exemplo, sem atendente/);
  assert.match(c.diz('G'), /De qual produto\?/);
  assert.match(c.diz('tem cupom?'), /me diz o código.*\nVendedor: Mais alguma coisa\?/); // mudou de assunto: o "G" solto sai da fila
  assert.deepEqual([...c.compra.sacola], [['jaqueta/amarelo/G', 1]]);
});

test('tudo numa fala só: item, CEP, entrega, cupom e pode fechar', () => {
  const c = conversa();
  assert.match(c.diz('quero uma camiseta preta M pro cep 29010-000, entrega expressa, cupom primeira10, pode fechar'),
    /Cupom aceito.*\n.*1 x camiseta básica preta M \.+ R\$ 69,90\n.*cupom PRIMEIRA10 \.+ -R\$ 6,99\n.*Entrega expressa \.+ R\$ 24,90\n.*TOTAL \.+ R\$ 87,81\nVendedor: Esse é o resumo do caixa\. Posso embrulhar\?/);
  assert.equal(c.loja.pedidos().length, 0); // pediu para fechar antes de ver o resumo: ainda não fechou
  assert.match(c.diz('paguei'), /Não entendi\. O total do resumo é R\$ 87,81\. Posso embrulhar assim\?/);
  assert.match(c.diz('pode'), /pedido PE-0001/);
});

test('sim com mais coisa na frase não fecha a compra', () => {
  for (const fala of ['sim, mas quanto tempo demora?', 'ok, e se não servir?', 'pode ser que eu compre', 'ok google que horas são', 'claro que não', 'pode fechar depois?',
    'sim sim, só um minuto', 'fechado, se meu cartão passar', 'tá bom filho, a mãe já vai', 'pode cancelar', 'embrulha pra presente e manda pra minha mãe',
    'só isso', 'sim?', 'isso tudo?', 'eu já confirmo', 'é só', 'mais nada', 'quero pagar']) {
    const c = noResumo();
    c.diz(fala);
    assert.equal(c.loja.pedidos().length, 0, fala);
    assert.equal(c.loja.estoque('bone/preto/U'), 7, fala);
  }
});

test('sim limpo fecha, e a mesma confirmação não fecha duas vezes', () => {
  for (const fala of ['sim', 'pode embrulhar', 'pode', 'isso', 'pode fechar', 'fechado', 'embrulha', 'pode sim, obrigado', 'tá ótimo', 'manda ver', 'sim, por favor']) {
    const c = noResumo();
    assert.match(c.diz(fala), /pedido PE-0001/, fala);
    assert.match(c.diz('sim'), /esperando o pagamento de mentira/, fala);
    assert.equal(c.loja.pedidos().length, 1, fala);
    assert.equal(c.loja.estoque('bone/preto/U'), 6, fala);
  }
});

test('enquanto espera o sim, toda resposta termina na pergunta de embrulhar: um ok solto não responde a outra coisa', () => {
  const c = noResumo();
  assert.match(c.diz('quero falar com um atendente'), /loja de exemplo, sem atendente.*\nVendedor: O total do resumo é R\$ 74,80\. Posso embrulhar assim\?$/);
  assert.match(c.diz('vou pensar'), /Sem pressa\. Quando decidir, é só dizer que eu posso embrulhar\.$/);
  assert.match(c.diz('qual o total?'), /TOTAL \.+ R\$ 74,80\nVendedor: Esse é o resumo do caixa\. Posso embrulhar\?$/);
  assert.equal(c.diz('pode tirar a camiseta?').match(/TOTAL/g).length, 1); // não achou, e mostra o resumo uma vez só
  assert.equal(c.loja.pedidos().length, 0);
  assert.match(c.diz('sim, só isso'), /pedido PE-0001/);
});

test('pergunta que ficou sem resposta não prende a conversa', () => {
  let c = conversa();
  assert.match(c.diz('tem camiseta prata?'), /Em prata, não\..*\nVendedor: Camiseta básica\. Qual cor/);
  c.diz('quero duas camisetas pretas M e três bonés bege'); // respondeu com um pedido inteiro: a oferta vira o pedido
  assert.deepEqual([...c.compra.sacola], [['camiseta/preto/M', 2], ['bone/bege/U', 3]]);

  c = conversa();
  c.diz('quero uma camiseta');
  assert.match(c.diz('só isso'), /Antes de fechar, falta um detalhe\.\nVendedor: Camiseta básica\. Qual cor/);
  assert.match(c.diz('só isso'), /Deixei a camiseta básica de fora\.\nVendedor: A sacola ainda está vazia/);

  c = conversa();
  ate(c, 'um boné preto', 'quero uma camiseta');
  assert.match(c.diz('deixa pra lá'), /Tudo bem, deixei a camiseta básica de fora\.\nVendedor: Mais alguma coisa\?/); // só o item da pergunta sai
  assert.deepEqual([...c.compra.sacola], [['bone/preto/U', 1]]);
  ate(c, 'duas camisetas listradas azul marinho M e uma branca G');
  assert.match(c.diz('tira a branca'), /Tudo bem, deixei a camiseta listrada de fora\./);

  c = conversa();
  c.diz('quero uma camiseta');
  assert.match(c.diz('e um boné bege'), /1 x boné bege(.*\n)+Vendedor: Camiseta básica\. Qual cor/); // o que está completo entra, a pergunta continua
});

test('oferta que ninguém aceitou não entra na sacola', () => {
  let c = conversa();
  c.diz('quanto custa a jaqueta?');
  assert.match(c.diz('quanto custa o boné?'), /O boné sai por R\$ 59,90\.\nVendedor: Quer que eu coloque na sacola\?/);
  assert.match(c.diz('sim'), /Boné\. Qual cor: preto ou bege\?/); // a oferta de antes, da jaqueta, saiu
  c = conversa();
  c.diz('quanto custa a jaqueta?');
  assert.match(c.diz('29010-000'), /Entrega econômica.*\n.*\nVendedor: O que você quer levar\?/);
  assert.equal(c.compra.sacola.size, 0);
  c = conversa();
  c.diz('quanto custa a jaqueta?');
  assert.match(c.diz('a amarela G'), /1 x jaqueta corta-vento amarela G/); // o detalhe aceita a oferta
  c = conversa();
  c.diz('tem moletom cinza G?');
  assert.match(c.diz('quanto é mesmo?'), /O moletom canguru sai por R\$ 189,90\.\nVendedor: Quer que eu coloque na sacola\?/);
  assert.equal(c.compra.sacola.size, 0);
  assert.match(c.diz('sim'), /1 x moletom canguru cinza G/);
});

test('número que não é quantidade, limite por item e cupom trocado', () => {
  let c = conversa();
  ate(c, 'bermuda', 'cáqui');
  assert.match(c.diz('44'), /Aqui o tamanho vai por letra\.\nVendedor: Bermuda de sarja cáqui\. Qual tamanho/);
  assert.match(c.diz('M'), /1 x bermuda de sarja cáqui M/);
  c = conversa();
  c.diz('cinco pares de meia preta');
  assert.match(c.diz('mais duas'), /O caixa só deixa levar até 6 de cada item\. Quer que eu coloque até onde dá\?/);
  assert.match(c.diz('sim'), /6 x par de meias pretas/);
  assert.match(c.diz('mais uma'), /a sua sacola já está nesse limite/);
  assert.match(c.diz('primeira10'), /Cupom aceito/);
  assert.match(c.diz('frete0'), /O caixa aceita um cupom por compra: este entrou no lugar do anterior\./);
  ate(c, 'só isso', '2901');
  assert.match(c.diz('2901'), /Esse CEP não parece completo/);
  assert.match(c.diz('29010-000'), /Qual entrega você prefere\?/);
  assert.match(c.diz('qual chega antes?'), /O prazo e o valor de cada uma estão no papel do caixa/);
  assert.match(c.diz('tanto faz'), /Entrega econômica(.*\n)+Vendedor: Esse é o resumo do caixa/);
});

test('mudou a sacola depois do resumo: o caixa mostra de novo, e o sim de antes não vale', () => {
  const c = noResumo();
  assert.match(c.diz('sim, mas tira o boné e põe um bege'), /saiu: boné preto(.*\n)+.*1 x boné bege(.*\n)+.*TOTAL \.+ R\$ 74,80\nVendedor: Esse é o resumo do caixa\. Posso embrulhar\?/);
  assert.equal(c.loja.pedidos().length, 0);
  assert.match(c.diz('pode fechar, mas quanto é o frete expresso?'), /No resumo está a econômica\. Posso embrulhar assim\? Se preferir a expressa, é só dizer\./);
  assert.match(c.diz('a outra'), /Não entendi\. O total do resumo é R\$ 74,80/);
  assert.deepEqual([...c.compra.sacola], [['bone/bege/U', 1]]);
  assert.match(c.diz('expressa'), /TOTAL \.+ R\$ 84,80/);
  assert.match(c.diz('pode'), /Entrega expressa \.+ R\$ 24,90\n.*TOTAL \.+ R\$ 84,80\n.*pedido PE-0001/);
});

test('alguém leva a última peça enquanto o outro decide', () => {
  const loja = new Loja(cadastro), ana = conversa(loja), bia = conversa(loja);
  for (const c of [ana, bia]) ate(c, 'camiseta verde P', 'só isso', '29010-000', 'econômica'); // só tem uma
  assert.match(ana.diz('pode embrulhar'), /pedido PE-0001/);
  assert.match(bia.diz('pode embrulhar'), /Enquanto a gente conversava, camiseta básica verde P acabou\. Tirei da sacola\.\nVendedor: A sacola ainda está vazia/);
  assert.equal(loja.pedidos().length, 1);
});

test('desistir depois do pedido devolve o estoque', () => {
  const c = noResumo();
  c.diz('sim');
  assert.equal(c.loja.estoque('bone/preto/U'), 6);
  assert.match(c.diz('desisti'), /Desfiz o pedido PE-0001, e o estoque voltou para a loja\. Nada foi cobrado\./);
  assert.equal(c.loja.estoque('bone/preto/U'), 7);
  assert.equal(c.loja.pedido('PE-0001').estado, 'desfeito');
});

test('nenhuma fala do vendedor é barrada pela trava, em nenhuma dessas conversas', () => {
  const falas = ['oi', 'quero uma blusa', 'a básica', 'rosa', 'preta', 'XG', 'M', 'quero sete', 'duas', 'e um moletom preto G', 'P', 'tem bermuda?', 'cáqui', 'GG', 'sim',
    'quanto custa o boné?', 'não', 'cupom natal25', 'cupom frete0', 'cupom xyz9', 'qual o frete?', '2901', '69005-010', 'expressa', 'quanto fica?', 'tira a bermuda',
    'só isso', 'talvez', 'sim, mas aceita cartão?', 'não', 'pode fechar', 'sim', 'oi', 'asdf', 'desisti', 'obrigado'];
  const c = conversa();
  for (const fala of falas) c.diz(fala);
  assert.deepEqual(c.barradas, []);
});
