/* Pode embrulhar · o vendedor: conduz a conversa da compra. Pergunta o que falta, põe na sacola, pede o CEP e fecha.
   Ele não sabe preço. Quando precisa de um número, escreve uma referência ({total}, {preco:moletom}) e o caixa preenche.
   E só fecha a compra depois de o caixa mostrar o resumo e o comprador dar um sim limpo.

   Cada resposta é uma lista de partes: { de: 'vendedor', texto } ou { de: 'caixa', papel, ... }, o papelzinho que o caixa imprime. */
import { entendeu, temDado } from './ouvido.js';

const juntar = (itens, liga = ' e ') => (itens.length <= 1 ? itens.join('') : itens.slice(0, -1).join(', ') + liga + itens[itens.length - 1]);
const maiuscula = (t) => t.slice(0, 1).toUpperCase() + t.slice(1);

export class Vendedor {
  constructor(loja, compra, ouvir) {
    Object.assign(this, { loja, compra, ouvir, cadastro: loja.cadastro,
      esperando: null, // qual, cor, tamanho, menos, por, mais, tirar, cep, entrega, fechar, pagar
      convidou: false, // esta resposta terminou perguntando se pode embrulhar
      pendentes: [], // itens que ainda faltam cor ou tamanho
      ultima: null, // a última linha em que mexeu na sacola
      fechando: false, // o comprador já disse que é só isso
      seloVisto: null, // o selo do último resumo que o caixa mostrou
      confirmacoes: 0, tropecos: 0, quaseSim: false, fim: false });
  }

  // ------------------------------------------------------------------ entradas

  abrir() {
    return this.resposta().diz('Oi! Aqui a compra inteira acontece na conversa. O que você quer levar?').r;
  }

  /* uma fala do comprador */
  receber(texto) {
    const r = this.resposta(), f = this.ouvir(texto, this.esperando);
    r.r.ficha = f;
    this.convidou = false;
    this.temNumero = /\d/.test(String(texto));
    if (this.fim) { r.diz('Essa compra já terminou. Para comprar de novo, comece outra conversa.'); return r.r; }
    // "sim, mas...": veio mais coisa junto do sim. Na dúvida, não é sim: os dados da fala ainda valem, o sim não
    this.quaseSim = this.esperando === 'fechar' && f.sim === true && (f.sobra.length > 0 || temDado(f));
    if (this.quaseSim) f.sim = null;
    this.serviu = entendeu(f) || this.quaseSim;
    if (this.serviu) this.decidir(f, r); else this.tropeco(r);
    if (this.serviu) this.tropecos = 0;
    // enquanto a compra espera o sim, toda resposta termina com a pergunta de fechar: um "ok" solto nunca responde a outra coisa
    if (this.esperando === 'fechar' && !this.convidou) r.pergunta('fechar', 'O total do resumo é {total}. Posso embrulhar assim?');
    return r.r;
  }

  /* o botão "Paguei". O pagamento é de mentira */
  pagou() {
    const r = this.resposta();
    if (this.esperando !== 'pagar') { r.diz('Não tem pedido esperando pagamento.'); return r.r; }
    const feito = this.loja.pagar(this.compra.pedido);
    r.caixa('pago', { pedido: feito.pedido });
    r.diz('Pagamento de mentira recebido. O pedido {pedido} chega em até {dias}. Obrigado pela compra!');
    r.r.eventos.push({ tipo: 'pagou', pedido: feito.pedido });
    this.esperando = null; this.fim = true; r.r.fim = true;
    return r.r;
  }

  resposta() {
    const r = { partes: [], eventos: [], fim: false, ficha: null }, eu = this;
    return { r,
      diz(texto) { r.partes.push({ de: 'vendedor', texto }); return this; },
      caixa(papel, dados) { r.partes.push({ de: 'caixa', papel, ...dados }); return this; },
      pergunta(oQue, texto) { r.partes.push({ de: 'vendedor', texto }); eu.esperando = oQue; if (oQue === 'fechar') eu.convidou = true; return this; } };
  }

  // ------------------------------------------------------------------ a decisão de cada fala

  decidir(f, r) {
    const i = f.intencao;
    if (this.esperando === 'pagar') return this.noPagamento(f, r);
    if (this.semResposta(f, r)) return undefined;
    const e = this.esperando;
    if (i === 'pessoa') return r.diz('Esta é uma loja de exemplo, sem atendente por trás. Mas por aqui eu resolvo: é só pedir.');
    if (i === 'esvaziar' || (i === 'desistir' && !f.itens.length)) return this.esvaziar(r);
    if (i === 'tirar' || i === 'desistir' || e === 'tirar') { if (f.itens.length || e !== 'tirar') return this.tirar(f, r); }
    if (i === 'vitrine') return this.vitrine(r);
    if (i === 'preco' && !f.cep) return this.preco(f, r);
    if (i === 'tem' && f.itens.length && !f.cupom) return this.tem(f, r);

    // os dados da fala entram primeiro: cupom, CEP, entrega e itens
    let mexeu = false, falou = false, novoCep = false;
    if (f.cupom) { mexeu = this.cupom(f.cupom, r); falou = true; }
    else if (i === 'cupom') { this.sobreCupom(r); return this.retomar(r, false); }
    if (f.cep) {
      if (this.compra.cep(f.cep).ok) { mexeu = true; novoCep = true; }
      else { r.diz('Esse CEP não parece certo. Pode mandar de novo, completo?'); this.esperando = 'cep'; return undefined; }
    } else if (e === 'cep' && !f.itens.length && !f.cupom && i !== 'fechar' && f.sim === null && !f.duvida) {
      r.diz('Não achei um CEP aí. Confere os números e manda de novo?'); return this.tropeco(r, true);
    }
    if (f.entrega && this.compra.cepDito) { this.compra.entrega(f.entrega); mexeu = true; }
    const soNumero = f.itens.length === 1 && !f.mais && Object.entries(f.itens[0]).every(([campo, v]) => v === null || campo === 'quantidade');
    if (soNumero && (e === 'tamanho' || e === 'cor') && this.pendentes.length) { // "44" para "qual tamanho?" não é quantidade
      r.diz(e === 'tamanho' ? 'Aqui o tamanho vai por letra.' : 'Não entendi a cor.');
      return this.andar(r);
    }
    if (f.itens.length && e !== 'por' && e !== 'menos') { this.novosItens(f); mexeu = true; }

    if (i === 'ver_sacola' && !mexeu && !f.querFechar) return this.sacola(r); // "pode fechar a conta" é fechar, não é ver a sacola
    if (i === 'frete' && !f.cep && !this.compra.cepDito) return r.pergunta('cep', 'Me diz o CEP da entrega que o caixa calcula.');
    if (i === 'frete' && !f.entrega && !mexeu && this.compra.entregaDita && (this.fechando || e === 'fechar')) { // perguntou do frete com a entrega já escolhida
      this.entregas(r);
      const outra = this.compra.entregaDita === 'economica' ? 'expressa' : 'econômica';
      return r.pergunta('fechar', `No resumo está a ${this.compra.entregaDita === 'economica' ? 'econômica' : 'expressa'}. Posso embrulhar assim? Se preferir a ${outra}, é só dizer.`);
    }
    if (i === 'frete' && !f.entrega && !this.fechando) { this.entregas(r); return r.diz('Quando quiser fechar, é só escolher uma das duas.'); }
    if (i === 'frete' && !f.entrega && e === 'entrega' && !mexeu) { this.entregas(r); return r.pergunta('entrega', 'O prazo e o valor de cada uma estão no papel do caixa. Qual você prefere?'); }
    if (e === 'cep' && f.sim === false && !f.duvida && !mexeu) return r.diz('Sem o CEP, o caixa não consegue calcular a entrega. Quando quiser continuar, é só mandar.');
    if (i === 'despedida' && !mexeu && e !== 'fechar') return r.diz(this.compra.sacola.size ? 'Até mais! A sacola fica aqui enquanto a página estiver aberta.' : 'Até mais!');

    if (e === 'por' || e === 'menos') return this.respostaDaOferta(f, r);
    if (f.querFechar) this.fechando = true;
    if (this.pendentes.length) return this.andar(r);
    if (e === 'fechar') return this.naConfirmacao(f, r, mexeu);
    if (f.duvida && !mexeu && !f.querFechar) return r.diz('Sem pressa. A sacola fica aqui.'); // "não sei", "ainda não", "vou pensar"
    if (i === 'fechar' || f.querFechar || (e === 'mais' && f.sim === false && !mexeu)) { this.fechando = true; return this.fechamento(r); }
    if (e === 'mais' && f.sim === true && !mexeu) return r.diz('O que mais?');
    if (mexeu || falou) return this.retomar(r, mexeu, novoCep);
    if (f.saudou && i === null && f.sim === null) return r.diz('Oi! O que você quer levar?');
    if (i === 'comprar') return r.diz('Claro. O que você quer levar? Se quiser, eu mostro o que tem na loja.');
    return this.tropeco(r);
  }

  /* a pergunta no ar era sobre um item (qual produto, que cor, que tamanho, se é para pôr na sacola) e a fala não respondeu.
     Oferta que ninguém aceitou sai da fila em silêncio. Item pedido que a pessoa recusou, ou deixou sem resposta duas vezes
     na hora de fechar, sai com aviso. Devolve true quando a fala já foi respondida aqui */
  semResposta(f, r) {
    const e = this.esperando, item = this.pendentes[0], i = f.intencao;
    if (!item || !['qual', 'cor', 'tamanho', 'por', 'menos'].includes(e) || f.itens.length) return false;
    const simOuNao = e === 'por' || e === 'menos'; // a pergunta era "quer que eu coloque?" ou "quer levar o que tem?"
    if (simOuNao && f.sim === true) return false;
    const recusou = (f.sim === false && !f.duvida) || i === 'desistir' || i === 'tirar', fechar = f.querFechar || i === 'fechar';
    const oferta = item.oferta || !item.produto; // veio de uma pergunta ("tem?", "quanto custa?") ou nem produto tem
    const outroAssunto = (i !== null && i !== 'preco' && i !== 'tem') || f.cep !== null || f.cupom !== null || f.entrega !== null || f.duvida || f.saudou;
    if (!recusou && fechar && !oferta && !simOuNao && !item.insistiu) { // "só isso", com um item pedido pela metade: insiste uma vez
      item.insistiu = true;
      r.diz('Antes de fechar, falta um detalhe.');
      this.andar(r);
      return true;
    }
    if (!recusou && !fechar && !(outroAssunto && (oferta || simOuNao))) return false;
    this.pendentes.shift();
    if (!item.produto) this.pendentes = this.pendentes.filter((p) => p.produto);
    const p = item.produto ? this.loja.produtos.get(item.produto) : null, nome = p ? `${p.artigo} ${p.nome} ` : '';
    if (recusou) r.diz(simOuNao ? 'Tudo bem, não coloquei.' : `Tudo bem, deixei ${nome}de fora.`);
    else if (!oferta) r.diz(`Deixei ${nome}de fora.`);
    this.esperando = this.pendentes.length ? null : 'mais';
    if (!recusou) return false; // a fala segue: fechar, CEP, cupom, outra pergunta
    if (this.pendentes.length) this.andar(r); else r.pergunta('mais', this.compra.sacola.size ? 'Mais alguma coisa?' : 'O que você quer levar?');
    return true;
  }

  /* o que ainda falta saber de um item para ele ir para a sacola: 'qual', 'cor', 'tamanho', ou null */
  falta(item) {
    if (!item.produto) return 'qual';
    const p = this.loja.produtos.get(item.produto);
    if (item.corQueNaoTem || (item.cor ? !p.cores.includes(item.cor) : p.cores.length > 1)) return 'cor';
    return p.tamanhos.length > 1 && !p.tamanhos.includes(item.tamanho) ? 'tamanho' : null;
  }

  /* a fala já foi respondida: volta para a pergunta que estava no ar, para o fechamento ou para "mais alguma coisa?" */
  seguir(r) {
    if (this.pendentes.length) return this.andar(r);
    if (this.fechando) return this.fechamento(r);
    return r.pergunta('mais', this.compra.sacola.size ? 'Mais alguma coisa?' : 'O que você quer levar?');
  }

  /* depois de mexer em cupom, CEP ou entrega: mostra o que mudou e volta para onde a conversa estava */
  retomar(r, mostrar, novoCep = false) {
    if (this.pendentes.length) return this.andar(r);
    if (this.fechando || this.esperando === 'fechar') return this.fechamento(r);
    if (mostrar && novoCep && !this.compra.entregaDita) this.entregas(r); // CEP novo: o caixa mostra as entregas
    else if (mostrar && this.compra.sacola.size) this.sacola(r, false); // cupom ou entrega: o caixa mostra a conta
    return r.pergunta('mais', this.compra.sacola.size ? 'Mais alguma coisa?' : 'O que você quer levar?');
  }

  // ------------------------------------------------------------------ os itens

  /* os itens da fala entram na fila. Pedaço sem produto completa o item que estava esperando resposta */
  novosItens(f) {
    const perguntado = this.pendentes[0] ?? null; // o item que estava na pergunta, antes desta fala
    let completou = false; // só o primeiro pedaço com o mesmo produto completa o item da pergunta: o seguinte é outro item
    for (const item of f.itens) {
      const pendente = this.pendentes[0], semProduto = !item.produto && !item.opcoes;
      if (semProduto && pendente) {
        if (f.todos) { for (const p of this.pendentes) if (!p.tamanho && item.tamanho) p.tamanho = item.tamanho; continue; }
        if (item.cor || item.corQueNaoTem) { pendente.cor = item.cor; pendente.corQueNaoTem = item.corQueNaoTem; }
        if (item.tamanho) pendente.tamanho = item.tamanho;
        if (item.quantidade) pendente.quantidade = item.quantidade;
        pendente.oferta = false; // respondeu à pergunta: agora é pedido
      } else if (semProduto) this.semProduto(item, f);
      else if (perguntado && perguntado.produto && perguntado.produto === item.produto && !completou && !f.mais) {
        // "camiseta preta M" para "qual cor?": é o mesmo item, com o que faltava
        Object.assign(perguntado, { cor: item.cor ?? (item.corQueNaoTem ? null : perguntado.cor), corQueNaoTem: item.corQueNaoTem ?? null,
          tamanho: item.tamanho ?? perguntado.tamanho, quantidade: item.quantidade ?? perguntado.quantidade, oferta: false });
        completou = true;
      }
      else if (pendente && !pendente.produto && this.esperando === 'qual') {
        // a resposta para "qual?": o produto entra no item que estava esperando, e o que já tinha sido dito continua valendo
        Object.assign(pendente, { produto: item.produto, opcoes: item.opcoes, cor: item.cor ?? pendente.cor, corQueNaoTem: item.corQueNaoTem ?? pendente.corQueNaoTem,
          tamanho: item.tamanho ?? pendente.tamanho, quantidade: item.quantidade ?? pendente.quantidade });
      } else {
        // "na verdade quero o moletom" larga o que estava perguntando; oferta que não foi aceita também sai
        if (pendente && pendente === perguntado && (f.troca || pendente.oferta)) this.pendentes.shift();
        this.pendentes.push({ ...item });
      }
    }
  }

  /* cor, tamanho ou quantidade sem produto e sem pergunta no ar: fala da última linha da sacola */
  semProduto(item, f) {
    const skus = [...this.compra.sacola.keys()], sku = this.compra.sacola.has(this.ultima) ? this.ultima : skus[skus.length - 1];
    const linha = sku ? this.loja.variacao(sku) : null;
    if (!linha) { this.pendentes.push({ ...item }); return; }
    const quantidade = this.compra.sacola.get(linha.sku);
    if (!item.cor && !item.corQueNaoTem && !item.tamanho) { // só um número: "mais uma", "quero duas"
      this.pendentes.push({ produto: linha.produto, cor: linha.cor, tamanho: linha.tamanho, quantidade: f.mais ? item.quantidade : item.quantidade - quantidade, total: !f.mais });
    } else if (!f.troca && !f.mais && !item.quantidade) { // "G", solto, sem pergunta no ar: não dá para saber do que é
      this.pendentes.push({ ...item });
    } else { // "na verdade quero a branca" troca; "e uma branca" leva mais uma, do mesmo produto
      if (f.troca) this.compra.tirar(linha.sku);
      this.pendentes.push({ produto: linha.produto, cor: item.cor ?? (item.corQueNaoTem ? null : linha.cor), corQueNaoTem: item.corQueNaoTem,
        tamanho: item.tamanho ?? linha.tamanho, quantidade: item.quantidade ?? (f.troca ? quantidade : 1) });
    }
  }

  /* o próximo passo da fila: perguntar o que falta ou pôr na sacola */
  andar(r) {
    // primeiro vai para a sacola o que já está completo; a pergunta do que falta vem depois
    this.pendentes = [...this.pendentes.filter((x) => !this.falta(x)), ...this.pendentes.filter((x) => this.falta(x))];
    while (this.pendentes.length) {
      const item = this.pendentes[0];
      if (!item.produto) {
        const opcoes = item.opcoes ?? [];
        if (opcoes.length) return r.pergunta('qual', 'Qual: ' + juntar(opcoes.map((id) => this.loja.produtos.get(id).nome), ' ou ') + '?');
        return r.pergunta('qual', 'De qual produto?');
      }
      const p = this.loja.produtos.get(item.produto), cores = p.cores.map((c) => this.cadastro.cores[c][p.genero]);
      if (item.corQueNaoTem || (item.cor && !p.cores.includes(item.cor))) {
        const nome = item.corQueNaoTem ?? this.cadastro.cores[item.cor].m;
        item.cor = null; item.corQueNaoTem = null;
        if (p.cores.length > 1) return r.pergunta('cor', `${maiuscula(p.artigo)} ${p.nome} não vem em ${nome}. Tem ${juntar(cores)}. Qual você prefere?`);
        r.diz(`${maiuscula(p.artigo)} ${p.nome} não vem em ${nome}, só em ${cores[0]}.`);
      }
      if (!item.cor) {
        if (p.cores.length > 1) return r.pergunta('cor', `${maiuscula(p.nome)}. Qual cor: ${juntar(cores, ' ou ')}?`);
        item.cor = p.cores[0];
      }
      if (p.tamanhos.length === 1) item.tamanho = p.tamanhos[0];
      if (!item.tamanho || !p.tamanhos.includes(item.tamanho)) {
        return r.pergunta('tamanho', `${maiuscula(p.nome)} ${this.cadastro.cores[item.cor][p.genero]}. Qual tamanho: ${juntar(p.tamanhos, ' ou ')}?`);
      }
      if (!this.por(item, r)) return undefined;
      this.pendentes.shift();
    }
    if (this.fechando || this.esperando === 'fechar') return this.fechamento(r);
    return r.pergunta('mais', 'Mais alguma coisa?');
  }

  /* põe na sacola. Devolve false se parou numa pergunta */
  por(item, r) {
    const sku = `${item.produto}/${item.cor}/${item.tamanho}`, v = this.loja.variacao(sku), p = this.loja.produtos.get(item.produto);
    const quantidade = item.quantidade ?? 1, antes = this.compra.sacola.get(sku) ?? 0;
    if (quantidade <= 0) { // "quero duas" e já tinha três: diminui
      if (antes + quantidade <= 0) return true;
      this.compra.mudar(sku, antes + quantidade); this.ultima = sku;
      this.entrou(sku, r);
      return true;
    }
    const feito = this.compra.por(sku, quantidade);
    if (feito.ok) {
      this.ultima = sku;
      this.entrou(sku, r);
      r.r.eventos.push({ tipo: 'entrou', sku, quantidade });
      return true;
    }
    // não coube: ou passa do máximo por item, ou o estoque não dá. Se ainda cabe alguma coisa, oferece o que cabe
    const estoque = this.loja.estoque(sku), maximo = this.cadastro.maximo_por_item, cabe = Math.min(maximo, estoque) - antes;
    if (cabe > 0) {
      item.quantidade = cabe;
      if (estoque < maximo) r.pergunta('menos', `${maiuscula(v.nome)}: no estoque só tem {estoque:${sku}}${antes ? ', contando o que já está na sacola' : ''}. Quer levar o que tem?`);
      else r.pergunta('menos', 'O caixa só deixa levar até {maximo} de cada item. Quer que eu coloque até onde dá?');
      return false;
    }
    if (antes) {
      this.pendentes.shift();
      r.diz(estoque <= antes ? `${maiuscula(v.nome)}: o que tinha no estoque já está na sua sacola.` : 'O caixa só deixa levar até {maximo} de cada item, e a sua sacola já está nesse limite.');
      this.seguir(r);
      return false;
    }
    // acabou: oferece outro tamanho da mesma cor, ou outra cor do mesmo tamanho
    const outrosTamanhos = p.tamanhos.filter((t) => t !== item.tamanho && this.loja.estoque(`${p.id}/${item.cor}/${t}`) > 0);
    const outrasCores = p.cores.filter((c) => c !== item.cor && this.loja.estoque(`${p.id}/${c}/${item.tamanho}`) > 0);
    const cor = this.cadastro.cores[item.cor][p.genero];
    if (outrosTamanhos.length && p.tamanhos.length > 1) {
      item.tamanho = null;
      r.pergunta('tamanho', `${maiuscula(v.nome)} acabou. ${maiuscula(cor)} eu tenho no ${juntar(outrosTamanhos)}. Serve outro tamanho?`);
    } else if (outrasCores.length) {
      item.cor = null;
      r.pergunta('cor', `${maiuscula(v.nome)} acabou. Nesse tamanho tem ${juntar(outrasCores.map((c) => this.cadastro.cores[c][p.genero]))}. Serve outra cor?`);
    } else { this.pendentes.shift(); r.diz(`${maiuscula(v.nome)} acabou.`); this.retomar(r, false); }
    return false;
  }

  /* o papel do que entrou na sacola. Vários itens da mesma fala saem num papel só */
  entrou(sku, r) {
    const resumo = this.compra.resumo(), linha = resumo.linhas.find((x) => x.sku === sku), ultimo = r.r.partes[r.r.partes.length - 1];
    if (ultimo && ultimo.papel === 'entrou') { ultimo.linhas = [...ultimo.linhas.filter((x) => x.sku !== sku), linha]; ultimo.itens = resumo.itens; }
    else r.caixa('entrou', { linhas: [linha], itens: resumo.itens });
  }

  /* a resposta para "quer levar o que tem?" e para "quer que eu coloque na sacola?" */
  respostaDaOferta(f, r) {
    if (f.itens.length) {
      // "a amarela G" aceita a oferta, com o detalhe que faltava. Outro produto na resposta larga a oferta
      const oferecido = this.pendentes[0];
      if (f.itens.every((it) => (!it.produto && !it.opcoes) || it.produto === oferecido.produto)) oferecido.oferta = false; else this.pendentes.shift();
      this.novosItens(f);
      return this.andar(r);
    }
    if (f.sim === true) return this.andar(r);
    return this.tropeco(r); // o não e a mudança de assunto já saíram em semResposta
  }

  tirar(f, r) {
    const linhas = [...this.compra.sacola.keys()].map((sku) => this.loja.variacao(sku));
    if (!linhas.length && !this.pendentes.length) return r.diz('A sacola está vazia.');
    let alvos = [];
    const entram = []; // "tira o preto e põe um bege": o que vem depois e não está na sacola é para entrar
    for (const item of f.itens) {
      const achados = linhas.filter((l) => (!item.produto || l.produto === item.produto) && (!item.opcoes || item.opcoes.includes(l.produto))
        && (!item.cor || l.cor === item.cor) && (!item.tamanho || l.tamanho === item.tamanho));
      if (achados.length) alvos.push(...achados);
      else if (alvos.length && item.produto) entram.push({ ...item, tamanho: item.tamanho ?? (alvos[0].produto === item.produto ? alvos[0].tamanho : null) });
    }
    const pendente = this.pendentes[0];
    if (!alvos.length && pendente && f.itens.every((it) => !it.produto || it.produto === pendente.produto)) {
      // "tira a branca", e a branca era o item que ainda estava na pergunta
      this.pendentes.shift();
      const p = pendente.produto ? this.loja.produtos.get(pendente.produto) : null;
      r.diz(`Tudo bem, deixei ${p ? `${p.artigo} ${p.nome} ` : ''}de fora.`);
      return this.seguir(r);
    }
    if (!f.itens.length && linhas.length === 1) alvos = linhas;
    if (!f.itens.length && linhas.length > 1) return r.pergunta('tirar', 'O que você quer tirar da sacola?');
    if (!alvos.length) { r.diz('Não achei isso na sacola.'); if (!this.fechando) this.sacola(r, false); return this.seguir(r); }
    for (const alvo of new Set(alvos)) {
      this.compra.tirar(alvo.sku);
      r.caixa('saiu', { nome: alvo.nome, itens: this.compra.resumo().itens });
      r.r.eventos.push({ tipo: 'saiu', sku: alvo.sku });
    }
    this.esperando = null;
    if (entram.length) this.pendentes.push(...entram);
    if (!this.compra.sacola.size && !this.pendentes.length) { this.fechando = false; return r.pergunta('mais', 'A sacola ficou vazia. Quer levar outra coisa?'); }
    return this.seguir(r);
  }

  esvaziar(r) {
    for (const sku of [...this.compra.sacola.keys()]) this.compra.tirar(sku);
    this.compra.cupom(null);
    this.pendentes = []; this.fechando = false; this.seloVisto = null;
    return r.pergunta('mais', 'Esvaziei a sacola. Quer levar outra coisa?');
  }

  // ------------------------------------------------------------------ perguntas sobre a loja

  vitrine(r) {
    r.caixa('vitrine', { produtos: this.loja.vitrine() });
    return r.pergunta(this.esperando && this.pendentes.length ? this.esperando : 'mais', 'É isso que tem na loja. O que você quer levar?');
  }

  preco(f, r) {
    const produtos = [...new Set(f.itens.flatMap((i) => (i.produto ? [i.produto] : i.opcoes ?? [])))];
    if (!produtos.length && this.pendentes[0]?.produto) produtos.push(this.pendentes[0].produto);
    if (!produtos.length) return this.vitrine(r);
    r.diz(juntar(produtos.map((id) => { const p = this.loja.produtos.get(id); return `${p.artigo} ${p.nome} sai por {preco:${id}}`; })).replace(/^./, (c) => c.toUpperCase()) + '.');
    const falouDeProduto = f.itens.some((i) => i.produto || i.opcoes);
    if (falouDeProduto && this.pendentes[0]?.oferta) this.pendentes.shift(); // perguntou de outro produto: a oferta de antes sai
    if (this.pendentes[0]?.oferta && this.esperando === 'por') return r.pergunta('por', 'Quer que eu coloque na sacola?'); // "quanto é mesmo?"
    if (this.pendentes.length) return this.andar(r);
    // quem perguntou o preço de um produto ainda não pediu: a oferta fica no ar
    const item = f.itens.find((i) => i.produto);
    if (produtos.length === 1 && item) { this.pendentes.push({ ...item, oferta: true }); return r.pergunta('por', 'Quer que eu coloque na sacola?'); }
    return r.pergunta('mais', 'Quer levar?');
  }

  tem(f, r) {
    let item = f.itens.find((i) => i.produto || i.opcoes) ?? null;
    if (!item && this.pendentes[0]?.produto) { // "tem em amarelo?": fala do produto que estava na conversa
      const dito = f.itens[0], antes = this.pendentes.shift();
      item = { ...antes, cor: dito.cor ?? antes.cor, corQueNaoTem: dito.corQueNaoTem, tamanho: dito.tamanho ?? antes.tamanho };
    }
    if (!item) return this.vitrine(r);
    if (this.pendentes[0]?.oferta) this.pendentes.shift(); // a pergunta nova troca a oferta de antes
    if (!item.produto) { this.pendentes.push({ ...item, oferta: true }); return this.andar(r); }
    const p = this.loja.produtos.get(item.produto), cores = p.cores.map((c) => this.cadastro.cores[c][p.genero]);
    if (item.corQueNaoTem || (item.cor && !p.cores.includes(item.cor)) || !item.cor || (!item.tamanho && p.tamanhos.length > 1)) {
      const nao = item.corQueNaoTem ?? (item.cor && !p.cores.includes(item.cor) ? this.cadastro.cores[item.cor].m : null);
      const tamanhos = p.tamanhos.length > 1 ? `, do ${p.tamanhos[0]} ao ${p.tamanhos[p.tamanhos.length - 1]}` : '';
      r.diz((nao ? `Em ${nao}, não. ` : '') + `${maiuscula(p.artigo)} ${p.nome} vem em ${juntar(cores)}${tamanhos}, e sai por {preco:${p.id}}.`);
      this.pendentes.push({ ...item, cor: nao ? null : item.cor, corQueNaoTem: null, oferta: true });
      return this.andar(r);
    }
    const tamanho = p.tamanhos.length === 1 ? p.tamanhos[0] : item.tamanho, sku = `${p.id}/${item.cor}/${tamanho}`;
    this.pendentes.unshift({ ...item, tamanho, oferta: true });
    if (this.loja.estoque(sku) > 0) return r.pergunta('por', `Tem, sim: ${this.loja.variacao(sku).nome}, por {preco:${p.id}}. Quer que eu coloque na sacola?`);
    return this.andar(r); // sem estoque: a fila explica o que acabou e oferece outro tamanho ou outra cor
  }

  sacola(r, perguntar = true) {
    if (perguntar && this.fechando && !this.pendentes.length) return this.fechamento(r); // fechando, o resumo já é a sacola
    if (this.compra.sacola.size) r.caixa('sacola', { resumo: this.compra.resumo() });
    else if (perguntar && !this.pendentes.length) return r.pergunta('mais', 'A sacola está vazia. O que você quer levar?');
    else if (perguntar) r.diz('A sacola está vazia.');
    return perguntar ? this.seguir(r) : r;
  }

  entregas(r) {
    const resumo = this.compra.resumo();
    r.caixa('entregas', { cep: resumo.cep, entregas: resumo.entregas, entrega: resumo.entrega });
  }

  // ------------------------------------------------------------------ cupom

  /* devolve se o cupom entrou */
  cupom(codigo, r) {
    const anterior = this.compra.cupomDito, feito = this.compra.cupom(codigo);
    if (!feito.ok) {
      r.diz(feito.motivo === 'cupom_expirado' ? `Esse cupom já venceu, e o caixa não aceita mais. Era este: {cupom:${codigo}}.` : 'O caixa não conhece esse cupom. Confere o código?');
      return false;
    }
    const resumo = this.compra.resumo();
    if (anterior && anterior !== feito.cupom) r.diz('O caixa aceita um cupom por compra: este entrou no lugar do anterior.');
    if (resumo.aviso) r.diz('Anotei o cupom, mas ele ainda não vale: precisa de {cupom_minimo} em itens. Ele entra sozinho quando a sacola chegar lá.');
    else r.diz(`Cupom aceito: {cupom}.`);
    r.r.eventos.push({ tipo: 'cupom', codigo: feito.cupom });
    return true;
  }

  sobreCupom(r) {
    if (this.compra.cupomDito) return r.diz('Você já tem um cupom na compra: {cupom}. O caixa aceita um por compra.');
    return r.diz('Se você tem um cupom, me diz o código que eu passo para o caixa.');
  }

  // ------------------------------------------------------------------ fechar a compra

  /* o que falta para fechar: sacola, CEP, entrega. Com tudo, o caixa mostra o resumo e o vendedor pergunta */
  fechamento(r) {
    const resumo = this.compra.resumo();
    if (resumo.falta.includes('sacola')) { this.fechando = false; return r.pergunta('mais', 'A sacola ainda está vazia. O que você quer levar?'); }
    if (resumo.falta.includes('estoque')) return this.esgotou(resumo, r);
    if (resumo.falta.includes('cep')) return r.pergunta('cep', 'Qual é o CEP da entrega?');
    if (resumo.falta.includes('entrega')) { this.entregas(r); return r.pergunta('entrega', 'Qual entrega você prefere?'); }
    r.r.partes = r.r.partes.filter((x) => x.papel !== 'entrou'); // o resumo já mostra o que entrou
    r.caixa('resumo', { resumo });
    this.seloVisto = resumo.selo;
    return r.pergunta('fechar', 'Esse é o resumo do caixa. Posso embrulhar?');
  }

  /* alguém levou antes: o estoque de um item da sacola não dá mais */
  esgotou(resumo, r) {
    for (const sku of resumo.esgotou) {
      const tem = this.loja.estoque(sku), nome = this.loja.variacao(sku).nome;
      if (tem > 0) { this.compra.mudar(sku, tem); r.diz(`Enquanto a gente conversava, o estoque mudou. ${maiuscula(nome)}: agora só tem {estoque:${sku}}, e eu ajustei a sacola.`); }
      else { this.compra.tirar(sku); r.diz(`Enquanto a gente conversava, ${nome} acabou. Tirei da sacola.`); }
    }
    return this.fechamento(r);
  }

  naConfirmacao(f, r, mexeu) {
    if (mexeu) return this.fechamento(r); // mudou alguma coisa: o caixa mostra o resumo de novo, e o sim de antes não vale
    if (f.sim === false) { this.fechando = false; return r.pergunta('mais', 'Tudo bem, não fechei. Quer mudar alguma coisa?'); }
    if (f.sim === true) return this.fechar(r);
    if (f.duvida) return r.pergunta('fechar', 'Sem pressa. Quando decidir, é só dizer que eu posso embrulhar.');
    if (f.intencao === 'ver_sacola' || f.intencao === 'frete' || f.intencao === 'cupom') return this.fechamento(r);
    return this.tropeco(r);
  }

  /* a única parte que fecha a compra. O caixa confere o selo do resumo que o comprador viu */
  fechar(r) {
    const feito = this.loja.fechar(this.compra, this.seloVisto, `${this.compra.id}-sim-${++this.confirmacoes}`);
    if (!feito.ok) {
      if (feito.motivo === 'sem_estoque') return this.esgotou({ esgotou: [feito.sku] }, r);
      if (feito.motivo === 'falta' && feito.falta.includes('estoque')) return this.fechamento(r); // alguém levou antes: o fechamento diz o que acabou
      r.diz('A sacola mudou depois do resumo. Confere de novo.');
      return this.fechamento(r);
    }
    r.caixa('pedido', { pedido: feito.pedido });
    r.r.eventos.push({ tipo: 'fechou', pedido: feito.pedido });
    return r.pergunta('pagar', 'Embrulhado! O pedido {pedido} está anotado. Falta o pagamento, que aqui é de mentira: toque em Paguei.');
  }

  noPagamento(f, r) {
    if (f.intencao === 'pagar') { const p = this.pagou(); r.r.partes.push(...p.partes); r.r.eventos.push(...p.eventos); r.r.fim = p.fim; return undefined; }
    if (f.intencao === 'desistir' || f.intencao === 'esvaziar') { // um "não" solto não desfaz pedido: tem que dizer que desistiu
      const desfeito = this.loja.desistir(this.compra.pedido);
      r.r.eventos.push({ tipo: 'desfez', pedido: desfeito.pedido });
      this.esperando = null; this.fim = true; r.r.fim = true;
      return r.diz('Desfiz o pedido {pedido}, e o estoque voltou para a loja. Nada foi cobrado.');
    }
    return r.diz('O pedido {pedido} está esperando o pagamento de mentira. Toque em Paguei, ou diga que desistiu.');
  }

  // ------------------------------------------------------------------ tropeços

  tropeco(r, jaDisse = false) {
    this.serviu = false; this.tropecos += 1;
    if (jaDisse) return undefined;
    const e = this.esperando;
    if (e === 'fechar') return r.pergunta('fechar', (this.quaseSim ? 'Não peguei tudo. ' : 'Não entendi. ') + 'O total do resumo é {total}. Posso embrulhar assim?');
    if (e === 'cor' || e === 'tamanho' || e === 'qual') { r.diz('Não entendi.'); return this.andar(r); }
    if (e === 'por' || e === 'menos') return r.diz('Não entendi. É para colocar na sacola? Pode dizer sim ou não.');
    if (e === 'entrega') return r.diz('Não entendi. Pode dizer econômica ou expressa.');
    if (e === 'cep') return r.diz(this.temNumero ? 'Esse CEP não parece completo. Confere os números e manda de novo?' : 'Não entendi. Me manda só o CEP da entrega.');
    return r.diz('Não entendi. Você pode pedir um produto, perguntar um preço ou dizer que quer fechar a compra.');
  }
}
