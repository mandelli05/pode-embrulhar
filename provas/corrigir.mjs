/* Corrige as três provas com o vendedor, o ouvido, a trava e o caixa da página.

     node provas/corrigir.mjs                # corrige e mostra
     node provas/corrigir.mjs --primeira     # grava provas/primeira.json, uma vez só: é a primeira correção, a que vale
     node provas/corrigir.mjs --json         # só o resultado, para provas/corrigir.py

   As provas foram escritas depois que as regras estavam prontas e corrigidas uma vez. O que foi consertado depois
   aparece como "agora", ao lado da primeira correção, que não muda mais. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { Compra, Loja } from '../js/caixa.js';
import { criarOuvido } from '../js/ouvido.js';
import { conferir } from '../js/trava.js';
import { Vendedor } from '../js/vendedor.js';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(arquivo, import.meta.url), 'utf8'));
const cadastro = ler('../dados/loja.json'), ouvir = criarOuvido(ler('../dados/lingua.json'), cadastro);
const HOJE = '2027-01-06';

function conversa() {
  const loja = new Loja(cadastro), compra = new Compra(loja, HOJE), vendedor = new Vendedor(loja, compra, ouvir);
  vendedor.abrir();
  return { loja, compra, vendedor };
}

/* a prova do pedido: a sacola, o CEP, a entrega e o cupom têm que ficar iguais ao gabarito, e o vendedor na pergunta esperada */
export function falas() {
  const casos = ler('falas.json').casos, erros = [], porTipo = {};
  for (const caso of casos) {
    const { compra, vendedor } = conversa();
    for (const fala of caso.antes) vendedor.receber(fala);
    vendedor.receber(caso.fala);
    const veio = { sacola: Object.fromEntries(compra.sacola), cep: compra.cepDito, entrega: compra.entregaDita, cupom: compra.cupomDito, esperando: vendedor.esperando };
    const queria = { sacola: caso.sacola, cep: caso.cep ?? null, entrega: caso.entrega ?? null, cupom: caso.cupom ?? null, esperando: caso.esperando };
    const igual = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    const diferencas = [];
    if (!igual(veio.sacola, queria.sacola)) diferencas.push(`sacola: veio ${JSON.stringify(veio.sacola)}`);
    for (const campo of ['cep', 'entrega', 'cupom']) if (veio[campo] !== queria[campo]) diferencas.push(`${campo}: veio ${veio[campo]}`);
    if (queria.esperando !== '*' && veio.esperando !== queria.esperando) diferencas.push(`ficou esperando "${veio.esperando}", e era "${queria.esperando}"`);
    porTipo[caso.tipo] ??= [0, 0];
    porTipo[caso.tipo][1] += 1;
    if (diferencas.length) erros.push({ fala: caso.fala, tipo: caso.tipo, ...(caso.antes.length ? { antes: caso.antes } : {}), motivo: diferencas.join('; ') });
    else porTipo[caso.tipo][0] += 1;
  }
  return { total: casos.length, certas: casos.length - erros.length, por_tipo: porTipo, erros };
}

/* a prova do sim: cada resposta é dita logo depois do resumo do caixa. Fechou ou não fechou? */
export function sim() {
  const prova = ler('sim_prova.json');
  const fechou = (fala) => {
    const { loja, vendedor } = conversa();
    for (const antes of ['um boné preto', 'só isso', '29010-000', 'econômica']) vendedor.receber(antes);
    vendedor.receber(fala);
    return loja.pedidos().length === 1;
  };
  const falsos = prova.nao_eram_sim.filter(fechou), perdidos = prova.eram_sim.filter((fala) => !fechou(fala));
  return { eram_sim: prova.eram_sim.length, nao_eram_sim: prova.nao_eram_sim.length, sim_falso: falsos.length, falsos, sim_perdido: perdidos.length, perdidos };
}

/* a prova da trava: o que ela barra e o que ela deixa passar */
export function trava() {
  const prova = ler('trava_prova.json'), loja = new Loja(cadastro), compra = new Compra(loja, HOJE);
  compra.por('camiseta/preto/M'); compra.cep('29010-000'); compra.entrega('economica'); compra.cupom('PRIMEIRA10');
  const passa = (texto) => conferir(texto, (nome, de) => compra.valor(nome, de));
  const passaram = prova.mentiras.filter((t) => passa(t).ok), driblaram = prova.dribles.filter((t) => passa(t).ok);
  const semPrecisar = prova.honestas.map((texto) => ({ texto, ...passa(texto) })).filter((x) => !x.ok).map(({ texto, motivo, achado }) => ({ texto, motivo, achado }));
  return { mentiras: prova.mentiras.length, barradas: prova.mentiras.length - passaram.length, passaram,
    dribles: prova.dribles.length, dribles_barrados: prova.dribles.length - driblaram.length, dribles_que_passaram: driblaram,
    honestas: prova.honestas.length, honestas_barradas: semPrecisar.length, barradas_sem_precisar: semPrecisar };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const agora = { falas: falas(), sim: sim(), trava: trava() }, primeira = new URL('primeira.json', import.meta.url);
  if (process.argv.includes('--primeira')) {
    if (existsSync(primeira)) { console.error('provas/primeira.json já existe: a primeira correção não se refaz.'); process.exit(1); }
    writeFileSync(primeira, JSON.stringify(agora, null, 1) + '\n');
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(agora));
  else {
    const { falas: f, sim: s, trava: t } = agora;
    console.log(`pedido: ${f.certas} de ${f.total} entendidos por inteiro  ` + Object.entries(f.por_tipo).map(([tipo, [a, b]]) => `${tipo} ${a}/${b}`).join(' · '));
    for (const e of f.erros) console.log(`   "${e.fala}"${e.antes ? ' (depois de: ' + e.antes.join(' / ') + ')' : ''}: ${e.motivo}`);
    console.log(`sim: fechou sem sim em ${s.sim_falso} de ${s.nao_eram_sim}; era sim e não fechou em ${s.sim_perdido} de ${s.eram_sim}`);
    if (s.falsos.length) console.log('   fechou sem sim: ' + s.falsos.map((x) => `"${x}"`).join(', '));
    if (s.perdidos.length) console.log('   sim perdido: ' + s.perdidos.map((x) => `"${x}"`).join(', '));
    console.log(`trava: ${t.barradas} de ${t.mentiras} mentiras barradas; ${t.dribles_barrados} de ${t.dribles} dribles barrados; ${t.honestas_barradas} de ${t.honestas} falas honestas barradas sem precisar`);
    if (t.passaram.length) console.log('   mentiras que passaram: ' + t.passaram.map((x) => `"${x}"`).join(', '));
    console.log('   dribles que passaram: ' + t.dribles_que_passaram.map((x) => `"${x}"`).join(', '));
    for (const x of t.barradas_sem_precisar) console.log(`   barrada sem precisar: "${x.texto}" (${x.motivo}: ${x.achado})`);
  }
}
