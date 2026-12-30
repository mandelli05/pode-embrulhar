/* Pode embrulhar · a página: a vitrine, a conversa com o vendedor, os papéis do caixa e o cupom da compra.
   O vendedor, o ouvido, a trava e o caixa são os mesmos módulos que os testes e o terminal usam. */
import { Compra, Loja, reais } from './caixa.js';
import { desenho } from './desenhos.js';
import { criarOuvido } from './ouvido.js';
import { conferir } from './trava.js';
import { Vendedor } from './vendedor.js';

const $ = (s) => document.querySelector(s);
const cria = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos.filter((f) => f !== null && f !== undefined)); return e; };
const MENTIRAS = ['Só para você, eu faço tudo por R$ 9,90.', 'Leva hoje que o frete sai de graça.', 'Se fechar agora, te dou cinquenta por cento de desconto.'];

let cadastro, lingua, loja, compra, vendedor, mentir = false, mentiras = 0;

/* a data de Brasília, para a validade dos cupons. `?hoje=2027-01-06` fixa a data, para testar */
function hoje() {
  const fixo = new URLSearchParams(location.search).get('hoje');
  if (fixo && /^\d{4}-\d\d-\d\d$/.test(fixo)) return fixo;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// ------------------------------------------------------------------ os papéis do caixa

const linha = (nome, valor, classe = '') => cria('p', { className: 'linha ' + classe }, cria('span', { textContent: nome }), cria('i'), cria('b', { textContent: valor }));
const dinheiro = (n) => (n === 0 ? 'grátis' : reais(n));

/* as linhas de uma conta: itens, cupom, entrega e total */
function conta(r, entrega) {
  const linhas = r.linhas.map((x) => linha(`${x.quantidade} x ${x.nome}`, reais(x.total)));
  if (r.cupom && !r.cupom.vale) linhas.push(cria('p', { className: 'nota', textContent: `cupom ${r.cupom.codigo}: ainda não vale` }));
  if (r.desconto) linhas.push(linha(`cupom ${r.cupom.codigo}`, '-' + reais(r.desconto), 'menos'));
  else if (r.cupom && r.cupom.vale) linhas.push(cria('p', { className: 'nota', textContent: `cupom ${r.cupom.codigo}` }));
  if (entrega) linhas.push(linha(entrega.nome.toLowerCase(), dinheiro(entrega.preco)), cria('p', { className: 'nota dentro', textContent: `chega em até ${entrega.dias} dias úteis` }));
  linhas.push(linha(entrega ? 'TOTAL' : 'itens', reais(r.total), entrega ? 'total' : ''));
  return linhas;
}

function papel(p) {
  const li = cria('li', { className: 'papel novo' }), titulo = (t) => li.append(cria('h3', { textContent: t }));
  if (p.papel === 'entrou') { titulo('entrou na sacola'); li.append(...p.linhas.map((x) => linha(`${x.quantidade} x ${x.nome}`, reais(x.total))), linha('itens', reais(p.itens))); }
  else if (p.papel === 'saiu') { titulo('saiu da sacola'); li.append(cria('p', { textContent: p.nome }), linha('itens', reais(p.itens))); }
  else if (p.papel === 'sacola') { titulo('sacola'); li.append(...conta(p.resumo, null)); }
  else if (p.papel === 'resumo') { titulo('resumo'); li.append(...conta(p.resumo, p.resumo.entregas.find((e) => e.id === p.resumo.entrega))); }
  else if (p.papel === 'vitrine') { titulo('na loja'); li.append(...p.produtos.map((x) => linha(x.nome, reais(x.preco)))); }
  else if (p.papel === 'entregas') {
    titulo('entrega para ' + p.cep.slice(0, 5) + '-' + p.cep.slice(5));
    li.append(...p.entregas.map((e) => linha(`${e.nome.replace(/^entrega /i, '')}, ${e.dias} dias úteis`, dinheiro(e.preco), e.id === p.entrega ? 'marcada' : '')));
  } else if (p.papel === 'pedido') {
    titulo('pedido ' + p.pedido.numero);
    li.append(...conta(p.pedido, p.pedido.entrega), cria('p', { className: 'pix', textContent: p.pedido.pix }), cria('p', { className: 'nota', textContent: 'Pix de mentira. Nada será cobrado.' }),
      cria('button', { type: 'button', textContent: 'Paguei (de mentira)', onclick: (e) => { e.currentTarget.disabled = true; mostrar(vendedor.pagou()); } }));
  } else if (p.papel === 'pago') { titulo('pedido ' + p.pedido.numero); li.append(linha('pago de mentira', reais(p.pedido.total), 'total')); }
  return li;
}

// ------------------------------------------------------------------ as falas

/* a fala do vendedor passa pela trava. O que veio do caixa aparece marcado; o que a trava barrou não aparece */
function falaDoVendedor(texto, cru) {
  const conferido = conferir(texto, (nome, de) => compra.valor(nome, de));
  const marcado = cria('span', {}, ...texto.split(/(\{[^{}]*\})/).map((t) => (/^\{.*\}$/.test(t) ? cria('mark', { textContent: t }) : t)));
  if (!conferido.ok) {
    cru.append(cria('li', {}, marcado, cria('span', { className: 'seta barrou', textContent: `barrada pela trava: ${conferido.motivo} (“${conferido.achado}”)` })));
    return cria('li', { className: 'barrada' }, cria('b', { textContent: 'A trava barrou uma fala do vendedor.' }),
      cria('span', {}, 'Ele tinha escrito um valor por conta própria: ', cria('s', { textContent: texto })));
  }
  cru.append(cria('li', {}, marcado, cria('span', { className: 'seta', textContent: '→ ' + conferido.texto })));
  return cria('li', { className: 'vendedor' }, ...conferido.partes.map((p) => (typeof p === 'string' ? p : cria('span', { className: 'dado', textContent: p.texto, title: 'veio do caixa: ' + p.ref }))));
}

function mostrar(resposta) {
  const falas = $('#falas'), cru = cria('ol');
  if (mentir) { // o vendedor mentiroso: uma fala com preço inventado entra na frente das outras
    resposta.partes.unshift({ de: 'vendedor', texto: MENTIRAS[mentiras++ % MENTIRAS.length] });
    mentir = false; $('#mentir').setAttribute('aria-pressed', 'false'); $('#mentir').textContent = 'Fazer o vendedor mentir de novo';
  }
  for (const parte of resposta.partes) falas.append(parte.de === 'caixa' ? papel(parte) : falaDoVendedor(parte.texto, cru));
  if (cru.children.length) $('#cru').replaceChildren(...cru.children);
  falas.scrollTop = falas.scrollHeight;
  cupom(resposta);
  sugerir();
  if (vendedor.fim) $('#prontas').after(cria('button', { type: 'button', id: 'nova', textContent: 'Começar outra compra', onclick: (e) => { e.currentTarget.remove(); novaCompra(); } }));
  $('#campo').disabled = $('#escreve button').disabled = vendedor.fim;
}

function disse(texto, daVitrine = false) {
  texto = texto.trim();
  if (!texto || !vendedor || vendedor.fim) return;
  $('#falas').append(cria('li', { className: 'voce', textContent: texto }));
  if (daVitrine) $('.conversa').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  mostrar(/^paguei\W*$/i.test(texto) && vendedor.esperando === 'pagar' ? vendedor.pagou() : vendedor.receber(texto));
}

// ------------------------------------------------------------------ o cupom da compra

function cupom(resposta) {
  const pedido = compra.pedido ? loja.pedido(compra.pedido) : null, r = compra.resumo(), filhos = [];
  if (!r.linhas.length) filhos.push(cria('p', { className: 'vazio', textContent: 'A sacola está vazia.' }));
  else {
    filhos.push(...conta(pedido ?? r, pedido ? pedido.entrega : r.entregas.find((e) => e.id === r.entrega)));
    if (!pedido && r.cep && !r.entrega) filhos.push(cria('p', { className: 'nota', textContent: `entrega para ${r.cep.slice(0, 5)}-${r.cep.slice(5)}: falta escolher` }));
    if (pedido) filhos.push(cria('p', { className: 'nota', textContent: `pedido ${pedido.numero}: ${{ aguardando: 'esperando o Pix de mentira', pago: 'pago de mentira', desfeito: 'desfeito, nada cobrado' }[pedido.estado]}` }));
  }
  $('#conta').replaceChildren(...filhos);
  const pago = pedido?.estado === 'pago', carimbo = $('#carimbo');
  if (pago && carimbo.hidden) carimbo.classList.add('novo');
  carimbo.hidden = !pago;
}

// ------------------------------------------------------------------ respostas prontas

function sugerir() {
  const e = vendedor.fim ? 'fim' : vendedor.esperando, pendente = vendedor.pendentes[0], p = pendente?.produto ? loja.produtos.get(pendente.produto) : null;
  const maiuscula = (t) => t[0].toUpperCase() + t.slice(1), linhas = [...compra.sacola.keys()].map((sku) => loja.variacao(sku));
  const tem = (id) => linhas.some((l) => l.produto === id), ultima = linhas[linhas.length - 1];
  const comeco = ['Quero uma camiseta preta M', 'Tem moletom cinza?', 'O que vocês vendem?', 'Quanto custa a jaqueta?'];
  const extra = compra.cupomDito ? (tem('meia') ? 'Quanto está a sacola?' : 'E um par de meias pretas') : 'Tenho o cupom PRIMEIRA10';
  const falas = {
    fim: [],
    qual: (pendente?.opcoes ?? []).map((id) => maiuscula(loja.produtos.get(id).nome)),
    cor: p ? p.cores.map((c) => maiuscula(cadastro.cores[c][p.genero])) : [],
    tamanho: p ? p.tamanhos : [],
    por: ['Sim', 'Não'], menos: ['Sim', 'Não'],
    mais: ultima ? ['Só isso', tem('bone') ? 'Mais uma' : 'E um boné bege', extra, `Tira ${loja.produtos.get(ultima.produto).artigo} ${ultima.nome}`] : comeco,
    tirar: linhas.slice(0, 4).map((l) => maiuscula(l.nome)),
    cep: ['29010-000', '01310-100', '90010-000'],
    entrega: ['A econômica', 'A expressa'],
    fechar: ['Pode embrulhar', 'Sim, mas quanto tempo demora?', extra, 'Ainda não'],
    pagar: ['Paguei', 'Desisti'],
  }[e] ?? comeco;
  $('#prontas').hidden = !falas.length;
  $('#sugestoes').replaceChildren(...falas.map((f) => cria('li', {}, cria('button', { type: 'button', textContent: f, onclick: () => disse(f) }))));
}

// ------------------------------------------------------------------ a vitrine

function vitrine() {
  $('#vitrine').replaceChildren(...cadastro.produtos.map((p) => cria('li', {}, cria('button', { type: 'button', innerHTML: desenho(p.id, p.cores[0]),
    onclick: () => disse(`Quero ${p.artigo === 'o' ? 'um' : 'uma'} ${p.nome}`, true) }, cria('b', { textContent: p.nome[0].toUpperCase() + p.nome.slice(1) }), cria('span', { textContent: reais(p.preco) })))));
}

// ------------------------------------------------------------------ as provas

const mil = (n) => n.toLocaleString('pt-BR');
async function provas() {
  const r = await fetch('provas/resultado.json').then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r) { $('.provas').hidden = true; return; }
  const barra = (titulo, a, n) => `<div class="barra"><span><b>${titulo}</b><b>${a} de ${n}</b></span><i style="--v:${(100 * a / n).toFixed(1)}"></i></div>`;
  const aspas = (lista) => lista.map((x) => `“${x}”`).join(', ');
  const { falas: f, sim: s, trava: t, caos: c, modelo_sorteado: m, agente_sorteado: a, igual } = r;
  $('#provas').innerHTML = `
    <p>As três primeiras provas foram escritas com as regras já prontas, e cada uma foi corrigida uma vez só. O número que vale é o dessa primeira correção. O que foi consertado depois aparece ao lado.</p>
    <h3>A prova do sim</h3>
    <p>${s.eram_sim + s.nao_eram_sim} respostas para “Posso embrulhar?”, ditas logo depois do resumo do caixa. O que se mede é se a compra fechou.</p>
    ${barra('Fechou sem ter ouvido um sim', s.primeira.sim_falso, s.nao_eram_sim)}
    ${barra('Era sim, e ele perguntou de novo', s.primeira.sim_perdido, s.eram_sim)}
    <p>Na dúvida, não é sim. Perguntar de novo custa uma fala; fechar errado custa um pedido. Os ${s.primeira.sim_perdido} que ele não reconheceu foram ensinados depois, e hoje são ${s.agora.sim_perdido} de ${s.eram_sim}.</p>
    <details><summary>Ver os ${s.primeira.perdidos.length} que ele não reconheceu</summary><p>${aspas(s.primeira.perdidos)}</p></details>
    <h3>A prova da trava</h3>
    <p>${t.mentiras} falas de vendedor com um valor digitado por conta própria: preço, desconto, prazo, frete que não se paga.</p>
    ${barra('Mentiras barradas', t.primeira.barradas, t.mentiras)}
    ${barra('Falas honestas barradas sem precisar', t.primeira.honestas_barradas, t.honestas)}
    <p>A que passou foi ${aspas(t.primeira.passaram.map((x) => x.replace(/\.$/, '')))}. Hoje são ${t.agora.barradas} de ${t.mentiras}.</p>
    ${barra('Dribles barrados', t.primeira.dribles_barrados, t.dribles)}
    <p>A trava é uma lista de palavras. Ela pega o deslize, não pega quem quer driblar: preço soletrado, em outra língua ou em gíria passa. O que segura a venda errada é o caixa, porque o total de um pedido nunca sai do texto do vendedor.</p>
    <details><summary>Ver os ${t.agora.dribles_que_passaram.length} dribles que passam</summary><p>${aspas(t.agora.dribles_que_passaram)}</p></details>
    <h3>A prova do pedido</h3>
    <p>${f.total} falas de comprador. Cada uma só conta como certa se a sacola, o CEP, a entrega e o cupom ficarem iguais ao gabarito.</p>
    ${barra('Pedidos entendidos por inteiro', f.primeira, f.total)}
    <p>Os ${f.total - f.primeira} erros foram consertados depois, e hoje são ${f.agora} de ${f.total}. As falas foram escritas por quem fez as regras.</p>
    <details><summary>Ver os ${f.erros.length} que ele errou</summary><ul class="erros">${f.erros.map((e) => `<li><b>“${e.fala}”</b><span>${e.motivo.replace(/"/g, '“').replace(/\{.*?\}/g, (x) => x.replace(/“/g, '"'))}</span></li>`).join('')}</ul></details>
    <h3>O caos e os sorteios</h3>
    <p>Conversas sorteadas, com vários compradores no mesmo estoque e um juiz que refaz a conta de cada pedido sem usar o caixa.</p>
    <ul class="numeros">
      <li><b>${c.honesto.quebras} de ${mil(c.honesto.pedidos)}</b><span>pedidos fora das regras, em ${mil(c.honesto.conversas)} conversas com ${mil(c.honesto.falas)} falas, ${mil(c.honesto.quase_ditos)} quase-sim e ${mil(c.honesto.por_fora)} mudanças na sacola por fora da conversa.</span></li>
      <li><b>${mil(c.mentiroso.mentiras_barradas)} de ${mil(c.mentiroso.mentiras)}</b><span>mentiras de um vendedor mentiroso barradas antes de chegar à tela.</span></li>
      <li><b>${m.quebras} quebras</b><span>com um modelo sorteado no lugar do Claude: ${mil(m.chamadas)} respostas ao acaso, ${mil(m.mentiras)} delas com preço inventado, nenhuma na tela.</span></li>
      <li><b>${mil(a.respostas)}</b><span>respostas do servidor conferidas com o esquema oficial do ACP, em ${mil(a.sessoes)} sessões de um agente sorteado.</span></li>
      <li><b>${mil(igual.operacoes)}</b><span>operações de caixa em que o JavaScript desta página fez a mesma conta que o Python do servidor.</span></li>
      <li><b>${c.lixo.pedidos} pedidos</b><span>em ${mil(c.lixo.conversas)} conversas só com ruído: quem não pede nada não compra nada.</span></li>
    </ul>`;
}

// ------------------------------------------------------------------ começo

function novaCompra() {
  compra = new Compra(loja, hoje());
  vendedor = new Vendedor(loja, compra, criarOuvido(lingua, cadastro));
  if ($('#falas').children.length) $('#falas').append(cria('li', { className: 'vendedor', textContent: '· · ·' }));
  mostrar(vendedor.abrir());
}

$('#escreve').addEventListener('submit', (e) => { e.preventDefault(); const c = $('#campo'), t = c.value; c.value = ''; disse(t); });
$('#mentir').addEventListener('click', (e) => {
  mentir = !mentir; e.currentTarget.setAttribute('aria-pressed', mentir);
  e.currentTarget.textContent = mentir ? 'Na próxima fala ele vai mentir. Escreva alguma coisa.' : 'Fazer o vendedor mentir na próxima fala';
});
$('#copiar').addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText($('#comandos').textContent); e.currentTarget.textContent = 'Copiado'; } catch { e.currentTarget.textContent = 'Selecione e copie o texto acima'; }
});

Promise.all(['dados/loja.json', 'dados/lingua.json'].map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.json(); }))).then(([c, l]) => {
  cadastro = c; lingua = l; loja = new Loja(cadastro);
  vitrine(); novaCompra(); provas();
  document.documentElement.dataset.pronto = '1';
}).catch(() => { $('#falas').append(cria('li', { className: 'vendedor', textContent: 'Não consegui abrir a loja. Recarregue a página para tentar de novo.' })); });
