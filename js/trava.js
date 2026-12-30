/* Pode embrulhar · a trava de preço: o vendedor não escreve dinheiro nem número. Ele aponta para um dado do caixa, e o caixa escreve.
   No texto do vendedor, toda quantia tem que vir como referência: {total}, {preco:moletom}, {frete:expressa}, {estoque:bone/bege/U}.
   A trava troca cada referência pelo que o caixa diz e barra o texto que traz, fora das referências:
   algarismo; R$, reais e parecidos; porcentagem; "grátis", "de graça", "brinde", "por minha conta"; e número por extenso.
   De número por extenso só passam "um", "uma", "os dois", "as duas", "os três" e a conta de cores e tamanhos ("três tamanhos"),
   que não dizem quantia.
   É uma lista de palavras: pega o deslize, não pega quem quer driblar. É a mesma regra de loja/trava.py, e um teste confere
   que os dois barram as mesmas frases. */

const REFERENCIA = /\{([a-z_]+)(?::([^{}]*))?\}/g;
const AMBOS = /\b(os|as|dos|das|nos|nas|aos|pelos|pelas) (dois|duas|tres)\b/g; // "as duas", "os três": não é quantia
const VARIEDADE = /\b(dois|duas|tres|quatro|cinco|seis) (cores|tamanhos|opcoes|entregas|modelos)\b/g; // "três tamanhos", "duas cores": também não
const PROIBIDO = [
  ['dinheiro', /[$€£¥]|\b(reais|um real|centavos?|um conto|contos|um pila|pilas|um mango|mangos|uma prata|pratas|dolar|dolares|euros?|brl|usd)\b/],
  ['porcentagem', /%|\b(por ?cento|percentual|percentuais|porcentagem|percentagem)\b/],
  ['de graça', new RegExp('\\b(gratis|gratuit[oa]s?|gratuitamente|de graca|sem custo|custo nenhum|sem cobrar|nao cobr[oa]\\w*|cortesia|brindes?|bonus|na faixa'
    + '|por conta da (casa|loja)|por (minha|nossa) conta|presente da casa|(dou|ganha|leva|vai|sai) de presente|isent[oa]s?|isencao'
    + '|eu pago|a gente paga|a loja paga|pag(o|amos|arei|aremos) (o|a|os|as|seu|sua|teu|tua|esse|essa|pelo|pela|todo|toda)|nao (precisa |vai |tem que )?pagar?|nao paga|sem pagar|sem taxa|sem frete|free)\\b')],
  ['número por extenso', new RegExp('\\b(zero|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete'
    + '|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s'
    + '|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil|milhao|milhoes|bilhao|bilhoes|duzias?|metade|dobro|triplo'
    + '|vintao|trintao|cinquentao|cinquentinha|cenzinho|duzentao)\\b')],
];
/* minúsculas, sem acento, e tudo que não é letra, número, $ ou % vira um espaço só */
const limpo = (texto) => texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}$€£¥%]+/gu, ' ').trim();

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
  const fora = partes.filter((p) => typeof p === 'string').join(' ');
  if (fora.includes('{') || fora.includes('}')) return { ok: false, motivo: 'referência', achado: 'chave solta' };
  const algarismo = /\p{N}/u.exec(fora); // qualquer algarismo, de qualquer escrita: 5, ５, ½, Ⅳ
  if (algarismo) return { ok: false, motivo: 'algarismo', achado: algarismo[0] };
  const solto = limpo(fora).replace(AMBOS, '$1').replace(VARIEDADE, '$2');
  for (const [motivo, padrao] of PROIBIDO) {
    const m = padrao.exec(solto);
    if (m) return { ok: false, motivo, achado: m[0] };
  }
  return { ok: true, partes, texto: partes.map((p) => (typeof p === 'string' ? p : p.texto)).join('') };
}
