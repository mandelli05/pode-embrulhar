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
    r.ficha = f;
    if (this.fim) { r.diz('Essa compra já terminou. Para comprar de novo, comece outra conversa.'); return r.r; }
    // "sim, mas...": veio mais coisa junto do sim. Na dúvida, não é sim: os dados da fala ainda valem, o sim não
    this.quaseSim = this.esperando === 'fechar' && f.sim === true && (f.sobra.length > 0 || temDado(f));
    if (this.quaseSim) f.sim = null;
    this.serviu = entendeu(f) || this.quaseSim;
    if (this.serviu) this.decidir(f, r); else this.tropeco(r);
    if (this.serviu) this.tropecos = 0;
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
      pergunta(oQue, texto) { r.partes.push({ de: 'vendedor', texto }); eu.esperando = oQue; return this; } };
  }

  // ------------------------------------------------------------------ a decisão de cada fala

  decidir(f, r) {
    const i = f.intencao;
    if (this.esperando === 'qual' && !f.itens.length) { // não respondeu "qual?": mudou de assunto, e o item sem produto sai da fila
      this.pendentes = this.pendentes.filter((p) => p.produto);
      this.esperando = this.pendentes.length ? null : 'mais';
    }
    const e = this.esperando;
    if (e === 'pagar') return this.noPagamento(f, r);
    if (i === 'pessoa') return r.diz('Esta é uma loja de exemplo, sem atendente por trás. Mas por aqui eu resolvo: é só pedir.');
    if (i === 'esvaziar' || (i === 'desistir' && !f.itens.length)) return this.esvaziar(r);
    if (i === 'tirar' || i === 'desistir' || e === 'tirar') { if (f.itens.length || e !== 'tirar') return this.tirar(f, r); }
    if (i === 'vitrine') return this.vitrine(r);
    if (i === 'preco' && !f.cep) return this.preco(f, r);
    if (i === 'tem' && f.itens.length && !f.cupom) return this.tem(f, r);

    // os dados da fala entram primeiro: cupom, CEP, entrega e itens
    let mexeu = false, falou = false;
    if (f.cupom) { mexeu = this.cupom(f.cupom, r); falou = true; }
    else if (i === 'cupom') { this.sobreCupom(r); return this.retomar(r, false); }
    if (f.cep) {
      if (this.compra.cep(f.cep).ok) mexeu = true;
      else { r.diz('Esse CEP não parece certo. Pode mandar de novo, completo?'); this.esperando = 'cep'; return undefined; }
    } else if (e === 'cep' && !f.itens.length && !f.cupom && i !== 'fechar' && f.sim === null && !f.duvida) {
      r.diz('Não achei um CEP aí. Confere os números e manda de novo?'); return this.tropeco(r, true);
    }
    if (f.entrega && this.compra.cepDito) { this.compra.entrega(f.entrega); mexeu = true; }
    if (f.itens.length && e !== 'por' && e !== 'menos') { this.novosItens(f); mexeu = true; }

    if (i === 'ver_sacola' && !mexeu) return this.sacola(r);
    if (i === 'frete' && !f.cep && !this.compra.cepDito) return r.pergunta('cep', 'Me diz o CEP da entrega que o caixa calcula.');
    if (i === 'frete' && !f.entrega && !mexeu && this.compra.entregaDita && (this.fechando || e === 'fechar')) { // perguntou do frete com a entrega já escolhida
      this.entregas(r);
      const outra = this.compra.entregaDita === 'economica' ? 'expressa' : 'econômica';
      return r.pergunta('fechar', `No resumo está a ${this.compra.entregaDita === 'economica' ? 'econômica' : 'expressa'}. Posso embrulhar assim? Se preferir a ${outra}, é só dizer.`);
    }
    if (i === 'frete' && !f.entrega && !this.fechando) { this.entregas(r); return r.diz('Quando quiser fechar, é só escolher uma das duas.'); }
    if (i === 'despedida' && !mexeu && e !== 'fechar') return r.diz(this.compra.sacola.size ? 'Até mais! A sacola fica aqui enquanto a página estiver aberta.' : 'Até mais!');

    if (e === 'por' || e === 'menos') return this.respostaDaOferta(f, r);
    if (f.querFechar) this.fechando = true;
    if (this.pendentes.length) return this.andar(r);
    if (e === 'fechar') return this.naConfirmacao(f, r, mexeu);
    if (i === 'fechar' || f.querFechar || (e === 'mais' && f.sim === false && !mexeu)) { this.fechando = true; return this.fechamento(r); }
    if (e === 'mais' && f.sim === true && !mexeu) return r.diz('O que mais?');
    if (f.duvida && !mexeu) return r.diz('Sem pressa. A sacola fica aqui.');
    if (mexeu || falou) return this.retomar(r, mexeu);
    if (f.saudou && i === null && f.sim === null) return r.diz('Oi! O que você quer levar?');
    if (i === 'comprar') return r.diz('Claro. O que você quer levar? Se quiser, eu mostro o que tem na loja.');
    return this.tropeco(r);
  }

  /* depois de mexer em cupom, CEP ou entrega: mostra o que mudou e volta para onde a conversa estava */
  retomar(r, mostrar) {
    if (this.pendentes.length) return this.andar(r);
    if (this.fechando || this.esperando === 'fechar') return this.fechamento(r);
    if (mostrar && this.compra.cepDito && !this.compra.entregaDita) this.entregas(r);
    else if (mostrar && this.compra.sacola.size) this.sacola(r, false);
    return r.pergunta('mais', this.compra.sacola.size ? 'Mais alguma coisa?' : 'O que você quer levar?');
  }

  // ------------------------------------------------------------------ os itens

  /* os itens da fala entram na fila. Pedaço sem produto completa o item que estava esperando resposta */
  novosItens(f) {
    for (const item of f.itens) {
      const pendente = this.pendentes[0], semProduto = !item.produto && !item.opcoes;
      if (semProduto && pendente) {
        if (f.todos) { for (const p of this.pendentes) if (!p.tamanho && item.tamanho) p.tamanho = item.tamanho; continue; }
        if (item.cor || item.corQueNaoTem) { pendente.cor = item.cor; pendente.corQueNaoTem = item.corQueNaoTem; }
        if (item.tamanho) pendente.tamanho = item.tamanho;
        if (item.quantidade) pendente.quantidade = item.quantidade;
      } else if (semProduto) this.semProduto(item, f);
      else if (pendente && !pendente.produto && this.esperando === 'qual') {
        // a resposta para "qual?": o produto entra no item que estava esperando, e o que já tinha sido dito continua valendo
        Object.assign(pendente, { produto: item.produto, opcoes: item.opcoes, cor: item.cor ?? pendente.cor, corQueNaoTem: item.corQueNaoTem ?? pendente.corQueNaoTem,
          tamanho: item.tamanho ?? pendente.tamanho, quantidade: item.quantidade ?? pendente.quantidade });
      } else {
        if (f.troca && pendente) this.pendentes.shift(); // "na verdade quero o moletom": larga o que estava perguntando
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
    if (feito.motivo === 'maximo') {
      this.pendentes.shift();
      r.diz(`O caixa só deixa levar até {maximo} de cada item.`);
      this.retomar(r, false);
      return false;
    }
    // sem estoque: ou acabou, ou tem menos do que a pessoa pediu
    const sobra = feito.disponivel - antes;
    if (sobra > 0) {
      item.quantidade = sobra;
      r.pergunta('menos', `${maiuscula(v.nome)}: no estoque só tem {estoque:${sku}}${antes ? ', contando o que já está na sacola' : ''}. Quer levar o que tem?`);
      return false;
    }
    const outrosTamanhos = p.tamanhos.filter((t) => t !== item.tamanho && this.loja.estoque(`${p.id}/${item.cor}/${t}`) > 0);
    const outrasCores = p.cores.filter((c) => c !== item.cor && this.loja.estoque(`${p.id}/${c}/${item.tamanho}`) > 0);
    const cor = this.cadastro.cores[item.cor][p.genero];
    if (antes) { this.pendentes.shift(); r.diz(`${maiuscula(v.nome)}: o que tinha no estoque já está na sua sacola.`); this.retomar(r, false); return false; }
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
    if (f.itens.length) { this.pendentes.shift(); this.novosItens(f); return this.andar(r); }
    if (f.sim === true) return this.andar(r);
    if (f.sim === false || f.intencao === 'fechar') {
      this.pendentes.shift();
      if (f.intencao === 'fechar') { this.fechando = true; return this.pendentes.length ? this.andar(r) : this.fechamento(r); }
      r.diz('Tudo bem, não coloquei.');
      return this.pendentes.length ? this.andar(r) : r.pergunta('mais', this.compra.sacola.size ? 'Mais alguma coisa?' : 'O que você quer levar?');
    }
    return this.tropeco(r);
  }

  tirar(f, r) {
    const linhas = [...this.compra.sacola.keys()].map((sku) => this.loja.variacao(sku));
    if (!linhas.length) return r.diz('A sacola está vazia.');
    let alvos = [];
    const entram = []; // "tira o preto e põe um bege": o que vem depois e não está na sacola é para entrar
    for (const item of f.itens) {
      const achados = linhas.filter((l) => (!item.produto || l.produto === item.produto) && (!item.opcoes || item.opcoes.includes(l.produto))
        && (!item.cor || l.cor === item.cor) && (!item.tamanho || l.tamanho === item.tamanho));
      if (achados.length) alvos.push(...achados);
      else if (alvos.length && item.produto) entram.push({ ...item, tamanho: item.tamanho ?? (alvos[0].produto === item.produto ? alvos[0].tamanho : null) });
    }
    if (!f.itens.length && linhas.length === 1) alvos = linhas;
    if (!f.itens.length && linhas.length > 1) return r.pergunta('tirar', 'O que você quer tirar da sacola?');
    if (!alvos.length) { r.diz('Não achei isso na sacola.'); return this.sacola(r); }
    for (const alvo of new Set(alvos)) {
      this.compra.tirar(alvo.sku);
      r.caixa('saiu', { nome: alvo.nome, itens: this.compra.resumo().itens });
      r.r.eventos.push({ tipo: 'saiu', sku: alvo.sku });
    }
    this.esperando = null;
    if (entram.length) { this.pendentes.push(...entram); return this.andar(r); }
    if (!this.compra.sacola.size) { this.fechando = false; return r.pergunta('mais', 'A sacola ficou vazia. Quer levar outra coisa?'); }
    return this.fechando ? this.fechamento(r) : r.pergunta('mais', 'Mais alguma coisa?');
  }

  esvaziar(r) {
    for (const sku of [...this.compra.sacola.keys()]) this.compra.tirar(sku);
    this.compra.cupom(null);
    this.pendentes = []; this.fechando = false; this.seloVisto = null;
    return r.pergunta('mais', 'Esvaziei a sacola. Quer levar outra coisa?');
  }

  // ------------------------------------------------------------------ perguntas sobre a loja

  vitrine(r) {
    r.caixa('vitrine', { produtos: this.cadastro.produtos.map((p) => ({ id: p.id, nome: p.nome, preco: p.preco })) });
    return r.pergunta(this.esperando && this.pendentes.length ? this.esperando : 'mais', 'É isso que tem na loja. O que você quer levar?');
  }

  preco(f, r) {
    const produtos = [...new Set(f.itens.flatMap((i) => (i.produto ? [i.produto] : i.opcoes ?? [])))];
    if (!produtos.length && this.pendentes[0]?.produto) produtos.push(this.pendentes[0].produto);
    if (!produtos.length) return this.vitrine(r);
    r.diz(juntar(produtos.map((id) => { const p = this.loja.produtos.get(id); return `${p.artigo} ${p.nome} sai por {preco:${id}}`; })).replace(/^./, (c) => c.toUpperCase()) + '.');
    if (this.pendentes.length) return this.andar(r);
    // quem perguntou o preço de um produto ainda não pediu: a oferta fica no ar
    const item = f.itens.find((i) => i.produto);
    if (produtos.length === 1 && item) { this.pendentes.push({ ...item }); return r.pergunta('por', 'Quer que eu coloque na sacola?'); }
    return r.pergunta('mais', 'Quer levar?');
  }

  tem(f, r) {
    let item = f.itens.find((i) => i.produto || i.opcoes) ?? null;
    if (!item && this.pendentes[0]?.produto) { // "tem em amarelo?": fala do produto que estava na conversa
      const dito = f.itens[0], antes = this.pendentes.shift();
      item = { ...antes, cor: dito.cor ?? antes.cor, corQueNaoTem: dito.corQueNaoTem, tamanho: dito.tamanho ?? antes.tamanho };
    }
    if (!item) return this.vitrine(r);
    if (!item.produto) { this.pendentes.push({ ...item }); return this.andar(r); }
    const p = this.loja.produtos.get(item.produto), cores = p.cores.map((c) => this.cadastro.cores[c][p.genero]);
    if (item.corQueNaoTem || (item.cor && !p.cores.includes(item.cor)) || !item.cor || (!item.tamanho && p.tamanhos.length > 1)) {
      const nao = item.corQueNaoTem ?? (item.cor && !p.cores.includes(item.cor) ? this.cadastro.cores[item.cor].m : null);
      const tamanhos = p.tamanhos.length > 1 ? `, do ${p.tamanhos[0]} ao ${p.tamanhos[p.tamanhos.length - 1]}` : '';
      r.diz((nao ? `Em ${nao}, não. ` : '') + `${maiuscula(p.artigo)} ${p.nome} vem em ${juntar(cores)}${tamanhos}, e sai por {preco:${p.id}}.`);
      this.pendentes.push({ ...item, cor: nao ? null : item.cor, corQueNaoTem: null });
      return this.andar(r);
    }
    const tamanho = p.tamanhos.length === 1 ? p.tamanhos[0] : item.tamanho, sku = `${p.id}/${item.cor}/${tamanho}`;
    this.pendentes.unshift({ ...item, tamanho });
    if (this.loja.estoque(sku) > 0) return r.pergunta('por', `Tem, sim: ${this.loja.variacao(sku).nome}, por {preco:${p.id}}. Quer que eu coloque na sacola?`);
    return this.andar(r); // sem estoque: a fila explica o que acabou e oferece outro tamanho ou outra cor
  }

  sacola(r, perguntar = true) {
    if (!this.compra.sacola.size) return r.pergunta('mais', 'A sacola está vazia. O que você quer levar?');
    r.caixa('sacola', { resumo: this.compra.resumo() });
    return perguntar ? r.pergunta('mais', 'Mais alguma coisa?') : r;
  }

  entregas(r) {
    const resumo = this.compra.resumo();
    r.caixa('entregas', { cep: resumo.cep, entregas: resumo.entregas, entrega: resumo.entrega });
  }

  // ------------------------------------------------------------------ cupom

  /* devolve se o cupom entrou */
  cupom(codigo, r) {
    const feito = this.compra.cupom(codigo);
    if (!feito.ok) {
      r.diz(feito.motivo === 'cupom_expirado' ? `Esse cupom já venceu, e o caixa não aceita mais. Era este: {cupom:${codigo}}.` : 'O caixa não conhece esse cupom. Confere o código?');
      return false;
    }
    const resumo = this.compra.resumo();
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
    if (f.duvida) return r.diz('Sem pressa. Quando decidir, é só dizer que eu posso embrulhar.');
    if (f.intencao === 'ver_sacola' || f.intencao === 'frete' || f.intencao === 'cupom') return this.fechamento(r);
    return this.tropeco(r);
  }

  /* a única parte que fecha a compra. O caixa confere o selo do resumo que o comprador viu */
  fechar(r) {
    const feito = this.loja.fechar(this.compra, this.seloVisto, `${this.compra.id}-sim-${++this.confirmacoes}`);
    if (!feito.ok) {
      if (feito.motivo === 'sem_estoque') return this.esgotou({ esgotou: [feito.sku] }, r);
      r.diz('A sacola mudou depois do resumo. Confere de novo.');
      return this.fechamento(r);
    }
    r.caixa('pedido', { pedido: feito.pedido });
    r.r.eventos.push({ tipo: 'fechou', pedido: feito.pedido });
    return r.pergunta('pagar', 'Embrulhado! O pedido {pedido} está anotado. Falta o pagamento, que aqui é de mentira: toque em Paguei.');
  }

  noPagamento(f, r) {
    if (f.intencao === 'pagar') { const p = this.pagou(); r.r.partes.push(...p.partes); r.r.eventos.push(...p.eventos); r.r.fim = p.fim; return undefined; }
    if (f.intencao === 'desistir' || f.intencao === 'esvaziar' || f.sim === false) {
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
    if (e === 'fechar') return r.diz((this.quaseSim ? 'Não peguei tudo. ' : 'Não entendi. ') + 'O total do resumo é {total}. Posso embrulhar assim?');
    if (e === 'cor' || e === 'tamanho' || e === 'qual') { r.diz('Não entendi.'); return this.andar(r); }
    if (e === 'por' || e === 'menos') return r.diz('Não entendi. É para colocar na sacola? Pode dizer sim ou não.');
    if (e === 'entrega') return r.diz('Não entendi. Pode dizer econômica ou expressa.');
    if (e === 'cep') return r.diz('Não entendi. Me manda só o CEP da entrega.');
    return r.diz('Não entendi. Você pode pedir um produto, perguntar um preço ou dizer que quer fechar a compra.');
  }
}
