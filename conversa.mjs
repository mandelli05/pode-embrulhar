/* Compra pelo terminal, com o mesmo vendedor e o mesmo caixa da página.

     node conversa.mjs                      # você escreve, o vendedor responde
     node conversa.mjs "quero uma camiseta preta M" "só isso" "29010-000" "econômica" "pode embrulhar" "paguei"
*/
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Compra, Loja } from './js/caixa.js';
import { criarOuvido } from './js/ouvido.js';
import { emTexto } from './js/papel.js';
import { Vendedor } from './js/vendedor.js';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(arquivo, import.meta.url), 'utf8'));
const cadastro = ler('dados/loja.json'), loja = new Loja(cadastro), compra = new Compra(loja, new Date().toISOString().slice(0, 10));
const vendedor = new Vendedor(loja, compra, criarOuvido(ler('dados/lingua.json'), cadastro));
const mostrar = (resposta) => console.log(emTexto(resposta, compra).join('\n'));
const ouvir = (fala) => mostrar(/^paguei\W*$/i.test(fala.trim()) && vendedor.esperando === 'pagar' ? vendedor.pagou() : vendedor.receber(fala));

mostrar(vendedor.abrir());
const falas = process.argv.slice(2);
if (falas.length) {
  for (const fala of falas) { console.log('Você: ' + fala); ouvir(fala); }
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  while (!vendedor.fim) {
    const fala = (await rl.question('Você: ')).trim();
    if (!fala) break;
    ouvir(fala);
  }
  rl.close();
}
