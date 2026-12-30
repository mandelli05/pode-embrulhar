/* Pode embrulhar · o caixa: a única parte da loja que sabe preço, estoque, frete, cupom e total.
   O vendedor conversa. Quem faz conta é o caixa, e toda quantia que aparece na conversa sai daqui.
   Dinheiro é sempre um inteiro, em centavos. É a mesma lógica de loja/caixa.py, e um teste confere que os dois dão a mesma conta. */

/* 1234567 vira 'R$ 12.345,67' */
export function reais(centavos) {
  const inteiro = Math.floor(Math.abs(centavos) / 100), resto = Math.abs(centavos) % 100;
  return (centavos < 0 ? '-' : '') + 'R$ ' + String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(resto).padStart(2, '0');
}

/* um número curto que muda quando o texto muda (FNV-1a de 32 bits). Não é criptografia: é a versão do resumo */
export function seloDe(texto) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(texto)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

export const soDigitos = (texto) => String(texto).replace(/\D/g, '');
const inteiro = (n, minimo = 1) => Number.isInteger(n) && n >= minimo;

/* o que é da loja inteira: o catálogo, o estoque e os pedidos */
export class Loja {
  constructor(cadastro) {
    this.cadastro = cadastro;
    this.produtos = new Map(cadastro.produtos.map((p) => [p.id, p]));
    this.quantidades = new Map();
    for (const p of cadastro.produtos) for (const [variacao, quantidade] of Object.entries(p.estoque)) this.quantidades.set(p.id + '/' + variacao, quantidade);
    this.feitos = []; // os pedidos, na ordem
    this.chaves = new Map(); // chave da confirmação -> { numero, compra }
    this.compras = 0;
  }

  /* o nome de uma compra nova. Serve para a chave de uma confirmação nunca valer para a compra de outra pessoa */
  novaCompra() { this.compras += 1; return 'compra-' + this.compras; }

  /* 'camiseta/preto/M' vira o produto, a cor, o tamanho, o nome por extenso e o preço */
  variacao(sku) {
    const partes = String(sku).split('/'), p = partes.length === 3 ? this.produtos.get(partes[0]) : null;
    if (!p || !p.cores.includes(partes[1]) || !p.tamanhos.includes(partes[2])) return null;
    const cor = this.cadastro.cores[partes[1]][p.genero];
    return { sku, produto: p.id, cor: partes[1], tamanho: partes[2], nome: p.nome + ' ' + cor + (partes[2] === 'U' ? '' : ' ' + partes[2]), preco: p.preco };
  }

  /* o que tem na loja, com o preço de cada produto. O vendedor pede esta lista pronta: ele não lê preço */
  vitrine() { return this.cadastro.produtos.map((p) => ({ id: p.id, nome: p.nome, preco: p.preco })); }

  estoque(sku) { return this.quantidades.get(sku) ?? 0; }
  todoOEstoque() { return Object.fromEntries([...this.quantidades].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))); }
  pedido(numero) { return this.feitos.find((p) => p.numero === numero) ?? null; }
  pedidos() { return this.feitos; }

  /* vira pedido o resumo que o comprador viu, e só ele. É aqui, e só aqui, que o estoque baixa.
     `selo` é o do resumo mostrado: se a sacola mudou depois, não fecha. `chave` identifica a confirmação:
     a mesma chave, da mesma compra, devolve o mesmo pedido, sem baixar estoque duas vezes */
  fechar(compra, selo, chave, nome = '') {
    if (this.chaves.has(chave)) {
      const ja = this.chaves.get(chave);
      if (ja.compra !== compra.id) return { ok: false, motivo: 'chave' }; // a chave é de outra compra: não devolve o pedido de outra pessoa
      return { ok: true, pedido: this.pedido(ja.numero), repetido: true };
    }
    if (compra.pedido) return { ok: false, motivo: 'fechada' };
    const r = compra.resumo();
    if (r.falta.length) return { ok: false, motivo: 'falta', falta: r.falta };
    if (selo !== r.selo) return { ok: false, motivo: 'selo' };
    for (const linha of r.linhas) {
      if (this.estoque(linha.sku) < linha.quantidade) return { ok: false, motivo: 'sem_estoque', sku: linha.sku, disponivel: this.estoque(linha.sku) };
    }
    for (const linha of r.linhas) this.quantidades.set(linha.sku, this.estoque(linha.sku) - linha.quantidade);
    const numero = 'PE-' + String(this.feitos.length + 1).padStart(4, '0');
    const pedido = { numero, estado: 'aguardando', nome: String(nome).trim().split(/\s+/).join(' ').slice(0, 60), linhas: r.linhas, itens: r.itens,
      desconto: r.desconto, cupom: r.cupom, cep: r.cep, entrega: r.entregas.find((e) => e.id === r.entrega), frete: r.frete, total: r.total,
      selo: r.selo, pix: 'PIX-DE-MENTIRA-' + numero };
    this.feitos.push(pedido);
    this.chaves.set(chave, { numero, compra: compra.id });
    compra.pedido = numero;
    return { ok: true, pedido, repetido: false };
  }

  /* o pagamento é de mentira: nada é cobrado. Só muda o estado do pedido */
  pagar(numero) {
    const pedido = this.pedido(numero);
    if (!pedido) return { ok: false, motivo: 'nao_existe' };
    if (pedido.estado === 'aguardando') pedido.estado = 'pago';
    return { ok: true, pedido };
  }

  /* pedido que ainda não foi pago pode ser desfeito: o estoque volta */
  desistir(numero) {
    const pedido = this.pedido(numero);
    if (!pedido || pedido.estado !== 'aguardando') return { ok: false, motivo: pedido ? 'pago' : 'nao_existe' };
    pedido.estado = 'desfeito';
    for (const linha of pedido.linhas) this.quantidades.set(linha.sku, this.estoque(linha.sku) + linha.quantidade);
    return { ok: true, pedido };
  }
}

/* uma compra em andamento: a sacola, o CEP, a entrega escolhida e o cupom */
export class Compra {
  constructor(loja, hoje) {
    this.loja = loja; this.hoje = hoje; // hoje é AAAA-MM-DD: serve para a validade dos cupons
    this.id = loja.novaCompra();
    this.sacola = new Map(); // sku -> quantidade, na ordem em que entrou
    this.cepDito = null; this.entregaDita = null; this.cupomDito = null;
    this.pedido = null; // o número do pedido, depois de fechada
  }

  /* põe na sacola. Não reserva nada: o estoque só baixa quando a compra fecha */
  por(sku, quantidade = 1) { return inteiro(quantidade) ? this.mudar(sku, (this.sacola.get(sku) ?? 0) + quantidade) : { ok: false, motivo: 'quantidade' }; }
  tirar(sku) { return this.mudar(sku, 0); }

  mudar(sku, quantidade) {
    if (this.pedido) return { ok: false, motivo: 'fechada' };
    if (!this.loja.variacao(sku)) return { ok: false, motivo: 'nao_existe' };
    if (!inteiro(quantidade, 0)) return { ok: false, motivo: 'quantidade' };
    if (quantidade === 0) { this.sacola.delete(sku); return { ok: true, sku, quantidade: 0 }; }
    const maximo = this.loja.cadastro.maximo_por_item, disponivel = this.loja.estoque(sku);
    if (quantidade > maximo) return { ok: false, motivo: 'maximo', maximo };
    if (quantidade > disponivel) return { ok: false, motivo: 'sem_estoque', sku, disponivel };
    this.sacola.set(sku, quantidade);
    return { ok: true, sku, quantidade };
  }

  cep(texto) {
    if (this.pedido) return { ok: false, motivo: 'fechada' };
    const digitos = soDigitos(texto);
    if (digitos.length !== 8 || !(digitos[0] in this.loja.cadastro.frete.regioes)) return { ok: false, motivo: 'cep_invalido' };
    this.cepDito = digitos;
    return { ok: true, cep: digitos };
  }

  entrega(opcao) {
    if (this.pedido) return { ok: false, motivo: 'fechada' };
    if (!this.cepDito) return { ok: false, motivo: 'falta_cep' };
    if (!Object.hasOwn(this.loja.cadastro.frete.opcoes, opcao)) return { ok: false, motivo: 'nao_existe' };
    this.entregaDita = opcao;
    return { ok: true, entrega: opcao };
  }

  /* um cupom por compra. `null` tira o cupom */
  cupom(codigo) {
    if (this.pedido) return { ok: false, motivo: 'fechada' };
    if (codigo === null) { this.cupomDito = null; return { ok: true, cupom: null }; }
    codigo = String(codigo).toUpperCase().split(/\s+/).join('');
    const regra = Object.hasOwn(this.loja.cadastro.cupons, codigo) ? this.loja.cadastro.cupons[codigo] : null;
    if (!regra) return { ok: false, motivo: 'cupom_invalido' };
    if (regra.validade && this.hoje > regra.validade) return { ok: false, motivo: 'cupom_expirado', validade: regra.validade };
    this.cupomDito = codigo;
    return { ok: true, cupom: codigo };
  }

  /* a conta inteira, do jeito que o comprador tem que ver antes de fechar */
  resumo() {
    const { loja } = this, cadastro = loja.cadastro, linhas = [], esgotou = [];
    for (const [sku, quantidade] of this.sacola) {
      const v = loja.variacao(sku);
      linhas.push({ sku, nome: v.nome, quantidade, preco: v.preco, total: v.preco * quantidade });
      if (!this.pedido && quantidade > loja.estoque(sku)) esgotou.push(sku); // alguém levou antes: não dá mais para fechar assim
    }
    const itens = linhas.reduce((s, x) => s + x.total, 0);

    let cupom = null, desconto = 0, freteDoCupom = false, aviso = null;
    const regra = this.cupomDito ? cadastro.cupons[this.cupomDito] : null;
    if (regra) {
      cupom = { codigo: this.cupomDito, descricao: regra.descricao, vale: true };
      if (regra.tipo === 'percentual') {
        desconto = Math.floor((itens * regra.valor + 50) / 100);
        if ('teto' in regra) desconto = Math.min(desconto, regra.teto);
      } else if (itens >= (regra.minimo ?? 0)) freteDoCupom = true;
      else { cupom.vale = false; aviso = { motivo: 'cupom_minimo', minimo: regra.minimo }; } // o cupom fica na compra, mas ainda não vale
    }

    const entregas = [];
    if (this.cepDito) {
      const regiao = cadastro.frete.regioes[this.cepDito[0]];
      const gratis = itens > 0 && (freteDoCupom || itens >= cadastro.frete.gratis_a_partir_de);
      for (const [opcao, nome] of Object.entries(cadastro.frete.opcoes)) {
        const [preco, dias] = regiao[opcao], deGraca = gratis && opcao === 'economica';
        entregas.push({ id: opcao, nome, preco: deGraca ? 0 : preco, dias, gratis: deGraca });
      }
    }
    // sacola vazia não tem frete: sem item, o total é zero mesmo com a entrega escolhida
    const escolhida = entregas.find((e) => e.id === this.entregaDita), frete = escolhida && linhas.length ? escolhida.preco : null;

    const falta = [['sacola', linhas.length], ['estoque', !esgotou.length], ['cep', this.cepDito], ['entrega', escolhida]].filter(([, tem]) => !tem).map(([x]) => x);
    const total = itens - desconto + (frete ?? 0), entrega = escolhida ? this.entregaDita : null;
    // o selo muda se mudar qualquer coisa que o comprador viu: item, quantidade, preço, cupom, CEP, entrega ou valor
    const selo = seloDe([...linhas.map((x) => `${x.sku}*${x.quantidade}@${x.preco}`), String(itens), this.cupomDito || '-', String(desconto),
      this.cepDito || '-', entrega || '-', frete === null ? '-' : String(frete), String(total)].join('|'));
    return { linhas, itens, cupom, desconto, aviso, cep: this.cepDito, entregas, entrega, frete, total, esgotou, falta, selo };
  }

  /* um dado da compra, pelo nome. É por aqui que toda quantia chega na conversa: o vendedor escreve `{total}` ou
     `{preco:moletom}`, e o número vem daqui. Devolve null se o dado não existe agora.
     { centavos: n, texto: 'R$ 1,00' } para dinheiro, { texto: '...' } para o resto */
  valor(nome, de = null) {
    const { loja } = this, cadastro = loja.cadastro, r = this.resumo();
    const dinheiro = (n, zero = null) => (n === null || n === undefined ? null : { centavos: n, texto: zero && n === 0 ? zero : reais(n) });
    const texto = (x) => (x === null || x === undefined ? null : { texto: String(x) });
    if (nome === 'preco') return loja.produtos.has(de) ? dinheiro(loja.produtos.get(de).preco) : null;
    if (nome === 'linha' || nome === 'qtd') {
      const linha = r.linhas.find((x) => x.sku === de);
      return !linha ? null : nome === 'linha' ? dinheiro(linha.total) : texto(linha.quantidade);
    }
    if (nome === 'itens' || nome === 'total') return r.linhas.length ? dinheiro(r[nome]) : null;
    if (nome === 'desconto') return r.desconto ? dinheiro(r.desconto) : null;
    if (nome === 'frete' || nome === 'dias') {
      const entrega = r.entregas.find((e) => e.id === (de || r.entrega));
      if (!entrega) return null;
      return nome === 'frete' ? dinheiro(entrega.preco, 'grátis') : texto(`${entrega.dias} dias úteis`);
    }
    if (nome === 'gratis') return dinheiro(cadastro.frete.gratis_a_partir_de);
    if (nome === 'falta_gratis') { const falta = cadastro.frete.gratis_a_partir_de - r.itens; return falta > 0 ? dinheiro(falta) : null; }
    if (nome === 'cupom') { const codigo = de || this.cupomDito || ''; return Object.hasOwn(cadastro.cupons, codigo) ? texto(cadastro.cupons[codigo].descricao) : null; }
    if (nome === 'cupom_minimo') return r.aviso ? dinheiro(r.aviso.minimo) : null;
    if (nome === 'cep') return this.cepDito ? texto(this.cepDito.slice(0, 5) + '-' + this.cepDito.slice(5)) : null;
    if (nome === 'pedido') return texto(this.pedido);
    if (nome === 'pix') return this.pedido ? texto('PIX-DE-MENTIRA-' + this.pedido) : null;
    if (nome === 'maximo') return texto(cadastro.maximo_por_item);
    if (nome === 'estoque') return loja.variacao(de) ? texto(loja.estoque(de)) : null;
    return null;
  }
}
