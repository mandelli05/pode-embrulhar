/* Pode embrulhar · a trava de preço: o vendedor não escreve dinheiro. Ele aponta para um dado do caixa, e o caixa escreve o número.
   No texto do vendedor, toda quantia tem que vir como referência: {total}, {preco:moletom}, {frete:expressa}.
   A trava troca cada referência pelo que o caixa diz e barra o texto que traz, fora das referências: algarismo; R$, reais e
   parecidos; porcentagem; "grátis", "de graça", "brinde"; número por extenso de sete para cima, "metade" e "dobro".
   É a mesma regra de loja/trava.py, e um teste confere que os dois barram as mesmas frases. */

const REFERENCIA = /\{([a-z_]+)(?::([^{}]*))?\}/g;
const PROIBIDO = [
  ['algarismo', /\d/],
  ['dinheiro', /r\$|\b(reais|centavos?|contos?|pilas?|mangos?|pratas?|dinheiros?)\b/],
  ['porcentagem', /%|\bpor ?cento\b/],
  ['de graça', /\b(gratis|gratuit[oa]s?|de graca|sem custo|sem cobrar|nao cobro|cortesia|brindes?|na faixa|por conta da casa|presente da casa)\b/],
  ['número por extenso', new RegExp('\\b(sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta'
    + '|cinquenta|cinquentinha|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos'
    + '|setecentos|oitocentos|novecentos|mil|metade|dobro|meia duzia)\\b')],
];
const limpo = (texto) => texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/* confere um texto do vendedor. `valor(nome, de)` é o caixa: devolve o dado ou null.
   { ok: true, partes, texto } com as referências trocadas, ou { ok: false, motivo, achado }.
   Cada parte é um texto ou { ref: 'total', texto: 'R$ 84,80', centavos: 8480 } */
export function conferir(texto, valor) {
  const partes = [];
  let fim = 0;
  for (const m of texto.matchAll(REFERENCIA)) {
    const dado = valor(m[1], m[2] || null);
    if (dado === null || dado === undefined) return { ok: false, motivo: 'referência', achado: m[0] };
    if (m.index > fim) partes.push(texto.slice(fim, m.index));
    partes.push({ ref: m[0].slice(1, -1), ...dado });
    fim = m.index + m[0].length;
  }
  if (fim < texto.length) partes.push(texto.slice(fim));
  const solto = limpo(partes.filter((p) => typeof p === 'string').join(' '));
  if (solto.includes('{') || solto.includes('}')) return { ok: false, motivo: 'referência', achado: 'chave solta' };
  for (const [motivo, padrao] of PROIBIDO) {
    const m = padrao.exec(solto);
    if (m) return { ok: false, motivo, achado: m[0] };
  }
  return { ok: true, partes, texto: partes.map((p) => (typeof p === 'string' ? p : p.texto)).join('') };
}
