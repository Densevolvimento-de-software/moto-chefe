import { dataPuraBr, hojeBrt } from '@/lib/data-venda'
import { centavos } from '@/lib/centavos'
import { esc } from '@/lib/html'
import { fmtBRL } from '@/lib/preco-minimo'
import { linhasValidas, precoDaLinha, quantidadeDaLinha, type ItemLinha, type PecaDaLinha } from '@/lib/itens-peca'

/** Constante própria: a do contrato de adesão é outra coisa. */
export const DIAS_VALIDADE_ORCAMENTO_PECAS = 7
export const CLIENTE_NAO_INFORMADO = 'Não informado'

export type PecaDoOrcamento = PecaDaLinha & { id: string; nome: string }
export type LinhaDoOrcamento = { nome: string; quantidade: number; unitario: number; subtotal: number }

/**
 * As linhas e o total que a folha mostra. Cada linha arredonda ao centavo antes de somar, para o total bater com o
 * que está impresso (`totalDosItens` soma sem arredondar). A tela do orçamento usa estas mesmas funções, não as de
 * `itens-peca` para subtotal e total.
 */
export function linhasDoOrcamento(
  itens: readonly ItemLinha[],
  pecas: readonly PecaDoOrcamento[],
  { podeDefinirPreco }: { podeDefinirPreco: boolean },
): LinhaDoOrcamento[] {
  return linhasValidas(itens).flatMap(item => {
    const peca = pecas.find(p => p.id === item.pecaId)
    if (!peca) return []
    // Só gestor muda o preço: o valor que vier no estado de quem não pode é ignorado.
    const unitario = centavos(precoDaLinha(podeDefinirPreco ? item : { ...item, valor: '' }, peca))
    const quantidade = quantidadeDaLinha(item)
    return [{ nome: peca.nome, quantidade, unitario, subtotal: centavos(unitario * quantidade) }]
  })
}

export const totalDoOrcamento = (linhas: readonly LinhaDoOrcamento[]) => centavos(linhas.reduce((s, l) => s + l.subtotal, 0))

/** Razão social do grupo; sem ela, o nome do grupo. */
export const nomeDoEmitente = (grupo: { razaoSocial: string | null; nome: string }) => grupo.razaoSocial?.trim() || grupo.nome

export type DadosDaFolha = {
  /** Número do orçamento no grupo: a folha só existe depois de gravada. */
  numero: number
  razaoSocial: string
  loja: { nome: string; endereco: string } | null
  /** Data de hoje em Brasília, AAAA-MM-DD: a casca chama `hojeBrt()`. */
  hoje: string
  cliente: string
  linhas: readonly LinhaDoOrcamento[]
}

export type OrcamentoGravado = {
  numero: number
  razaoSocial: string
  lojaNome: string
  lojaEndereco: string
  clienteNome: string | null
  alteradoEm: Date
  itens: readonly { descricao: string; quantidade: number; valorUnitario: string }[]
}

/**
 * Orçamento gravado → dados da folha. A gravação e o reabrir (3b) usam esta mesma função, para a folha
 * reimpressa sair igual à emitida: a data é a da última alteração, em Brasília.
 */
export function dadosDaFolhaGravada(o: OrcamentoGravado): DadosDaFolha {
  return {
    numero: o.numero,
    razaoSocial: o.razaoSocial,
    loja: o.lojaNome ? { nome: o.lojaNome, endereco: o.lojaEndereco } : null,
    hoje: hojeBrt(o.alteradoEm),
    cliente: o.clienteNome ?? '',
    linhas: o.itens.map(i => {
      const unitario = centavos(Number(i.valorUnitario))
      return { nome: i.descricao, quantidade: i.quantidade, unitario, subtotal: centavos(unitario * i.quantidade) }
    }),
  }
}

export function folhaOrcamentoPecas(d: DadosDaFolha): string {
  const data = esc(dataPuraBr(d.hoje))
  const cliente = esc(d.cliente.trim() || CLIENTE_NAO_INFORMADO)
  const linhas = d.linhas
    .map(l => `<tr><td>${esc(l.nome)}</td><td class="n">${l.quantidade}</td><td class="n">${fmtBRL(l.unitario)}</td><td class="n">${fmtBRL(l.subtotal)}</td></tr>`)
    .join('')
  const endereco = d.loja?.endereco.trim()
  const loja = d.loja ? `<div class="mut">${esc(d.loja.nome)}</div>${endereco ? `<div class="mut">${esc(endereco)}</div>` : ''}` : ''
  // As cores são var(--x): quem abre a janela ou a prévia troca pelos valores do tema claro.
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Orçamento de peças</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Arial,sans-serif;padding:32px;color:var(--foreground);background:var(--card);font-size:14px;max-width:640px;margin:0 auto}
    .topo{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:2px solid var(--foreground)}
    .emit{font-weight:700;font-size:15px;overflow-wrap:anywhere}
    .mut{font-size:12px;color:var(--muted-foreground);overflow-wrap:anywhere}
    .titulo{text-align:right}
    .titulo h1{font-size:20px}
    .rot{margin-top:16px;font-size:11px;color:var(--muted-foreground)}
    table{width:100%;border-collapse:collapse;margin-top:14px}
    th,td{border:1px solid var(--border);padding:8px;text-align:left;overflow-wrap:break-word}
    th{background:var(--muted);font-size:12px}
    .n{text-align:right;white-space:nowrap}
    .total td{font-weight:700;background:var(--muted)}
    .total td:last-child{color:var(--success)}
    .val{margin-top:14px;font-weight:700}
    @media (max-width: 480px){body{padding:16px}th,td{padding:6px}td:first-child{overflow-wrap:anywhere}.titulo h1{font-size:17px}}
    .aviso{margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:11px;color:var(--muted-foreground)}
  </style>
</head>
<body>
  <div class="topo">
    <div><div class="emit">${esc(d.razaoSocial)}</div>${loja}</div>
    <div class="titulo"><h1>Orçamento de peças</h1><div class="mut">Nº ${d.numero} · ${data}</div></div>
  </div>
  <div class="rot">Cliente</div>
  <div>${cliente}</div>
  <table>
    <tr><th>Peça</th><th class="n">Qtd</th><th class="n">Unit.</th><th class="n">Subtotal</th></tr>
    ${linhas}
    <tr class="total"><td colspan="3">Total</td><td class="n">${fmtBRL(totalDoOrcamento(d.linhas))}</td></tr>
  </table>
  <p class="val">Válido por ${DIAS_VALIDADE_ORCAMENTO_PECAS} dias, a partir de ${data}.</p>
  <p class="aviso">Orçamento, não é venda nem reserva de estoque. Preços e disponibilidade podem mudar depois do prazo.</p>
</body>
</html>`
}
