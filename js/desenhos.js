/* Pode embrulhar · os desenhos das peças. São traços simples, pintados com a cor da variação. */
export const TINTAS = { preto: '#2b2623', branco: '#fbf8f1', marinho: '#253d70', verde: '#66733f', vermelho: '#c23b2e', cinza: '#a3a19c',
  caqui: '#bfa070', amarelo: '#ecc02e', bege: '#dcc8a4', cru: '#ece2cb' };

const CAMISETA = 'M23 6 12 10 3 22l8 6 5-5v27h32V23l5 5 8-6-9-12-11-4c-1 4-5 7-9 7s-8-3-9-7z';
const PECAS = {
  camiseta: (c) => `<path class="peca" fill="${c}" d="${CAMISETA}"/>`,
  listrada: (c) => `<path class="peca" fill="#fbf8f1" d="${CAMISETA}"/><path d="M17 25h30M17 32h30M17 39h30M17 46h30" stroke="${c}" stroke-width="3.4"/><path class="peca-traco" d="${CAMISETA}"/>`,
  moletom: (c) => `<path class="peca" fill="${c}" d="M24 5c2-3 14-3 16 0l12 6 9 16-8 5-5-7v26H16V25l-5 7-8-5 9-16z"/><path class="peca-traco" d="M24 5c0 6 4 10 8 10s8-4 8-10M24 37h16l2 9H22z"/>`,
  bermuda: (c) => `<path class="peca" fill="${c}" d="M13 8h38l4 40H35l-3-22-3 22H9z"/><path class="peca-traco" d="M13 15h38"/>`,
  jaqueta: (c) => `<path class="peca" fill="${c}" d="M24 6l8 5 8-5 12 6 9 16-8 5-5-7v25H16V26l-5 7-8-5 9-16z"/><path class="peca-traco" d="M32 11v40M24 6l-1 9M40 6l1 9"/>`,
  bone: (c) => `<path class="peca" fill="${c}" d="M9 39C9 22 19 11 32 11c12 0 21 9 21 23l-21 5z"/><path class="peca" fill="${c}" d="M30 38l23-4c5 1 8 5 7 9-8 3-22 1-30-5z"/>`,
  meia: (c) => `<g transform="translate(12 1)"><path class="peca" fill="${c}" d="M20 5h13v23l11 9c5 4 3 12-4 12H30c-7 0-11-5-10-11z"/></g><path class="peca" fill="${c}" d="M14 5h13v23l11 9c5 4 3 12-4 12H24c-7 0-11-5-10-11z"/><path class="peca-traco" d="M14 12h13"/>`,
  ecobag: (c) => `<path class="peca-traco" d="M22 23c0-15 20-15 20 0"/><path class="peca" fill="${c}" d="M13 22h38l3 30H10z"/>`,
};

export function desenho(produto, cor) {
  return `<svg viewBox="0 0 64 56" aria-hidden="true">${PECAS[produto](TINTAS[cor])}</svg>`;
}
