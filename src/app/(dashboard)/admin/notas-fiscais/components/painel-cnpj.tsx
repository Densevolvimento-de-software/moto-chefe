'use client'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { EnvioA1 } from './envio-a1'
import { NumeracaoCnpj } from './numeracao-cnpj'
import { LogoDanfeSecao } from './logo-danfe'
import { avisoDeVencimento, faltaNumeracaoDoPainel } from './resumo-cnpj'
import { dataPuraBr, hojeBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { semZerosAEsquerda } from '@/lib/texto'
import { salvarCredencialAction, salvarRegraAction, situacaoNaNgAction } from '../actions'
import type { LinhaCnpj, RegraDoCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import type { Numeracao } from '@/lib/notagateway/numeracao'
import { FRASE_CADASTRO_NAO_LIDO } from '@/lib/notagateway/avisos-cadastro'
import { FileCheck2, AlertTriangle } from 'lucide-react'

type Regra = RegraDoCnpj
const REGRA_VAZIA: Regra = {
  naturezaOperacao: '', cfopInterno: '', cstIcmsInterno: '',
  cfopInterestadual: '', cstIcmsInterestadual: '', aliquotaIcmsInterestadual: '',
  cstPis: '', aliquotaPis: '', cstCofins: '', aliquotaCofins: '',
  cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '', origemFixa: '', ibptFederal: '', ibptEstadual: '',
}

function Campo({ label, valor, onChange, placeholder, dica, largura = '' }: {
  label: string; valor: string; onChange: (v: string) => void
  placeholder?: string; dica?: string; largura?: string
}) {
  return (
    <div className={`space-y-1 ${largura}`}>
      <Label className="text-xs">{label}</Label>
      <Input value={valor} onChange={e => onChange(e.target.value)} placeholder={placeholder} className="font-mono text-sm" />
      {dica && <p className="text-[11px] text-muted-foreground leading-tight">{dica}</p>}
    </div>
  )
}

/** O corpo do painel de um CNPJ: tudo o que ele grava leva o `grupoId` e o `cnpjGrupoId` do CNPJ aberto (#628). */
export function PainelCnpj({ grupoId, c, logoUrl, podeEditarCredencial, onFaltaNumeracao }: {
  grupoId: string; c: LinhaCnpj; logoUrl: string | null; podeEditarCredencial: boolean
  /** O topo do painel mora na lista: é ela que fala "Falta: numeração". */
  onFaltaNumeracao?: (falta: boolean) => void
}) {
  const [ambiente, setAmbiente] = useState<'Homologacao' | 'Producao'>(c.ambienteGravado ?? 'Homologacao')
  const [empresaId, setEmpresaId] = useState('')
  const [trocandoEmpresa, setTrocandoEmpresa] = useState(false)
  const [leitura, setLeitura] = useState(0)
  const [regra, setRegra] = useState<Regra>(c.valoresDaRegra ?? REGRA_VAZIA)
  const [pendCred, startCred] = useTransition()
  const [pendRegra, startRegra] = useTransition()
  const { situacao, corrigirAtual, reler } = useSituacaoNaNg(grupoId, c.cnpjGrupoId, leitura, !!c.ng)
  const faltaNumeracao = faltaNumeracaoDoPainel(situacao, c.ng?.ambiente, podeEditarCredencial)
  useEffect(() => {
    onFaltaNumeracao?.(faltaNumeracao)
    // Fechar o painel ou abrir o de outro CNPJ não deixa a falta de um no topo do outro.
    return () => onFaltaNumeracao?.(false)
  }, [faltaNumeracao, onFaltaNumeracao])

  const setR = (campo: keyof Regra) => (v: string) => setRegra(r => ({ ...r, [campo]: v }))

  const semFicha = c.fichas.total - c.fichas.comFicha

  function salvarCredencial() {
    startCred(async () => {
      try {
        const r = await salvarCredencialAction({
          grupoId, cnpjGrupoId: c.cnpjGrupoId, empresaId, ambiente,
        })
        if (!r.ok) { toast.error(r.erro); return }
        // Outra empresa num CNPJ que já tinha uma: o que foi lido na NG era da antiga. Sem empresa antes, o bloco monta agora e já lê.
        if (c.ng && empresaId.trim()) setLeitura(n => n + 1)
        setEmpresaId('')
        setTrocandoEmpresa(false)
        toast.success('Credencial salva')
        if (r.aviso) toast.warning(r.aviso, { duration: 15000 })
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro ao salvar')
      }
    })
  }

  function salvarRegra() {
    startRegra(async () => {
      try {
        const r = await salvarRegraAction({ grupoId, cnpjGrupoId: c.cnpjGrupoId, ...regra })
        if (!r.ok) { toast.error(r.erro); return }
        toast.success('Regra de saída salva')
        if (r.aviso) toast.warning(r.aviso, { duration: 15000 })
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Erro ao salvar')
      }
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="divide-y">
          {/* Certificado A1: a situação para todos; o envio e a troca, só para o admin_geral (#628) */}
          <div className="px-6 py-5 space-y-3">
            <Situacao
              ok={!!c.a1?.valido}
              titulo="Certificado A1"
              detalhe={c.a1
                ? `${c.a1.titular} · CNPJ ${formatarCpfCnpj(c.a1.cnpj)} · ${c.a1.uf} · ${c.a1.valido ? 'válido até' : 'venceu em'} ${dataPuraBr(c.a1.validoAte)}`
                : 'Nenhum certificado cadastrado para este CNPJ.'}
              aviso={avisoDeVencimento(c.a1, hojeBrt()) ?? undefined}
            />
            {podeEditarCredencial
              ? <EnvioA1 grupoId={grupoId} c={c} />
              : <p className="text-[11px] text-muted-foreground">Só o Admin Geral envia ou troca o certificado.</p>}
          </div>

          {/* Credencial */}
          <div className="px-6 py-5 space-y-3">
            <h3 className="font-medium text-foreground text-sm">Credencial da Nota Gateway</h3>
            {c.ng && <SituacaoDaEmpresa situacao={situacao} />}
            {!podeEditarCredencial ? (
              // Só o admin_geral grava a credencial (#446); o sócio vê se está cadastrada.
              <div className="text-sm space-y-1">
                <p>Empresa na Nota Gateway: {c.ng ? 'cadastrada' : 'ainda não cadastrada'}</p>
                <p>Ambiente: {c.ng ? (c.ng.ambiente === 'Producao' ? 'Produção (nota valendo)' : 'Homologação (teste)') : '-'}</p>
                <p className="text-[11px] text-muted-foreground">Só o Admin Geral altera a credencial da Nota Gateway.</p>
              </div>
            ) : (<>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">Ambiente</Label>
                <select
                  value={ambiente}
                  onChange={e => setAmbiente(e.target.value as 'Homologacao' | 'Producao')}
                  className="w-full border rounded-md px-3 py-2 text-sm bg-card"
                >
                  <option value="Homologacao">Homologação (teste)</option>
                  <option value="Producao">Produção (nota valendo)</option>
                </select>
                <p className="text-[11px] text-muted-foreground">Vai no payload de cada nota.</p>
              </div>
            </div>
            {/* Só de escrita (#446): o id nunca volta para a tela, só se está cadastrado. */}
            <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Empresa na Nota Gateway</span>
                {c.ng
                  ? <Badge variant="secondary">cadastrada</Badge>
                  : <Badge variant="outline" className="text-warning border-warning/50">ainda não cadastrada</Badge>}
              </div>
              {!trocandoEmpresa && (
                <Button variant="secondary" size="sm" onClick={() => setTrocandoEmpresa(true)}>
                  {c.ng ? 'Trocar' : 'Cadastrar'}
                </Button>
              )}
            </div>
            {trocandoEmpresa && (
              <div className="space-y-1 rounded-lg border border-dashed bg-muted/60 p-3">
                <Label className="text-xs">Id da empresa na Nota Gateway</Label>
                <Input value={empresaId} onChange={e => setEmpresaId(e.target.value)} placeholder="cole o id da empresa" className="font-mono text-sm" autoComplete="off" />
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[11px] text-muted-foreground">Ao salvar, o MOVA confere na Nota Gateway se o id é deste CNPJ.</p>
                  <Button variant="ghost" size="sm" onClick={() => { setEmpresaId(''); setTrocandoEmpresa(false) }}>Cancelar</Button>
                </div>
              </div>
            )}
            <Button onClick={salvarCredencial} disabled={pendCred} size="sm">
              {pendCred ? 'Salvando...' : 'Salvar credencial'}
            </Button>
            <NumeracaoCnpj key={leitura} grupoId={grupoId} c={c} situacao={situacao} aoMudarAtual={corrigirAtual} aoReler={reler} />
            </>)}
          </div>

          {/* Regra de saída */}
          <div className="px-6 py-5 space-y-4">
            <div>
              <h3 className="font-medium text-foreground text-sm">Tributação de saída</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                O que a <strong>nossa</strong> nota leva. Não vem do XML de entrada: o CFOP da
                compra é de entrada e a venda tem o seu. Quem define é o contador do CNPJ.
              </p>
            </div>
            {!c.valoresDaRegra && <p className="text-xs text-muted-foreground">Sem regra cadastrada. Preencha do zero: o MOVA não copia a regra de outro CNPJ.</p>}

            <Campo
              label="Natureza da operação" valor={regra.naturezaOperacao} onChange={setR('naturezaOperacao')}
              placeholder="Venda de mercadoria com ST"
            />

            <div className="rounded-lg border bg-muted/60 p-3 space-y-3">
              <p className="text-xs font-medium text-muted-foreground">Venda dentro da UF</p>
              <div className="grid gap-3 md:grid-cols-2">
                <Campo label="CFOP" valor={regra.cfopInterno} onChange={setR('cfopInterno')} placeholder="5405" />
                <Campo label="CST / CSOSN do ICMS" valor={regra.cstIcmsInterno} onChange={setR('cstIcmsInterno')} placeholder="60" dica="60 = ST já recolhida pelo fornecedor" />
              </div>
            </div>

            <div className="rounded-lg border bg-muted/60 p-3 space-y-3">
              <p className="text-xs font-medium text-muted-foreground">Venda para fora da UF</p>
              <div className="grid gap-3 md:grid-cols-2">
                <Campo label="CFOP" valor={regra.cfopInterestadual} onChange={setR('cfopInterestadual')} placeholder="6404" />
                <Campo label="CST / CSOSN do ICMS" valor={regra.cstIcmsInterestadual} onChange={setR('cstIcmsInterestadual')} placeholder="00" />
                <Campo label="Alíquota ICMS (%)" valor={regra.aliquotaIcmsInterestadual} onChange={setR('aliquotaIcmsInterestadual')} placeholder="12.00" dica="Vazio = sem ICMS destacado" />
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Campo label="CST PIS" valor={regra.cstPis} onChange={setR('cstPis')} placeholder="01" />
              <Campo label="Alíquota PIS (%)" valor={regra.aliquotaPis} onChange={setR('aliquotaPis')} placeholder="0.65" />
              <Campo label="CST COFINS" valor={regra.cstCofins} onChange={setR('cstCofins')} placeholder="01" />
              <Campo label="Alíquota COFINS (%)" valor={regra.aliquotaCofins} onChange={setR('aliquotaCofins')} placeholder="3.00" />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Campo label="CST IPI" valor={regra.cstIpi} onChange={setR('cstIpi')} placeholder="99" />
              <Campo label="CST IBS/CBS" valor={regra.cstIbsCbs} onChange={setR('cstIbsCbs')} placeholder="000" dica="Reforma tributária" />
              <Campo label="Class. trib. IBS/CBS" valor={regra.classTribIbsCbs} onChange={setR('classTribIbsCbs')} placeholder="000001" dica="Obrigatória: 6 números. O código vem do contador" />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <Campo label="Tributos aprox. federal (%)" valor={regra.ibptFederal} onChange={setR('ibptFederal')} placeholder="31.60" dica="Tabela do IBPT" />
              <Campo label="Tributos aprox. estadual (%)" valor={regra.ibptEstadual} onChange={setR('ibptEstadual')} placeholder="12.00" dica="Lei da Transparência" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Origem da mercadoria</Label>
              <select
                value={regra.origemFixa}
                onChange={e => setRegra(r => ({ ...r, origemFixa: e.target.value }))}
                className="w-full border rounded-md px-3 py-2 text-sm bg-card sm:max-w-md"
              >
                <option value="">Pela nota de entrada de cada moto (1 sai como 2; 0, 2 e 4 iguais)</option>
                <option value="0">Sempre 0 — Nacional</option>
                <option value="1">Sempre 1 — Estrangeira, importação direta</option>
                <option value="2">Sempre 2 — Estrangeira, mercado interno</option>
                <option value="3">Sempre 3 — Nacional, mais de 40% de conteúdo importado</option>
                <option value="4">Sempre 4 — Nacional, produzida conforme PPB</option>
              </select>
              <p className="text-[11px] text-muted-foreground leading-tight">
                As motos entram com origem 0, 1, 2 e 4 conforme o fornecedor. Fixar um valor é o
                que o Bling faz hoje (sempre 0); usar a real espelha a nota de entrada.
              </p>
            </div>

            <Button onClick={salvarRegra} disabled={pendRegra} size="sm">
              {pendRegra ? 'Salvando...' : 'Salvar tributação'}
            </Button>
          </div>

          <LogoDanfeSecao grupoId={grupoId} c={c} logoUrl={logoUrl} />

          {/* Fichas fiscais do estoque */}
          <div className="px-6 py-4">
            <Situacao
              ok={semFicha === 0}
              titulo="Fichas fiscais do estoque"
              detalhe={`${c.fichas.comFicha} de ${c.fichas.total} motos`}
              aviso={semFicha > 0 ? `${semFicha} sem ficha. Confira na emissão.` : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * O que a Nota Gateway diz da empresa do CNPJ, lido quando o painel abre e de novo quando a empresa é cadastrada ou trocada com ele aberto (N13): a lista nunca chama a NG,
 * e o resto do painel aparece sem esperar por ela. `lerAgora` é falso enquanto o CNPJ não tem empresa. Devolve nulo enquanto lê.
 */
function useSituacaoNaNg(grupoId: string, cnpjGrupoId: string, leitura: number, lerAgora: boolean) {
  const chave = `${grupoId}/${cnpjGrupoId}/${leitura}`
  const [guardada, setGuardada] = useState<{ chave: string; situacao: SituacaoNaNg } | null>(null)
  useEffect(() => {
    if (!lerAgora) return
    // Só a resposta da leitura desta chave vale: se o painel passou para outro CNPJ ou outra empresa, a que chega depois é descartada.
    let vale = true
    situacaoNaNgAction(grupoId, cnpjGrupoId)
      .catch((): SituacaoNaNg => ({ ok: false, erro: FRASE_CADASTRO_NAO_LIDO }))
      .then(r => { if (vale) setGuardada({ chave, situacao: r }) })
    return () => { vale = false }
  }, [grupoId, cnpjGrupoId, leitura, lerAgora, chave])

  // A releitura mais nova é a que vale: o que uma gravação devolve depois dela, ou outra releitura, a torna velha.
  const sequencia = useRef(0)

  /** O que a NG tem agora num ambiente, vindo da resposta de uma gravação: o cartão passa a mostrar isso sem esperar outra leitura. */
  const corrigirAtual = useCallback((ambiente: ConfigNotaGateway['ambiente'], atual: Numeracao | null) => {
    sequencia.current++
    setGuardada(g => {
      if (g?.chave !== chave || !g.situacao.ok || !g.situacao.numeracao) return g
      const antes = g.situacao.numeracao[ambiente]
      // A última do MOVA lida é da série que a NG tinha; em outra série ela não vale até uma nova leitura. "001" da NG e "1" da gravação são a mesma série.
      const ultimaDoMova = atual && semZerosAEsquerda(antes.atual?.serie) === semZerosAEsquerda(atual.serie) ? antes.ultimaDoMova : null
      return { chave, situacao: { ...g.situacao, numeracao: { ...g.situacao.numeracao, [ambiente]: { ...antes, atual, ultimaDoMova } } } }
    })
  }, [chave])

  /** Lê de novo depois de uma gravação ou de uma recusa que trouxe a numeração da NG, sem desmontar nada: a última do MOVA da série nova e o outro ambiente vêm daqui. Se falhar, fica o que a resposta devolveu. */
  const reler = useCallback(() => {
    const minha = ++sequencia.current
    situacaoNaNgAction(grupoId, cnpjGrupoId)
      .then(r => {
        if (r.ok && r.numeracao && minha === sequencia.current) setGuardada(g => (g?.chave === chave ? { chave, situacao: r } : g))
      })
      .catch(() => {})
  }, [grupoId, cnpjGrupoId, chave])

  return { situacao: guardada?.chave === chave ? guardada.situacao : null, corrigirAtual, reler }
}

function SituacaoDaEmpresa({ situacao }: { situacao: SituacaoNaNg | null }) {
  if (!situacao) return null
  if (!situacao.ok) return <p className="text-sm text-warning">{situacao.erro}</p>
  return (
    <>
      {situacao.aviso && <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">{situacao.aviso}</p>}
      {situacao.simples !== null && <p className="text-sm">Simples Nacional na NG: {situacao.simples ? 'Sim' : 'Não'}</p>}
    </>
  )
}

function Situacao({ ok, titulo, detalhe, aviso }: { ok: boolean; titulo: string; detalhe: string; aviso?: string }) {
  return (
    <div className={`rounded-lg border p-3 ${ok ? 'border-border bg-card' : 'border-warning/30 bg-warning/5'}`}>
      <div className="flex items-center gap-1.5">
        {ok ? <FileCheck2 size={14} className="text-success" /> : <AlertTriangle size={14} className="text-warning" />}
        <span className="text-xs font-medium text-foreground">{titulo}</span>
      </div>
      <p className="text-xs text-muted-foreground mt-1">{detalhe}</p>
      {aviso && <p className="text-xs text-warning mt-0.5">{aviso}</p>}
    </div>
  )
}
