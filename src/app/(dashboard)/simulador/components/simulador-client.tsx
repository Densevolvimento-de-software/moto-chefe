'use client'
import { useId, useState, useMemo, type Dispatch, type SetStateAction } from 'react'
import { Label } from '@/components/ui/label'
import { CurrencyInput } from '@/components/ui/currency-input'
import { CreditCard, Link2, Building2, ChevronDown, EyeOff, Wallet } from 'lucide-react'
import { FreteSimulador } from './frete-simulador'
import { SimuladorCasco, BotaoImprimir } from './simulador-casco'
import { abrirImpressao } from '@/lib/abrir-impressao'
import type { ResultadoFrete } from '../actions'
import { fmtBRL } from '@/lib/preco-minimo'
import { creditoDoPix, type PixDoSimulador } from '@/lib/custo-pix'
import { esc } from '@/lib/html'
import { folhaSimulacao } from '@/lib/simulador-impressao'
import { linhasDoSimulador, type LinhaDoSimulador as Linha } from '@/lib/simulador-padrao'

// Financiamento oculto no simulador e no PDF, para todos, a pedido do Luis (#161,
// 15/10/2026). É temporário: para voltar, troque para true. As taxas seguem na Precificação.
const MOSTRAR_FINANCIAMENTO = false

type Modelo = {
  id: string
  nome: string
  valorMinimo: string
  imagemUrl: string | null
}

type Taxas = {
  taxasCartao: Record<string, number>
  taxasDebito: Record<string, number>
  taxasLink: Record<string, number>
  taxasFinanciamento: Record<string, number>
  // Custo do PIX (fração) ou as contas do PIX, quando o custo muda de uma para outra: só informação para a loja, não entra em preço nenhum (#91).
  custoPix: PixDoSimulador
}

type Props = {
  modelos: Modelo[]
  taxas: Taxas
  lojasFrete: { id: string; nome: string; temCep: boolean }[]
  isAdmin: boolean
  lojaUsuarioId: string | null
}

// Tabela de opções com checkboxes opcionais
function TabelaOpcoes({
  linhas, cor, entrada, mostrarTotal = false, labelCredito = 'Financiado',
  selecionados, onToggle,
}: {
  linhas: Linha[]
  cor: string
  entrada: number
  mostrarTotal?: boolean
  labelCredito?: string
  selecionados?: Set<number>
  onToggle?: (parcelas: number) => void
}) {
  if (linhas.length === 0) {
    return <p className="text-sm text-muted-foreground py-4 text-center">Nenhuma opção configurada</p>
  }
  const comCheckbox = !!selecionados && !!onToggle
  return (
    <div className="overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-muted border-b">
          <tr>
            {comCheckbox && <th className="w-8 px-3 py-2" />}
            <th className="text-left px-3 py-2 text-xs text-muted-foreground font-medium">Parcelas</th>
            <th className="text-right px-3 py-2 text-xs text-muted-foreground font-medium">Valor da Parcela</th>
            {mostrarTotal && (
              <th className="text-right px-3 py-2 text-xs text-muted-foreground font-medium">
                Total{entrada > 0 ? ' (s/ entrada)' : ''}
              </th>
            )}
            {!mostrarTotal && entrada > 0 && (
              <th className="text-right px-3 py-2 text-xs text-muted-foreground font-medium">{labelCredito}</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {linhas.map(({ parcelas, credito, parcela }) => {
            const checked = selecionados?.has(parcelas) ?? false
            return (
              <tr
                key={parcelas}
                className={`hover:bg-muted/50 ${comCheckbox ? 'cursor-pointer' : ''} ${checked ? 'bg-info/10' : ''}`}
                onClick={comCheckbox ? () => onToggle!(parcelas) : undefined}
              >
                {comCheckbox && (
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle!(parcelas)}
                      onClick={e => e.stopPropagation()}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                  </td>
                )}
                <td className="px-3 py-2 font-semibold text-foreground">{parcelas}x</td>
                <td className={`px-3 py-2 text-right font-bold ${cor}`}>{fmtBRL(parcela)}</td>
                {mostrarTotal && (
                  <td className="px-3 py-2 text-right text-muted-foreground text-xs">{fmtBRL(credito)}</td>
                )}
                {!mostrarTotal && entrada > 0 && (
                  <td className="px-3 py-2 text-right text-muted-foreground text-xs">{fmtBRL(credito)}</td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {comCheckbox && selecionados!.size > 0 && (
        <p className="px-3 py-1.5 text-xs text-info bg-info/10 border-t">
          {selecionados!.size} opção(ões) selecionada(s) para impressão
        </p>
      )}
    </div>
  )
}

function pct(a: number, b: number) {
  if (!b) return null
  const d = ((b - a) / b) * 100
  return d > 0 ? d.toFixed(0) : null
}

type SecaoSelecionada = {
  titulo: string
  corLabel: string
  corBg: string
  corBorder: string
  corValor: string
  linhas: Linha[]
  selecionados: Set<number>
  comEntrada: boolean
  entrada: number
}

type SecaoSelecionadaOpts = SecaoSelecionada & { labelTotal?: string }

function gerarTabelaSelecionada({ titulo, corLabel, corBg, corBorder, corValor, linhas, selecionados, comEntrada, entrada, labelTotal = 'Total' }: SecaoSelecionadaOpts) {
  const linhasParaImprimir = selecionados.size > 0 ? linhas.filter(l => selecionados.has(l.parcelas)) : []
  if (linhasParaImprimir.length === 0) return ''
  return `
  <div style="margin-bottom:20px">
    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:${corLabel};margin-bottom:10px;border-left:3px solid ${corLabel};padding-left:8px">
      ${esc(titulo)}${comEntrada && entrada > 0 ? ` <span style="font-weight:400;color:var(--muted-foreground)">(entrada: ${fmtBRL(entrada)})</span>` : ''}
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid ${corBorder};border-radius:8px;overflow:hidden">
      <thead>
        <tr style="background:${corBg}">
          <th style="text-align:left;padding:7px 10px;color:${corLabel};font-size:11px">Parcelas</th>
          <th style="text-align:right;padding:7px 10px;color:${corLabel};font-size:11px">Valor da Parcela</th>
          <th style="text-align:right;padding:7px 10px;color:${corLabel};font-size:11px">${esc(labelTotal)}</th>
          ${comEntrada && entrada > 0 ? `<th style="text-align:right;padding:7px 10px;color:${corLabel};font-size:11px">Total (c/ entrada)</th>` : ''}
        </tr>
      </thead>
      <tbody>
        ${linhasParaImprimir.map(({ parcelas, credito, parcela }) => `
        <tr style="border-bottom:1px solid ${corBorder}">
          <td style="padding:8px 10px;font-weight:700;color:${corValor}">${parcelas}x</td>
          <td style="padding:8px 10px;text-align:right;font-weight:700;color:${corValor}">${fmtBRL(parcela)}</td>
          <td style="padding:8px 10px;text-align:right;color:var(--muted-foreground);font-size:11px">${fmtBRL(credito)}</td>
          ${comEntrada && entrada > 0 ? `<td style="padding:8px 10px;text-align:right;color:${corValor};font-weight:600;font-size:12px">${fmtBRL(entrada + credito)}</td>` : ''}
        </tr>`).join('')}
      </tbody>
    </table>
  </div>`
}

function gerarHtmlPrint(
  modelo: Modelo,
  entrada: number,
  linhasCartaoSemEntrada: Linha[],
  linhasCartaoComEntrada: Linha[],
  linhasDebito: Linha[],
  linhasLink: Linha[],
  linhasFinanciamento: Linha[],
  selCartao: Set<number>,
  selDebito: Set<number>,
  selLink: Set<number>,
  selFinanciamento: Set<number>,
  frete: { kmIdaEVolta: number; custo: number } | null,
) {
  const data = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })
  const base = parseFloat(modelo.valorMinimo)

  // Preços de referência sempre sem entrada (valores cheios)
  const cartao21 = linhasCartaoSemEntrada.find(l => l.parcelas === 21)
  const cartao12 = linhasCartaoSemEntrada.find(l => l.parcelas === 12)
  const desc12 = cartao21 && cartao12 ? pct(cartao12.credito, cartao21.credito) : null
  const eco12 = cartao21 && cartao12 ? cartao21.credito - cartao12.credito : null
  const descPix = cartao21 ? pct(base, cartao21.credito) : null
  const ecoPix = cartao21 ? cartao21.credito - base : null

  const linhasCartaoParaPrint = entrada > 0 ? linhasCartaoComEntrada : linhasCartaoSemEntrada

  // Cor de significado por seção: texto 4.5+ sobre o card e sobre o cabeçalho (10%), claro e escuro.
  const tabelasSelecionadas = [
    gerarTabelaSelecionada({ titulo: 'Opções selecionadas: Cartão de Crédito', corLabel: 'var(--info)', corBg: 'color-mix(in srgb, var(--info) 10%, var(--card))', corBorder: 'color-mix(in srgb, var(--info) 30%, var(--card))', corValor: 'var(--info)', linhas: linhasCartaoParaPrint, selecionados: selCartao, comEntrada: true, entrada, labelTotal: 'Total Cartão' }),
    gerarTabelaSelecionada({ titulo: 'Opções selecionadas: Cartão de Débito', corLabel: 'var(--success)', corBg: 'color-mix(in srgb, var(--success) 10%, var(--card))', corBorder: 'color-mix(in srgb, var(--success) 30%, var(--card))', corValor: 'var(--success)', linhas: linhasDebito, selecionados: selDebito, comEntrada: true, entrada, labelTotal: 'Total Débito' }),
    gerarTabelaSelecionada({ titulo: 'Opções selecionadas: Link de Pagamento', corLabel: 'var(--warning)', corBg: 'color-mix(in srgb, var(--warning) 10%, var(--card))', corBorder: 'color-mix(in srgb, var(--warning) 30%, var(--card))', corValor: 'var(--warning)', linhas: linhasLink, selecionados: selLink, comEntrada: true, entrada, labelTotal: 'Total Link' }),
    gerarTabelaSelecionada({ titulo: 'Opções selecionadas: Financiamento', corLabel: 'var(--muted-foreground)', corBg: 'color-mix(in srgb, var(--muted-foreground) 10%, var(--card))', corBorder: 'color-mix(in srgb, var(--muted-foreground) 30%, var(--card))', corValor: 'var(--muted-foreground)', linhas: linhasFinanciamento, selecionados: selFinanciamento, comEntrada: false, entrada, labelTotal: 'Total Financiado' }),
  ].join('')

  const blocoFrete = frete ? `
  <div style="margin-bottom:20px;padding:12px;border-radius:8px;background:var(--muted);border:1px solid var(--border)">
    <div style="font-size:11px;color:var(--muted-foreground)">Frete: ${frete.custo > 0 ? fmtBRL(frete.custo) : 'Grátis'} (${frete.kmIdaEVolta.toFixed(1)} km ida e volta)</div>
    <div style="font-size:13px;font-weight:700;color:var(--foreground);margin-top:2px">Total com frete (PIX): ${fmtBRL(base + frete.custo)}</div>
  </div>` : ''

  // "Com entrada" subsections — só aparecem quando há entrada
  const c21Entrada = entrada > 0 ? linhasCartaoComEntrada.find(l => l.parcelas === 21) : null
  const c12Entrada = entrada > 0 ? linhasCartaoComEntrada.find(l => l.parcelas === 12) : null

  const entradaSubTabela = (linha: Linha | null | undefined, cor: string) => linha ? `
    <div style="margin-top:10px;padding-top:10px;border-top:1px solid ${cor}">
      <div style="font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:5px">Com entrada</div>
      <div style="font-size:14px;font-weight:700;color:var(--foreground)">${fmtBRL(linha.credito)} no cartão</div>
      <div style="font-size:10px;color:var(--muted-foreground);margin-top:2px">${linha.parcelas}x de ${fmtBRL(linha.parcela)}</div>
    </div>` : ''

  return folhaSimulacao({
    modelo,
    dataTexto: data,
    estilos: `    .price-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:20px}
    .price-card{border-radius:12px;padding:16px 12px;text-align:center}
    .price-tabela{background:var(--muted);border:2px solid var(--border)}
    .price-desconto{background:color-mix(in srgb, var(--info) 10%, var(--card));border:2px solid color-mix(in srgb, var(--info) 30%, var(--card))}
    .price-pix{background:color-mix(in srgb, var(--success) 10%, var(--card));border:2px solid color-mix(in srgb, var(--success) 30%, var(--card))}
    .price-label{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;margin-bottom:8px;color:var(--muted-foreground)}
    .price-desconto .price-label{color:var(--info)}
    .price-pix .price-label{color:var(--success)}
    .price-val{font-size:20px;font-weight:700;color:var(--foreground);margin-bottom:4px}
    .price-desconto .price-val{color:var(--info)}
    .price-pix .price-val{color:var(--success)}
    .price-sub{font-size:11px;color:var(--muted-foreground)}
    .price-desconto .price-sub{color:var(--info)}
    .price-pix .price-sub{color:var(--success)}
    .badge{display:inline-block;margin-top:7px;padding:2px 8px;border-radius:20px;font-size:10px;font-weight:700}
    .badge-blue{background:color-mix(in srgb, var(--info) 15%, var(--card));color:var(--info)}
    .badge-green{background:color-mix(in srgb, var(--success) 15%, var(--card));color:var(--success)}
    .eco{font-size:10px;margin-top:3px}
    .price-desconto .eco{color:var(--info)}
    .price-pix .eco{color:var(--success)}
    .entrada-tag{text-align:center;background:var(--muted);border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:16px;font-size:13px;color:var(--muted-foreground)}`,
    corpo: `${entrada > 0 ? `<div class="entrada-tag">Entrada: <strong>${fmtBRL(entrada)}</strong></div>` : ''}

  <div class="price-row">
    <div class="price-card price-tabela">
      <div class="price-label">Valor de Tabela</div>
      <div class="price-val">${cartao21 ? fmtBRL(cartao21.credito) : '—'}</div>
      <div class="price-sub">${cartao21 ? `21x de ${fmtBRL(cartao21.parcela)}` : '21x no cartão'}</div>
      ${entradaSubTabela(c21Entrada, 'var(--border)')}
    </div>
    <div class="price-card price-desconto">
      <div class="price-label">Valor com Desconto</div>
      <div class="price-val">${cartao12 ? fmtBRL(cartao12.credito) : '—'}</div>
      <div class="price-sub">${cartao12 ? `12x de ${fmtBRL(cartao12.parcela)}` : '12x no cartão'}</div>
      ${desc12 ? `<div class="badge badge-blue">${desc12}% de desconto</div>` : ''}
      ${eco12 && eco12 > 0 ? `<div class="eco">Economia de ${fmtBRL(eco12)}</div>` : ''}
      ${entradaSubTabela(c12Entrada, 'color-mix(in srgb, var(--info) 30%, var(--card))')}
    </div>
    <div class="price-card price-pix">
      <div class="price-label">Valor Promocional</div>
      <div class="price-val">${fmtBRL(base)}</div>
      <div class="price-sub">PIX / Dinheiro</div>
      ${descPix ? `<div class="badge badge-green">${descPix}% de desconto</div>` : ''}
      ${ecoPix && ecoPix > 0 ? `<div class="eco">Economia de ${fmtBRL(ecoPix)}</div>` : ''}
    </div>
  </div>

  ${tabelasSelecionadas}

  ${blocoFrete}`,
    rodape: `MOVA · Simulação gerada em ${data} · Valores sujeitos a alteração sem aviso prévio${MOSTRAR_FINANCIAMENTO ? ' · Financiamento sujeito a aprovação de crédito' : ''}`,
  })
}

function DescontoBadge({ pct: pctStr, economia, corBadge, corEcon }: { pct: string | null; economia: number | null; corBadge: string; corEcon: string }) {
  if (!pctStr) return null
  return (
    <div className="mt-2 space-y-0.5">
      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${corBadge}`}>
        {pctStr}% de desconto
      </span>
      {economia !== null && economia > 0 && (
        <p className={`text-[10px] font-semibold ${corEcon}`}>
          Economia de {fmtBRL(economia)}
        </p>
      )}
    </div>
  )
}

/**
 * Rodapé do card do PIX, variante B da #70: o custo do PIX e o que entra na conta. Fica fora do orçamento
 * impresso e do Ctrl+P da tela. Duas linhas num card de 1/3 da largura: por isso não usa o ContaDoPix.
 * Com custos diferentes entre as contas do PIX (#634, PR9) a pergunta "PIX em qual conta?" mora aqui, também só para a loja: sem nada
 * escolhido, sem custo; a conta escolhida dá o custo. A escolha vive só nesta tela (nada gravado, nada lembrado), e o campo fechado
 * corta o fim do texto, por isso o `title` leva o rótulo inteiro.
 */
function RodapeCustoPix({ valor, custoPix }: { valor: number; custoPix: PixDoSimulador }) {
  const [escolhida, setEscolhida] = useState('')
  const idDoCampo = useId()
  const contas = 'contas' in custoPix ? custoPix.contas : null
  const conta = contas && escolhida !== '' ? contas[Number(escolhida)] : undefined
  const taxa = 'taxa' in custoPix ? custoPix.taxa : (conta?.taxa ?? 0)
  if (!contas && taxa <= 0) return null
  const { custo, entra } = creditoDoPix(valor, taxa)
  return (
    <div role="note" aria-label="Só para a loja" className="mt-3 border-t border-dashed border-success/45 pt-2.5 text-left text-xs text-muted-foreground print:hidden">
      <p className="mb-1 flex items-center gap-1.5"><EyeOff aria-hidden className="size-3.5" />Só para a loja, fora do orçamento do cliente</p>
      {contas && (
        <div className="my-2 space-y-1">
          <label htmlFor={idDoCampo} className="block font-medium">PIX em qual conta?</label>
          {/* <select> nativo de propósito: o <Select> do projeto mostra o value cru quando ele difere do rótulo. */}
          <select
            id={idDoCampo}
            value={escolhida}
            title={conta?.rotulo}
            onChange={e => setEscolhida(e.target.value)}
            className="h-11 w-full text-ellipsis rounded-md border border-input bg-transparent px-3 text-sm text-foreground"
          >
            <option value="">Escolha a conta...</option>
            {contas.map((c, i) => <option key={i} value={i} title={c.rotulo}>{c.rotulo}</option>)}
          </select>
        </div>
      )}
      {taxa > 0 && (
        <>
          <p className="flex justify-between gap-4"><span>Custo do PIX</span><span className="tabular-nums">{fmtBRL(custo)}</span></p>
          <p className="flex justify-between gap-4"><span>Entra na conta no PIX</span><span className="font-semibold text-foreground tabular-nums">{fmtBRL(entra)}</span></p>
        </>
      )}
    </div>
  )
}

function PrecosDestaque({
  base, linhasCartaoDestaque, linhasCartaoComEntrada, entrada, custoPix,
}: {
  base: number
  linhasCartaoDestaque: Linha[]
  linhasCartaoComEntrada: Linha[]
  entrada: number
  custoPix: PixDoSimulador
}) {
  const cartao21 = linhasCartaoDestaque.find(l => l.parcelas === 21)
  const cartao12 = linhasCartaoDestaque.find(l => l.parcelas === 12)
  const c21Entrada = entrada > 0 ? linhasCartaoComEntrada.find(l => l.parcelas === 21) : null
  const c12Entrada = entrada > 0 ? linhasCartaoComEntrada.find(l => l.parcelas === 12) : null

  const desc12 = cartao21 && cartao12 ? pct(cartao12.credito, cartao21.credito) : null
  const eco12  = cartao21 && cartao12 ? cartao21.credito - cartao12.credito : null
  const descPix = cartao21 ? pct(base, cartao21.credito) : null
  const ecoPix  = cartao21 ? cartao21.credito - base : null

  return (
    // No celular os três cards empilham (variante B): lado a lado não cabe o rodapé do PIX.
    <div data-precos-destaque className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {/* Valor de Tabela — 21x */}
      <div className="rounded-xl border-2 border-border bg-muted p-4 text-center">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">Valor de Tabela</p>
        {cartao21 ? (
          <>
            <p className="text-lg font-bold text-foreground">{fmtBRL(cartao21.credito)}</p>
            <p className="text-xs text-muted-foreground mt-1">21x de {fmtBRL(cartao21.parcela)}</p>
            {c21Entrada && (
              <div className="mt-2 pt-2 border-t border-border">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-1">Com entrada</p>
                <p className="text-xs font-bold text-foreground">{fmtBRL(c21Entrada.credito)} no cartão</p>
                <p className="text-xs text-muted-foreground">21x de {fmtBRL(c21Entrada.parcela)}</p>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground mt-2">—</p>
        )}
      </div>

      {/* Valor com Desconto — 12x */}
      <div className="rounded-xl border-2 border-info/30 bg-info/10 p-4 text-center">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-info mb-2">Valor com Desconto</p>
        {cartao12 ? (
          <>
            <p className="text-lg font-bold text-info">{fmtBRL(cartao12.credito)}</p>
            <p className="text-xs text-info mt-1">12x de {fmtBRL(cartao12.parcela)}</p>
            <DescontoBadge pct={desc12} economia={eco12} corBadge="bg-info/10 text-info" corEcon="text-info" />
            {c12Entrada && (
              <div className="mt-2 pt-2 border-t border-info/30">
                <p className="text-[10px] text-info uppercase tracking-wide mb-1">Com entrada</p>
                <p className="text-xs font-bold text-info">{fmtBRL(c12Entrada.credito)} no cartão</p>
                <p className="text-xs text-info">12x de {fmtBRL(c12Entrada.parcela)}</p>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-info mt-2">—</p>
        )}
      </div>

      {/* Valor Promocional — PIX/Dinheiro */}
      <div className="rounded-xl border-2 border-success/50 bg-success/10 p-4 text-center">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-success mb-2">Valor Promocional</p>
        <p className="text-lg font-bold text-success">{fmtBRL(base)}</p>
        <p className="text-xs text-success mt-1">PIX / Dinheiro</p>
        <DescontoBadge pct={descPix} economia={ecoPix} corBadge="bg-success/10 text-success" corEcon="text-success" />
        <RodapeCustoPix valor={base} custoPix={custoPix} />
      </div>
    </div>
  )
}

export function SimuladorClient({ modelos, ...resto }: Props) {
  return <SimuladorCasco modelos={modelos}>{modelo => <ResultadoTaxas modelo={modelo} {...resto} />}</SimuladorCasco>
}

export function ResultadoTaxas({ modelo, taxas, lojasFrete, isAdmin, lojaUsuarioId }: Omit<Props, 'modelos'> & { modelo: Modelo }) {
  const [entrada, setEntrada] = useState('')
  const [freteResultado, setFreteResultado] = useState<ResultadoFrete | null>(null)
  const [aberto, setAberto] = useState<Record<string, boolean>>({ cartao: false, debito: false, link: false, financiamento: false })
  const [selCartao, setSelCartao] = useState<Set<number>>(new Set())
  const [selDebito, setSelDebito] = useState<Set<number>>(new Set())
  const [selLink, setSelLink] = useState<Set<number>>(new Set())
  const [selFinanciamento, setSelFinanciamento] = useState<Set<number>>(new Set())
  const toggle = (k: string) => setAberto(prev => ({ ...prev, [k]: !prev[k] }))

  function makeToggle(setter: Dispatch<SetStateAction<Set<number>>>) {
    return (parcelas: number) => setter(prev => {
      const next = new Set(prev)
      if (next.has(parcelas)) { next.delete(parcelas) } else { next.add(parcelas) }
      return next
    })
  }
  const toggleCartao = makeToggle(setSelCartao)
  const toggleDebito = makeToggle(setSelDebito)
  const toggleLink = makeToggle(setSelLink)
  const toggleFinanciamento = makeToggle(setSelFinanciamento)

  const base = modelo ? parseFloat(modelo.valorMinimo) : 0
  const entradaNum = parseFloat(entrada || '0')
  const entradaInvalida = base > 0 && entradaNum >= base

  const linhasCartaoDestaque = useMemo(
    () => modelo ? linhasDoSimulador(taxas.taxasCartao, base, 0, 'maquininha') : [],
    [modelo, base, taxas.taxasCartao]
  )
  const linhasCartao = useMemo(
    () => modelo && !entradaInvalida ? linhasDoSimulador(taxas.taxasCartao, base, entradaNum, 'maquininha') : [],
    [modelo, base, entradaNum, entradaInvalida, taxas.taxasCartao]
  )
  const linhasDebito = useMemo(
    () => modelo && !entradaInvalida ? linhasDoSimulador(taxas.taxasDebito, base, entradaNum, 'maquininha') : [],
    [modelo, base, entradaNum, entradaInvalida, taxas.taxasDebito]
  )
  const linhasLink = useMemo(
    () => modelo && !entradaInvalida ? linhasDoSimulador(taxas.taxasLink, base, entradaNum, 'maquininha') : [],
    [modelo, base, entradaNum, entradaInvalida, taxas.taxasLink]
  )
  const linhasFinanciamento = useMemo(
    () => modelo && !entradaInvalida ? linhasDoSimulador(taxas.taxasFinanciamento, base, entradaNum, 'financiamento') : [],
    [modelo, base, entradaNum, entradaInvalida, taxas.taxasFinanciamento]
  )

  function handlePrint() {
    if (!modelo) return
    const html = gerarHtmlPrint(
      modelo,
      entradaNum,
      linhasCartaoDestaque,
      linhasCartao,
      linhasDebito,
      linhasLink,
      linhasFinanciamento,
      selCartao,
      selDebito,
      selLink,
      MOSTRAR_FINANCIAMENTO ? selFinanciamento : new Set<number>(),
      freteResultado?.ok ? freteResultado : null,
    )
    abrirImpressao(html)
  }

  return (
    <>
            {/* Resumo de preços destacados */}
            <PrecosDestaque
              base={base}
              linhasCartaoDestaque={linhasCartaoDestaque}
              linhasCartaoComEntrada={linhasCartao}
              entrada={entradaInvalida ? 0 : entradaNum}
              custoPix={taxas.custoPix}
            />

            <FreteSimulador
              lojas={lojasFrete}
              isAdmin={isAdmin}
              lojaUsuarioId={lojaUsuarioId}
              onResultado={setFreteResultado}
            />

            {freteResultado?.ok && (
              <p className="text-sm font-medium text-foreground">
                Total com frete (PIX): {fmtBRL(base + freteResultado.custo)}
              </p>
            )}

            {/* Entrada */}
            <div className="max-w-xs space-y-1.5">
              <Label>Entrada (R$) — opcional</Label>
              <CurrencyInput value={entrada} onChange={setEntrada} placeholder="0,00" />
              {entradaInvalida && (
                <p className="text-xs text-destructive">Entrada deve ser menor que o valor mínimo</p>
              )}
            </div>

            {!entradaInvalida && (
              <>
                {/* Cartão — colapsável com checkboxes */}
                <div className="rounded-xl border overflow-hidden">
                  <button
                    onClick={() => toggle('cartao')}
                    className="w-full flex items-center justify-between px-4 py-3 bg-info/10 hover:bg-info/20 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <CreditCard size={15} className="text-info" />
                      <span className="font-semibold text-sm text-info">Cartão de Crédito</span>
                      <span className="text-xs text-info">{linhasCartao.length} opções</span>
                      {selCartao.size > 0 && (
                        <span className="text-xs bg-info text-background px-1.5 py-0.5 rounded-full">
                          {selCartao.size} selecionada(s)
                        </span>
                      )}
                    </div>
                    <ChevronDown size={16} className={`text-info transition-transform ${aberto.cartao ? 'rotate-180' : ''}`} />
                  </button>
                  {aberto.cartao && (
                    <TabelaOpcoes
                      linhas={linhasCartao}
                      cor="text-info"
                      entrada={entradaNum}
                      mostrarTotal
                      selecionados={selCartao}
                      onToggle={toggleCartao}
                    />
                  )}
                </div>

                {/* Débito — colapsável com checkboxes */}
                {linhasDebito.length > 0 && (
                  <div className="rounded-xl border overflow-hidden">
                    <button
                      onClick={() => toggle('debito')}
                      className="w-full flex items-center justify-between px-4 py-3 bg-info/10 hover:bg-info/20 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Wallet size={15} className="text-info" />
                        <span className="font-semibold text-sm text-info">Cartão de Débito</span>
                        <span className="text-xs text-info">{linhasDebito.length} opções</span>
                        {selDebito.size > 0 && (
                          <span className="text-xs bg-info text-background px-1.5 py-0.5 rounded-full">
                            {selDebito.size} selecionada(s)
                          </span>
                        )}
                      </div>
                      <ChevronDown size={16} className={`text-info transition-transform ${aberto.debito ? 'rotate-180' : ''}`} />
                    </button>
                    {aberto.debito && (
                      <TabelaOpcoes
                        linhas={linhasDebito}
                        cor="text-info"
                        entrada={entradaNum}
                        mostrarTotal
                        selecionados={selDebito}
                        onToggle={toggleDebito}
                      />
                    )}
                  </div>
                )}

                {/* Link — colapsável com checkboxes */}
                <div className="rounded-xl border overflow-hidden">
                  <button
                    onClick={() => toggle('link')}
                    className="w-full flex items-center justify-between px-4 py-3 bg-info/10 hover:bg-info/20 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Link2 size={15} className="text-info" />
                      <span className="font-semibold text-sm text-info">Link de Pagamento</span>
                      <span className="text-xs text-info">{linhasLink.length} opções</span>
                      {selLink.size > 0 && (
                        <span className="text-xs bg-info text-background px-1.5 py-0.5 rounded-full">
                          {selLink.size} selecionada(s)
                        </span>
                      )}
                    </div>
                    <ChevronDown size={16} className={`text-info transition-transform ${aberto.link ? 'rotate-180' : ''}`} />
                  </button>
                  {aberto.link && (
                    <TabelaOpcoes
                      linhas={linhasLink}
                      cor="text-info"
                      entrada={entradaNum}
                      mostrarTotal
                      selecionados={selLink}
                      onToggle={toggleLink}
                    />
                  )}
                </div>

                {/* Financiamento — colapsável com checkboxes */}
                {MOSTRAR_FINANCIAMENTO && (
                <div className="rounded-xl border overflow-hidden">
                  <button
                    onClick={() => toggle('financiamento')}
                    className="w-full flex items-center justify-between px-4 py-3 bg-warning/10 hover:bg-warning/20 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Building2 size={15} className="text-warning" />
                      <span className="font-semibold text-sm text-warning">Financiamento</span>
                      <span className="text-xs text-warning">sujeito a aprovação de crédito</span>
                      {selFinanciamento.size > 0 && (
                        <span className="text-xs bg-warning text-background px-1.5 py-0.5 rounded-full">
                          {selFinanciamento.size} selecionada(s)
                        </span>
                      )}
                    </div>
                    <ChevronDown size={16} className={`text-warning transition-transform ${aberto.financiamento ? 'rotate-180' : ''}`} />
                  </button>
                  {aberto.financiamento && (
                    <TabelaOpcoes
                      linhas={linhasFinanciamento}
                      cor="text-warning"
                      entrada={entradaNum}
                      mostrarTotal
                      selecionados={selFinanciamento}
                      onToggle={toggleFinanciamento}
                    />
                  )}
                </div>
                )}

                {(() => {
                  const total = selCartao.size + selDebito.size + selLink.size + selFinanciamento.size
                  return (
                    <div className="flex items-center justify-end gap-3 pt-2">
                      {total > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {total} opção(ões) selecionada(s) serão incluídas no PDF
                        </p>
                      )}
                      <BotaoImprimir onClick={handlePrint} />
                    </div>
                  )
                })()}
              </>
            )}
    </>
  )
}
