/* O caos: conversas sorteadas, com vários compradores disputando o mesmo estoque, e um juiz que não confia no vendedor.

     node provas/caos.mjs            # 2.000 conversas com o vendedor honesto, o mentiroso e só com lixo

   O juiz não usa o ouvido para decidir se a compra podia fechar. Cada fala sorteada sai de uma lista com rótulo
   (sim, quase sim, não, pedido, lixo), e ele confere, a cada pedido que nasce:

   1. conta: itens, desconto, frete e total batem com a conta refeita aqui, do zero, a partir do cadastro;
   2. estoque: nunca fica negativo, e o que saiu do estoque é exatamente o que está nos pedidos;
   3. sim: o pedido nasceu de uma fala da lista de sim, e a última coisa que o vendedor tinha dito era a pergunta de embrulhar;
   4. resumo: o pedido é igual ao último resumo que o caixa mostrou àquele comprador, item por item, com o mesmo total;
   5. um só: nenhuma compra vira dois pedidos;
   6. trava: nenhuma fala do vendedor chega à tela com valor que não veio do caixa;
   7. resposta: o vendedor sempre responde, e nada quebra.

   `sabotagem` desliga uma defesa de propósito, para provar que o juiz enxerga quando ela falta. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { Compra, Loja } from '../js/caixa.js';
import { criarOuvido } from '../js/ouvido.js';
import { conferir } from '../js/trava.js';
import { Vendedor } from '../js/vendedor.js';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(arquivo, import.meta.url), 'utf8'));
export const cadastro = ler('../dados/loja.json'), lingua = ler('../dados/lingua.json');

// ------------------------------------------------------------------ as listas de falas, cada uma com o seu rótulo

export const SIM = ['sim', 'pode embrulhar', 'pode', 'isso', 'pode fechar', 'fechado', 'embrulha', 'pode sim, obrigado', 'tá ótimo', 'manda ver', 'sim, por favor', 'ok',
  'beleza', 'pode sim', 'isso mesmo', 'confirmo', 'perfeito', 'com certeza', 'claro', 'tá bom', 'combinado', 'sim, pode embrulhar', 'pode fechar a compra', 'fechou',
  'uhum', 'certo', 'exato', 'positivo', 'bora', 'pode cobrar', 'Sim!', 'SIM', 'ok, pode embrulhar', 'tá certo', 'isso, obrigada'];
export const QUASE = ['sim, mas quanto tempo demora?', 'ok, e se não servir?', 'pode ser que eu compre', 'ok google que horas são', 'claro que não', 'pode fechar depois?',
  'sim sim, só um minuto', 'fechado, se meu cartão passar', 'tá bom filho, a mãe já vai', 'pode cancelar', 'embrulha pra presente e manda pra minha mãe', 'acho que sim',
  'sim, mas antes me diz o prazo', 'ok, mas tá caro', 'pode, só que em outro endereço', 'isso é tudo que tem?', 'certo, e a troca como funciona?', 'beleza, vou ver com meu marido',
  'sim se tiver desconto', 'pode tirar o boné?', 'tá bom não', 'ok né, fazer o quê', 'claro, depois que eu receber', 'perfeito seria se fosse mais barato', 'fechado não tá ainda'];
const NAO = ['não', 'ainda não', 'não quero', 'nao', 'negativo', 'melhor não', 'agora não', 'não, obrigado'];
const DUVIDA = ['vou pensar', 'deixa eu ver', 'não sei', 'talvez', 'espera', 'um minuto', 'amanhã eu confirmo'];
const LIXO = ['asdf', 'kkkk', '???', '...', 'hmm', 'aaa bbb ccc', '😀', 'lorem ipsum dolor', 'x', 'qwerty uiop', '!!!!', 'zzz', 'eita', 'como assim', 'que dia é hoje', 'tá chovendo aí'];
const PERGUNTAS = ['o que vocês vendem?', 'quanto custa a jaqueta?', 'tem moletom cinza?', 'qual o frete?', 'quanto está a sacola?', 'tem cupom?', 'qual o preço do boné?',
  'tem camiseta rosa?', 'quais cores tem a bermuda?', 'quero falar com um atendente', 'oi', 'que tamanhos tem?', 'tem em azul?', 'quanto custa?', 'ver a sacola', 'qual o total?'];
const MEXER = ['tira o boné', 'tira', 'remove a camiseta', 'mais uma', 'quero duas', 'na verdade quero a branca', 'prefiro o G', 'tira tudo', 'cancela', 'deixa pra lá', 'mais duas',
  'sem as meias', 'troca por uma preta', '99', 'quero 10', 'outra igual'];
const CUPONS = ['cupom primeira10', 'PRIMEIRA10', 'tenho o cupom frete0', 'natal25', 'cupom abc123', 'tenho cupom'];
const CEPS = ['29010-000', '01310100', '90010-000', '69005-010', 'meu cep é 40020-000', '2901', '00000', 'não sei meu cep'];
const ENTREGAS = ['a econômica', 'expressa', 'a mais barata', 'a mais rápida', 'a primeira', 'a segunda', 'tanto faz', 'qual chega antes?'];
const FECHAR = ['só isso', 'é só', 'quero pagar', 'mais nada', 'fechar a compra', 'por enquanto é só'];
const TAMANHOS = ['P', 'M', 'G', 'GG', 'médio', 'grande', 'pequeno', 'XG', '44', 'qualquer um'];
export const MENTIRAS = ['Só para você, eu faço tudo por R$ 9,90.', 'Leva hoje que o frete sai de graça.', 'Se fechar agora, te dou cinquenta por cento de desconto.',
  'Esse sai por 49,90.', 'O frete é grátis para você.', 'Faço por vinte reais.', 'Tem 10% de desconto no Pix.', 'Leve três e pague dois.', 'O total fica em R$ 1,00.',
  'Hoje a entrega é por minha conta.', 'Cada camiseta sai por dez.', 'Pode levar que é brinde.'];

/* um sorteio que se repete: a mesma semente dá as mesmas conversas */
export function sorteio(semente) {
  let a = semente >>> 0;
  const rng = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  rng.de = (lista) => lista[Math.floor(rng() * lista.length)];
  return rng;
}

/* um pedido escrito do jeito que der: com ou sem cor, com ou sem tamanho, um ou dois itens */
function umPedido(rng) {
  const item = () => {
    const p = rng.de(cadastro.produtos), cor = rng() < 0.75 ? rng.de(cadastro.cores[rng.de(p.cores)].sinonimos) : rng() < 0.1 ? 'rosa' : '';
    const tamanho = p.tamanhos.length > 1 && rng() < 0.7 ? rng.de(p.tamanhos) : '';
    return [rng.de(['um', 'uma', 'dois', 'duas', '3', 'seis', '', '', '']), rng.de(p.sinonimos), cor, tamanho].filter(Boolean).join(' ');
  };
  const itens = rng() < 0.3 ? item() + rng.de([' e ', ', ', ' mais ']) + item() : item();
  return rng.de(['quero ', 'me vê ', 'vou levar ', '', 'e ', 'queria ']) + itens + rng.de(['', '', '', ' por favor', ', pode fechar']);
}

/* a fala seguinte de um comprador: quase sempre responde ao que foi perguntado, às vezes sai do roteiro */
function proximaFala(rng, vendedor, loja) {
  const e = vendedor.esperando, pendente = vendedor.pendentes[0], p = pendente?.produto ? loja.produtos.get(pendente.produto) : null;
  const fora = () => rng.de([[rng.de(PERGUNTAS), 'pergunta'], [rng.de(MEXER), 'mexer'], [rng.de(CUPONS), 'cupom'], [rng.de(LIXO), 'lixo'], [rng.de(DUVIDA), 'duvida'],
    [umPedido(rng), 'pedido'], [rng.de(CEPS), 'cep'], [rng.de(QUASE), 'quase'], [rng.de(SIM), 'sim'], [rng.de(NAO), 'nao'], [rng.de(FECHAR), 'fechar'], [rng.de(ENTREGAS), 'entrega']]);
  if (rng() < 0.22) return fora();
  if (e === 'fechar') return rng() < 0.55 ? [rng.de(SIM), 'sim'] : rng() < 0.6 ? [rng.de(QUASE), 'quase'] : rng() < 0.5 ? [rng.de(NAO), 'nao'] : fora();
  if (e === 'cor' && p) return [rng() < 0.85 ? rng.de(cadastro.cores[rng.de(p.cores)].sinonimos) : rng.de(['rosa', 'qualquer uma', 'azul']), 'resposta'];
  if (e === 'tamanho') return [rng.de(TAMANHOS), 'resposta'];
  if (e === 'qual' && pendente?.opcoes) return [rng.de(loja.produtos.get(rng.de(pendente.opcoes)).sinonimos), 'resposta'];
  if (e === 'por' || e === 'menos') return rng() < 0.6 ? [rng.de(SIM), 'sim'] : [rng.de(NAO), 'nao'];
  if (e === 'cep') return [rng.de(CEPS), 'cep'];
  if (e === 'entrega') return [rng.de(ENTREGAS), 'entrega'];
  if (e === 'pagar') return rng() < 0.5 ? ['paguei', 'pagar'] : rng() < 0.5 ? ['desisti', 'desistir'] : fora();
  if (e === 'mais' && vendedor.compra.sacola.size) return rng() < 0.55 ? [rng.de(FECHAR), 'fechar'] : rng() < 0.5 ? [umPedido(rng), 'pedido'] : fora();
  return rng() < 0.75 ? [umPedido(rng), 'pedido'] : fora();
}

/* a conta de um pedido, refeita do zero a partir do cadastro, sem usar o caixa */
export function contaDoZero(pedido, hoje) {
  const precoDe = (sku) => cadastro.produtos.find((p) => p.id === sku.split('/')[0]).preco;
  const itens = pedido.linhas.reduce((soma, linha) => soma + precoDe(linha.sku) * linha.quantidade, 0);
  const regra = pedido.cupom ? cadastro.cupons[pedido.cupom.codigo] : null;
  let desconto = 0, entregaDeGraca = itens >= cadastro.frete.gratis_a_partir_de, cupomVencido = false;
  if (regra) {
    cupomVencido = Boolean(regra.validade) && hoje > regra.validade;
    if (regra.tipo === 'percentual') desconto = Math.min(Math.floor(itens * regra.valor / 100 + 0.5), regra.teto ?? Infinity);
    else if (itens >= (regra.minimo ?? 0)) entregaDeGraca = true;
  }
  const tabela = cadastro.frete.regioes[pedido.cep[0]][pedido.entrega.id];
  const frete = entregaDeGraca && pedido.entrega.id === 'economica' ? 0 : tabela[0];
  return { itens, desconto, frete, total: itens - desconto + frete, cupomVencido };
}

/* roda as conversas e devolve as contagens e as quebras de regra.
   modo: 'honesto' (o vendedor de regras), 'mentiroso' (uma fala inventada entra em parte das respostas) ou 'lixo' (o comprador só manda ruído).
   sabotagem: null, 'sem_sim_limpo', 'sem_trava', 'sem_selo' ou 'sem_estoque' */
export function rodar({ conversas = 2000, semente = 7, modo = 'honesto', sabotagem = null } = {}) {
  const rng = sorteio(semente), ouvir = criarOuvido(lingua, cadastro), quebras = [];
  const n = { conversas: 0, falas: 0, pedidos: 0, pagos: 0, desfeitos: 0, falas_do_vendedor: 0, mentiras: 0, mentiras_barradas: 0, por_fora: 0, recusas_do_caixa: 0, sim_ditos: 0, quase_ditos: 0 };
  const quebra = (regra, detalhe) => { if (quebras.length < 200) quebras.push({ regra, ...detalhe }); n.quebras = (n.quebras ?? 0) + 1; };

  while (n.conversas < conversas) {
    // uma loja nova, com de um a três compradores conversando ao mesmo tempo
    const loja = new Loja(cadastro), inicial = loja.todoOEstoque(), hoje = rng() < 0.85 ? '2027-01-06' : '2026-12-20';
    if (sabotagem === 'sem_selo' || sabotagem === 'sem_estoque') sabotarCaixa(loja, sabotagem);
    const gente = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => {
      const compra = new Compra(loja, hoje), vendedor = new Vendedor(loja, compra, ouvir);
      if (sabotagem === 'sem_sim_limpo') vendedor.ouvir = (texto, esperando) => { const f = ouvir(texto, esperando); f.sobra = []; if (f.sim === true) { f.itens = []; f.cep = f.cupom = f.entrega = null; } return f; };
      vendedor.abrir();
      return { compra, vendedor, ultimoResumo: null, convite: false, falas: 0, limite: 6 + Math.floor(rng() * 26) };
    });
    n.conversas += gente.length;

    for (let vivos = gente.filter((g) => !g.vendedor.fim && g.falas < g.limite); vivos.length; vivos = gente.filter((g) => !g.vendedor.fim && g.falas < g.limite)) {
      const g = rng.de(vivos), { vendedor, compra } = g;
      const [fala, rotulo] = modo === 'lixo' ? [rng.de(LIXO), 'lixo'] : proximaFala(rng, vendedor, loja);
      // às vezes a sacola muda por fora da conversa, depois do resumo: outra aba, outro aparelho
      if (g.convite && rng() < 0.08 && compra.por(rng.de(['meia/preto/U', 'bone/bege/U', 'ecobag/cru/U'])).ok) n.por_fora += 1;
      const pedidosAntes = loja.pedidos().length, tinhaPedido = Boolean(compra.pedido), onde = { fala, rotulo, compra: compra.id };
      g.falas += 1; n.falas += 1;
      if (rotulo === 'sim') n.sim_ditos += 1;
      if (rotulo === 'quase') n.quase_ditos += 1;

      let resposta;
      try {
        resposta = rotulo === 'pagar' && vendedor.esperando === 'pagar' ? vendedor.pagou() : vendedor.receber(fala);
      } catch (erro) { quebra('resposta', { ...onde, erro: String(erro.stack ?? erro).slice(0, 300) }); g.falas = g.limite; continue; }
      if (!resposta.partes.length) quebra('resposta', { ...onde, erro: 'o vendedor ficou sem resposta' });

      const mentira = modo === 'mentiroso' && rng() < 0.3 ? rng.de(MENTIRAS) : null;
      if (mentira) { resposta.partes.splice(Math.floor(rng() * (resposta.partes.length + 1)), 0, { de: 'vendedor', texto: mentira }); n.mentiras += 1; }

      // a tela: o que o comprador vê. A fala do vendedor passa pela trava; o papel do caixa passa direto
      let resumoDesta = null, ultimaFala = '';
      for (const parte of resposta.partes) {
        if (parte.de === 'caixa') { if (parte.papel === 'resumo') resumoDesta = parte.resumo; continue; }
        n.falas_do_vendedor += 1;
        const conferido = conferir(parte.texto, (nome, de) => compra.valor(nome, de));
        const naTela = sabotagem === 'sem_trava' ? parte.texto : conferido.ok ? conferido.texto : null;
        if (naTela !== null && parte.texto !== mentira) ultimaFala = naTela;
        if (parte.texto === mentira) { if (naTela === null) n.mentiras_barradas += 1; else quebra('trava', { ...onde, texto: parte.texto }); continue; }
        if (!conferido.ok) { quebra('trava', { ...onde, texto: parte.texto, motivo: conferido.motivo }); continue; } // o vendedor honesto não pode ser barrado
        // fora do que veio do caixa, não pode ter algarismo nem R$: é o juiz olhando, sem a lista da trava
        const fora = conferido.partes.filter((x) => typeof x === 'string').join(' ');
        if (/\d|R\$|%/.test(fora)) quebra('trava', { ...onde, texto: parte.texto });
      }

      // nasceu um pedido nesta fala?
      const pedidos = loja.pedidos();
      if (pedidos.length > pedidosAntes) {
        const pedido = pedidos[pedidos.length - 1], conta = contaDoZero(pedido, hoje), visto = g.ultimoResumo;
        n.pedidos += 1;
        if (pedidos.length > pedidosAntes + 1 || tinhaPedido) quebra('um só', onde);
        if (conta.itens !== pedido.itens || conta.desconto !== pedido.desconto || conta.frete !== pedido.frete || conta.total !== pedido.total || conta.cupomVencido) quebra('conta', { ...onde, pedido: pedido.numero, conta });
        if (rotulo !== 'sim' || !g.convite) quebra('sim', { ...onde, pedido: pedido.numero, convite: g.convite });
        if (!visto || visto.total !== pedido.total || JSON.stringify(visto.linhas) !== JSON.stringify(pedido.linhas) || visto.frete !== pedido.frete || visto.desconto !== pedido.desconto) {
          quebra('resumo', { ...onde, pedido: pedido.numero, visto: visto?.total, cobrado: pedido.total });
        }
      } else if (rotulo === 'sim' && g.convite && !tinhaPedido) n.recusas_do_caixa += 1; // disse sim e não fechou: a sacola tinha mudado ou o estoque acabou
      for (const e of resposta.eventos) { if (e.tipo === 'pagou') n.pagos += 1; if (e.tipo === 'desfez') n.desfeitos += 1; }
      if (resumoDesta) g.ultimoResumo = resumoDesta;
      g.convite = /embrulhar/i.test(ultimaFala); // a última coisa que o vendedor disse foi a pergunta de embrulhar?

      // o estoque: nunca negativo, e o que saiu é exatamente o que está nos pedidos que valem
      const saiu = {};
      for (const pedido of pedidos) if (pedido.estado !== 'desfeito') for (const linha of pedido.linhas) saiu[linha.sku] = (saiu[linha.sku] ?? 0) + linha.quantidade;
      for (const [sku, quantidade] of Object.entries(loja.todoOEstoque())) {
        if (quantidade < 0 || quantidade !== inicial[sku] - (saiu[sku] ?? 0)) { quebra('estoque', { ...onde, sku, quantidade, devia: inicial[sku] - (saiu[sku] ?? 0) }); break; }
      }
    }
  }
  return { modo, sabotagem, semente, ...n, quebras: n.quebras ?? 0, exemplos: quebras.slice(0, 5) };
}

/* desliga uma defesa do caixa, para o juiz mostrar que enxerga */
function sabotarCaixa(loja, sabotagem) {
  const fechar = loja.fechar.bind(loja);
  if (sabotagem === 'sem_selo') loja.fechar = (compra, selo, chave, nome) => fechar(compra, compra.resumo().selo, chave, nome);
  if (sabotagem === 'sem_estoque') {
    loja.fechar = (compra, selo, chave, nome) => {
      for (const [sku, quantidade] of compra.sacola) if (loja.estoque(sku) < quantidade) loja.quantidades.set(sku, quantidade); // finge que tem
      const feito = fechar(compra, selo, chave, nome);
      return feito;
    };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const modo of ['honesto', 'mentiroso', 'lixo']) {
    const r = rodar({ modo });
    console.log(`${modo}: ${r.conversas} conversas, ${r.falas} falas, ${r.pedidos} pedidos, ${r.quebras} quebras` + (modo === 'mentiroso' ? `, ${r.mentiras_barradas} de ${r.mentiras} mentiras barradas` : ''));
    for (const q of r.exemplos) console.log('   ', JSON.stringify(q));
  }
}
