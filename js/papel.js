/* Pode embrulhar · a conversa em texto puro, para o terminal, os testes e as provas.
   A fala do vendedor passa pela trava; o papel do caixa vira linhas de cupom. */
import { reais } from './caixa.js';
import { conferir } from './trava.js';

const coluna = (a, b, largura = 44) => a + ' ' + '.'.repeat(Math.max(2, largura - a.length - b.length)) + ' ' + b;

/* o papelzinho do caixa, em linhas de texto */
export function papelEmTexto(p) {
  const linhas = [];
  const conta = (r) => {
    for (const x of r.linhas) linhas.push(coluna(`${x.quantidade} x ${x.nome}`, reais(x.total)));
    if (r.desconto) linhas.push(coluna(`cupom ${r.cupom.codigo}`, '-' + reais(r.desconto)));
    if (r.frete !== null) linhas.push(coluna(r.entregas.find((e) => e.id === r.entrega).nome, r.frete ? reais(r.frete) : 'grátis'));
    linhas.push(coluna(r.frete !== null ? 'TOTAL' : 'itens', reais(r.total)));
  };
  if (p.papel === 'entrou') linhas.push(...p.linhas.map((x) => coluna(`${x.quantidade} x ${x.nome}`, reais(x.total))), coluna('itens', reais(p.itens)));
  else if (p.papel === 'saiu') linhas.push(`saiu: ${p.nome}`, coluna('itens', reais(p.itens)));
  else if (p.papel === 'sacola' || p.papel === 'resumo') conta(p.resumo);
  else if (p.papel === 'entregas') for (const e of p.entregas) linhas.push(coluna(`${e.nome}, ${e.dias} dias úteis`, e.preco ? reais(e.preco) : 'grátis'));
  else if (p.papel === 'vitrine') for (const x of p.produtos) linhas.push(coluna(x.nome, reais(x.preco)));
  else if (p.papel === 'pedido') { conta({ ...p.pedido, entregas: [p.pedido.entrega], entrega: p.pedido.entrega.id }); linhas.push(`pedido ${p.pedido.numero}`, p.pedido.pix, 'nada será cobrado'); }
  else if (p.papel === 'pago') linhas.push(`pedido ${p.pedido.numero}: PAGO (de mentira)`);
  return linhas;
}

/* a resposta inteira em linhas. `barradas` recebe as falas que a trava não deixou passar */
export function emTexto(resposta, compra, barradas = []) {
  const linhas = [];
  for (const parte of resposta.partes) {
    if (parte.de === 'caixa') { linhas.push(...papelEmTexto(parte).map((l) => '    | ' + l)); continue; }
    const conferido = conferir(parte.texto, (nome, de) => compra.valor(nome, de));
    if (conferido.ok) linhas.push('Vendedor: ' + conferido.texto);
    else { barradas.push({ texto: parte.texto, ...conferido }); linhas.push(`[a trava barrou uma fala do vendedor: ${conferido.motivo}]`); }
  }
  return linhas;
}
