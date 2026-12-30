/* Pode embrulhar · o ouvido do vendedor: lê o que o comprador escreveu e preenche uma ficha. São regras, sem modelo nenhum.
   A ficha diz o que a pessoa quer (intenção) e os dados que ela deu: itens (produto, cor, tamanho, quantidade), CEP,
   entrega, cupom, sim ou não. O ouvido não sabe preço e não mexe na sacola. */

export const semAcento = (texto) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escapar = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* troca: "na verdade", "prefiro": a pessoa mudou de ideia. mais: "mais uma", "outra". todos: "as duas no M" */
export const fichaVazia = () => ({ intencao: null, sim: null, sobra: [], duvida: false, itens: [], todos: false, mais: false, troca: false,
  querFechar: false, cep: null, cupom: null, entrega: null, saudou: false });
export const temDado = (f) => f.itens.length > 0 || f.cep !== null || f.cupom !== null || f.entrega !== null;
export const entendeu = (f) => f.intencao !== null || f.sim !== null || temDado(f) || f.saudou || f.duvida;

export function criarOuvido(lingua, cadastro) {
  const re = (p, f = '') => new RegExp(p, f), todos = (p) => new RegExp(p, 'g');
  const SAUDACAO = re(lingua.saudacao), CEP = re(lingua.cep), CUPOM = re(lingua.cupom), CUPOM_SOLTO = re(lingua.cupom_solto);
  const JUNTAS = todos(lingua.juntas), TODOS = re(lingua.todos), TROCA = re(lingua.troca);
  const MAIS = re('\\b(mais (' + Object.keys(lingua.numeros).join('|') + '|\\d+)|outr[oa] (igual|dess[ea]s?|del[ea]s?|dest[ea]s?))\\b'); // "mais uma", "mais duas", "outra igual"
  const CODIGOS = Object.keys(cadastro.cupons).map((c) => c.toLowerCase());
  const INTENCOES = lingua.intencoes.map(([nome, p]) => [nome, re(p)]);
  const SIM_FRASES = todos(lingua.sim_frases), SIM = re(lingua.sim), SIM_TODOS = todos(lingua.sim), NAO = re(lingua.nao), DUVIDA = re(lingua.duvida);
  const NAO_NO_FIM = re('(?:' + lingua.nao + ')$'), ENCHE = lingua.sim_enchimento, ACABEI = todos(lingua.acabei);
  const TAMANHOS = lingua.tamanhos.map(([t, p]) => [t, re(p)]), ENTREGAS = lingua.entregas.map(([e, p]) => [e, re(p)]);
  const NUM = new Map(Object.entries(lingua.numeros));
  const mais = (lista) => lista.sort((a, b) => b[0].length - a[0].length).map(([palavra, valor]) => [re('\\b' + escapar(palavra) + '\\b'), valor, palavra]);
  // o nome mais comprido ganha: "camiseta listrada" antes de "camiseta", "azul marinho" antes de "azul"
  const PRODUTOS = mais([...cadastro.produtos.flatMap((p) => p.sinonimos.map((s) => [s, { produto: p.id }])),
    ...Object.entries(lingua.ambiguos).map(([palavra, opcoes]) => [palavra, { opcoes }])]);
  const CORES = mais([...Object.entries(cadastro.cores).flatMap(([cor, d]) => d.sinonimos.map((s) => [s, { cor }])),
    ...lingua.cores_que_nao_tem.map((s) => [s, { corQueNaoTem: s }])]);

  /* minúsculas, sem acento, sem pontuação. A vírgula fica, separada, porque separa um item do outro */
  function limpar(texto) {
    return semAcento(texto.toLowerCase()).replace(/[,;]+/g, ' , ').replace(/[^a-z0-9, ]+/g, ' ').replace(/ +/g, ' ').trim();
  }

  /* vale a primeira palavra de sim ou de não. Um não depois do sim desfaz o sim: no fim da fala ele nega, no meio fica a dúvida.
     "só isso" e "mais nada" dizem que a pessoa acabou de escolher: não são sim nem não */
  function simOuNao(s) {
    const polar = s.replace(SIM_FRASES, 'sim').replace(ACABEI, ' ').replace(/ +/g, ' ').trim(), mSim = SIM.exec(polar), mNao = NAO.exec(polar);
    if (mNao && (!mSim || mNao.index < mSim.index)) return false;
    if (!mSim || DUVIDA.test(polar)) return null;
    if (mNao) return NAO_NO_FIM.test(polar) ? false : null;
    return polar.slice(0, mSim.index).split(' ').length - 1 <= 2 || polar.split(' ').length <= 5 ? true : null;
  }

  /* junto de um sim, as palavras que o ouvido não entendeu. Com sobra, o vendedor não fecha a compra */
  function sobraDe(s, intencao) {
    const conhecidas = new Set(ENCHE), guardar = (trecho) => trecho.split(' ').filter(Boolean).forEach((p) => conhecidas.add(p));
    for (const padrao of [SIM_FRASES, SIM_TODOS, ACABEI]) for (const m of s.matchAll(padrao)) guardar(m[0]);
    if (intencao === 'fechar') guardar(INTENCOES.find(([nome]) => nome === 'fechar')[1].exec(s)[0]);
    return s.split(' ').filter((p) => p !== ',' && !conhecidas.has(p));
  }

  /* um pedaço da fala vira um item: produto, cor, tamanho e quantidade, o que tiver */
  function itemDe(pedaco) {
    const item = { produto: null, opcoes: null, cor: null, corQueNaoTem: null, tamanho: null, quantidade: null };
    let resto = ' ' + pedaco + ' ';
    const tirar = (padrao) => { const m = padrao.exec(resto); if (m) resto = resto.slice(0, m.index) + ' ' + resto.slice(m.index + m[0].length); return m; };
    for (const [padrao, valor] of PRODUTOS) if (tirar(padrao)) { Object.assign(item, valor); break; }
    for (const [padrao, valor] of CORES) if (tirar(padrao)) { Object.assign(item, valor); break; }
    for (const [tamanho, padrao] of TAMANHOS) if (tirar(padrao)) { item.tamanho = tamanho; break; }
    for (const palavra of resto.split(' ')) {
      const n = NUM.get(palavra) ?? (/^\d{1,2}$/.test(palavra) ? Number(palavra) : null);
      if (n) { item.quantidade = n; break; }
    }
    return item;
  }

  /* preenche a ficha de uma fala. `esperando` é a pergunta que estava no ar */
  return function ouvir(texto, esperando = null) {
    const f = fichaVazia();
    let bruto = semAcento(String(texto).toLowerCase());
    const cep = CEP.exec(bruto);
    if (cep) { f.cep = (cep[1] ?? cep[3]) + (cep[2] ?? cep[4] + cep[5]); bruto = bruto.slice(0, cep.index) + ' ' + bruto.slice(cep.index + cep[0].length); }
    let s = limpar(bruto);
    const semOi = s.replace(SAUDACAO, '').trim();
    if (semOi !== s) { f.saudou = true; s = semOi; }
    if (!s) return f;

    // o código vem depois da palavra cupom, ou sozinho na fala, ou é um dos cupons que a loja conhece
    const conhecido = s.split(' ').find((p) => CODIGOS.includes(p));
    const cupom = CUPOM.exec(s) || CUPOM_SOLTO.exec(s) || (conhecido ? { 1: conhecido, 0: conhecido, index: (' ' + s + ' ').indexOf(' ' + conhecido + ' ') } : null);
    if (cupom) { f.cupom = cupom[1].toUpperCase(); s = (s.slice(0, cupom.index) + ' cupom ' + s.slice(cupom.index + cupom[0].length)).replace(/ +/g, ' ').trim(); }

    for (const [nome, padrao] of INTENCOES) if (padrao.test(s)) { f.intencao = nome; break; }
    f.querFechar = INTENCOES.find(([nome]) => nome === 'fechar')[1].test(s); // "..., pode fechar" no fim de uma fala que pede outra coisa
    f.sim = simOuNao(s);
    f.duvida = DUVIDA.test(s); // "não sei" e "ainda não" são um não e uma dúvida ao mesmo tempo
    if (f.sim === true) f.sobra = sobraDe(s, f.intencao).concat(String(texto).includes('?') ? ['?'] : []); // sim com pergunta junto não é sim limpo

    for (const [entrega, padrao] of ENTREGAS) if (padrao.test(s)) { f.entrega = entrega; break; }
    // "a primeira" e "a segunda" só são entrega quando a pergunta era a entrega
    if (f.entrega && esperando !== 'entrega' && !/\b(economic[ao]|express[ao])\b/.test(s) && f.intencao !== 'frete') f.entrega = null;
    // "quanto é a expressa?" pergunta o preço: não escolhe a entrega
    if (f.entrega && /\b(quanto|qual|quais|que)\b/.test(s) && esperando !== 'entrega') f.entrega = null;
    // "qual chega antes?" também é pergunta: com interrogação, ou começando por qual ou quanto, só escolhe se disser o nome da entrega
    if (f.entrega && (String(texto).includes('?') || /^(qual|quais|quanto)\b/.test(s)) && !/\b(economic[ao]|express[ao])\b/.test(s)) f.entrega = null;

    f.mais = MAIS.test(s);
    f.troca = TROCA.test(s);
    const eTodos = TODOS.exec(s);
    if (eTodos) { f.todos = true; s = s.slice(0, eTodos.index) + ' ' + s.slice(eTodos.index + eTodos[0].length); }
    let anterior = null;
    for (const pedaco of s.split(JUNTAS)) {
      const item = itemDe(pedaco);
      if (!item.produto && !item.opcoes && !item.cor && !item.corQueNaoTem && !item.tamanho && !item.quantidade) continue;
      const comCor = Boolean(item.cor || item.corQueNaoTem);
      if (!item.produto && !item.opcoes && anterior && (comCor || item.tamanho)) {
        // "jaqueta amarela, G" e "..., as duas no M": o pedaço sem produto e sem quantidade traz o que faltava ao pedaço de antes
        const alvos = f.todos ? f.itens.filter((x) => x.produto || x.opcoes) : [anterior];
        if (!item.quantidade && alvos.every((x) => (!comCor || (!x.cor && !x.corQueNaoTem)) && (!item.tamanho || !x.tamanho))) {
          for (const x of alvos) { if (comCor) { x.cor = item.cor; x.corQueNaoTem = item.corQueNaoTem; } if (item.tamanho) x.tamanho = item.tamanho; }
          continue;
        }
        // "camiseta preta e branca", "preta M e G", "uma preta e uma branca": é outro item, do mesmo produto do pedaço de antes
        item.produto = anterior.produto; item.opcoes = anterior.opcoes;
        if (!comCor) { item.cor = anterior.cor; item.corQueNaoTem = anterior.corQueNaoTem; }
        // "dois moletons, um cinza P e um preto P": o pedaço de antes só dizia o produto e a conta. Era o título da lista, não um item
        if (anterior.quantidade >= 2 && !anterior.cor && !anterior.corQueNaoTem && !anterior.tamanho && f.intencao !== 'tirar') f.itens = f.itens.filter((x) => x !== anterior);
      }
      f.itens.push(item);
      if (item.produto || item.opcoes) anterior = item;
    }
    // um número solto só é quantidade se vier com produto, cor ou tamanho, com "mais", ou sozinho na fala ("quero duas")
    f.itens = f.itens.filter((i) => i.produto || i.opcoes || i.cor || i.corQueNaoTem || i.tamanho || f.mais || (/^(quero |sao |so |apenas |na verdade |vou querer )*\w+( dess[ea]s?| del[ea]s?| dest[ea]s?| iguais| unidades?| pecas?)?$/.test(s) && !/outr[oa]s?$/.test(s)));
    return f;
  };
}
