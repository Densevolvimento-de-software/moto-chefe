import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { cnpjsDoGrupo, getGrupoAtivo } from '@/lib/grupo'
import { grupoTemVariosCnpjs, rotuloDoCnpj } from '@/lib/grupo-cnpj'
import { formatarCpfCnpj } from '@/lib/documento'
import { estadoDoGrupo, leituraPorCnpj } from '@/lib/queries/leitura-sefaz'
import { listarNotasRecebidas, type NotaRecebida } from '@/lib/queries/nfe-recebidas'
import { avisosDaLeitura, fraseDoCstat, fraseDoUltimoErro, fraseSemCertificado } from '@/lib/sefaz/frases-leitura'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { AlertTriangle, Radar } from 'lucide-react'
import { RadarFiltros } from './components/radar-filtros'
import { NotaDownloads } from './components/nota-downloads'
import { AtualizarSefaz } from './components/atualizar-sefaz'
import { PainelLeitura, type LinhaLeitura } from './components/painel-leitura'
import { cstatNormal, podeConsultar } from '@/lib/sefaz/nsu'
import { dataEHoraBrt, diaBrt, diaValido } from '@/lib/data-venda'

// cStat "bom" é só um destes dois: 138 (documento localizado) ou 137 (nenhum
// documento — fila em dia). Qualquer outro (656 — consumo indevido, rejeição,
// etc.) significa que a sincronização não está fluindo normal, mesmo que
// `ultimo_erro` esteja nulo — foi exatamente o caso real de hoje: cStat 656
// gravado com sucesso (o INSERT não falhou), `ultimo_erro` nulo, e a tela
// não dizia nada de errado.
// A atualização (actions.ts) roda `sincronizarCnpj` neste mesmo segmento, e o
// laço de drenagem tem orçamento de 45s. Com o padrão da plataforma a action
// morreria antes de terminar um backlog — e morrer no meio não perde nota
// (cada iteração commita), mas devolve erro na cara de quem clicou. 60s é o
// teto do plano Hobby.
export const maxDuration = 60

const brl = (v: string | null) =>
  v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type SearchParams = { de?: string; ate?: string; emitente?: string; busca?: string; pendentes?: string; cnpj?: string }

function Situacao({ n }: { n: NotaRecebida }) {
  return n.situacao === 'cancelada'
    ? <Badge variant="secondary" className="text-xs">Cancelada</Badge>
    : n.jaLancada
      ? <Badge variant="outline" className="text-xs border-success/50 text-success bg-success/10">Já lançada</Badge>
      : <Badge variant="outline" className="text-xs border-warning/50 text-warning bg-warning/10">Não lançada</Badge>
}

// O CNPJ do grupo que recebeu a nota: razão social em cima e o CNPJ embaixo (só o CNPJ quando o cadastro não tem razão social).
function QuemRecebeu({ razao, cnpj }: { razao: string | null; cnpj: string }) {
  return (
    <>
      <p className="text-sm">{razao ?? cnpj}</p>
      {razao && <p className="text-xs text-muted-foreground tabular-nums">{cnpj}</p>}
    </>
  )
}

export default async function RadarFiscalPage({
  searchParams,
}: { searchParams: Promise<SearchParams> }) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/radar-fiscal')) redirect('/dashboard')

  const params = await searchParams
  // AAAA-MM-DD ou nada — formato solto (não validado a fundo) só vira filtro
  // quando os dois lados do período vêm preenchidos; qualquer coisa fora
  // desse formato (ou dentro do formato mas inexistente no calendário, tipo
  // "9999-99-99" ou "2026-02-30") cai no ::timestamptz do banco e quebraria
  // a página inteira — Server Component sem try/catch. Regra da casa é
  // avisar, não travar: data ruim ignora o filtro (some do período aplicado,
  // não derruba a tela) em vez de propagar o erro do Postgres. Uma URL colada
  // à mão é o jeito real disso acontecer; o <input type="date"> não produz.
  // diaValido (@/lib/data-venda) confere o dia no calendário.
  const deBruta = params.de
  const ateBruta = params.ate
  const de = diaValido(deBruta) ? deBruta : ''
  const ate = diaValido(ateBruta) ? ateBruta : ''
  const periodoInvalido = (deBruta !== undefined && !diaValido(deBruta)) || (ateBruta !== undefined && !diaValido(ateBruta))
  const emitente = params.emitente ?? ''
  const busca = params.busca ?? ''
  const soNaoLancadas = params.pendentes === '1'

  const grupo = await getGrupoAtivo(usuario)
  const cnpjs = (await cnpjsDoGrupo(grupo.contaId, grupo.id)).sort((a, b) => rotuloDoCnpj(a).localeCompare(rotuloDoCnpj(b)))
  // 2 ou mais CNPJs (o inativo conta: as notas dele seguem na lista): coluna do CNPJ, filtro e leitura da SEFAZ por CNPJ.
  const varios = grupoTemVariosCnpjs(cnpjs)
  // O id da URL só vale se for de um CNPJ deste grupo (a lista já vem com a Conta no where). De outra Conta, inexistente ou lixo:
  // o filtro é ignorado e a tela avisa, como no período inválido.
  const cnpjFiltrado = varios ? cnpjs.find(c => c.id === params.cnpj) : undefined
  const cnpjInvalido = varios && params.cnpj !== undefined && !cnpjFiltrado
  const quem = new Map(cnpjs.map(c => [c.id, { razao: c.razaoSocial?.trim() || null, cnpj: formatarCpfCnpj(c.cnpj) }]))
  const quemRecebeu = (n: NotaRecebida) => quem.get(n.cnpjGrupoId ?? '') ?? { razao: null, cnpj: '—' }

  const [notas, sync, leitura] = await Promise.all([
    listarNotasRecebidas(grupo.id, {
      de: de || undefined,
      ate: ate || undefined,
      emitente: emitente || undefined,
      busca: busca || undefined,
      soNaoLancadas,
      comCnpj: varios,
      cnpjGrupoId: cnpjFiltrado?.id,
    }),
    varios ? null : estadoDoGrupo(grupo.id),
    varios ? leituraPorCnpj(grupo.id) : null,
  ])
  const linhas: LinhaLeitura[] = !leitura ? [] : cnpjs.map(c => {
    const estado = leitura.estados.get(c.id) ?? null
    const proximaConsultaEm = estado?.proximaConsultaEm ?? null
    return {
      id: c.id,
      ...quem.get(c.id)!,
      ativo: c.ativo,
      semCertificado: leitura.comA1.has(c.id) ? null : fraseSemCertificado(cnpjs, leitura.comA1, c.id),
      // Sem cStat e sem erro gravados (linha criada só pela janela) não houve leitura nem tentativa.
      ultimaLeitura: estado && (estado.ultimoCstat !== null || estado.ultimoErro) ? dataEHoraBrt(estado.atualizadoEm) : null,
      comErro: !!estado?.ultimoErro,
      proximaConsultaEmIso: proximaConsultaEm?.toISOString() ?? null,
      liberadoNoServidor: podeConsultar({ proximaConsultaEm }, new Date()),
      avisos: avisosDaLeitura(estado),
    }
  })
  const vazio = cnpjFiltrado ? `Nenhuma nota recebida por ${cnpjFiltrado.razaoSocial?.trim() || formatarCpfCnpj(cnpjFiltrado.cnpj)} no período` : 'Nenhuma nota recebida no período'
  // Com 2 ou mais CNPJs e nenhuma nota, a lista é um cartão só com a frase: a tabela de 7 colunas, mesmo vazia, passa da largura do celular.
  const soAFrase = varios && notas.length === 0

  const pendentes = notas.filter(n => !n.jaLancada && n.situacao !== 'cancelada')

  // C3(b): sinaliza "a SEFAZ recusou" quando o último cStat não é dos bons —
  // independente de `ultimo_erro`, que só é preenchido em falha de rede/
  // certificado, não em cStat de rejeição (a chamada "deu certo", só que a
  // SEFAZ recusou/bloqueou). Sem `sync` (grupo nunca sincronizou), o card
  // "Última sincronização" abaixo já diz "ainda não rodou" — não duplica aqui.
  //
  // O tempo desde a última leitura NÃO entra mais nesta conta: não existe mais
  // cron, a consulta só sai quando alguém clica, e ficar dias sem clicar é uso
  // normal — não é sintoma de nada quebrado. Alertar por tempo aqui viraria um
  // banner vermelho permanente, que é como um aviso deixa de ser lido.
  const sefazRecusou = sync != null && (sync.ultimoCstat == null || !cstatNormal(sync.ultimoCstat))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Notas Recebidas — {grupo.nome}</h1>
        <p className="text-muted-foreground text-sm">
          {varios ? (
            'Toda NF-e emitida contra os CNPJs do grupo, direto da SEFAZ. A consulta não roda sozinha: cada CNPJ tem o próprio Atualizar e espera 1 hora entre uma leitura e outra. A SEFAZ só entrega notas dos últimos 90 dias.'
          ) : (
            <>
              Toda NF-e emitida contra o CNPJ do grupo, direto da SEFAZ. A consulta não roda sozinha:
              ela sai quando você clica em &quot;Atualizar leitura da SEFAZ&quot;, e alcança os últimos
              90 dias — nota mais antiga que isso a SEFAZ não distribui mais.
            </>
          )}
        </p>
      </div>

      <RadarFiltros
        deInicial={de} ateInicial={ate} emitenteInicial={emitente} buscaInicial={busca}
        cnpjs={varios ? cnpjs : undefined} cnpjInicial={cnpjFiltrado?.id}
      />

      {periodoInvalido && (
        <p className="flex gap-2 text-sm text-warning bg-warning/10 border border-warning/30 rounded-lg px-4 py-3">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>Período informado na URL é inválido — ignorado. Mostrando o período padrão.</span>
        </p>
      )}

      {cnpjInvalido && (
        <p className="flex gap-2 text-sm text-warning bg-warning/10 border border-warning/30 rounded-lg px-4 py-3">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>O CNPJ informado no endereço da página não é deste grupo. Mostrando todos os CNPJs.</span>
        </p>
      )}

      {sync?.ultimoErro && (
        <p className="flex gap-2 text-sm text-warning bg-warning/10 border border-warning/30 rounded-lg px-4 py-3">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>{fraseDoUltimoErro(sync.ultimoErro)}</span>
        </p>
      )}

      {sefazRecusou && sync && (
        <p className="flex gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-lg px-4 py-3">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>{fraseDoCstat(sync.ultimoCstat, sync.ultimoErro ? null : sync.atualizadoEm.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), 'A tela')}</span>
        </p>
      )}

      <div className={`grid gap-4 ${varios ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
        <Card><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground uppercase tracking-wide">Notas no período</p>
          <p className="text-xl font-bold mt-1">{notas.length}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground uppercase tracking-wide">Não lançadas</p>
          <p className="text-xl font-bold text-warning mt-1">{pendentes.length}</p>
        </CardContent></Card>
        {!varios && <Card><CardContent className="pt-4">
          <p className="text-xs text-muted-foreground uppercase tracking-wide">Última sincronização</p>
          <p className="text-sm mt-1 text-foreground">
            {sync?.atualizadoEm
              ? sync.atualizadoEm.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
              : 'ainda não rodou'}
          </p>
          <div className="mt-3">
            <AtualizarSefaz
              proximaConsultaEmIso={sync?.proximaConsultaEm?.toISOString() ?? null}
              liberadoNoServidor={podeConsultar({ proximaConsultaEm: sync?.proximaConsultaEm ?? null }, new Date())}
            />
          </div>
        </CardContent></Card>}
      </div>

      {varios && <PainelLeitura linhas={linhas} />}

      <p className="text-xs text-muted-foreground">
        &quot;Já lançada&quot; casa pelo número da nota (não pelo CNPJ do emitente) com o que está registrado no
        estoque — duas notas de emitentes diferentes com o mesmo número podem marcar &quot;já lançada&quot; por
        engano, escondendo uma nota pendente de verdade.
      </p>

      <Card className={varios && notas.length > 0 ? 'hidden lg:flex' : undefined}>
        <CardContent className="p-0">
          {soAFrase && <p className="px-4 py-8 text-center text-muted-foreground">{vazio}</p>}
          {!soAFrase && <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Emissão</TableHead>
                {varios && <TableHead>CNPJ que recebeu</TableHead>}
                <TableHead>Emitente</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Número</TableHead>
                <TableHead className="pr-4">Situação</TableHead>
                <TableHead className="pr-4">Baixar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {notas.map(n => (
                <TableRow key={n.chave}>
                  <TableCell className="pl-4 text-sm text-muted-foreground whitespace-nowrap">
                    {n.dataEmissao.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
                  </TableCell>
                  {varios && <TableCell><QuemRecebeu {...quemRecebeu(n)} /></TableCell>}
                  <TableCell>
                    <p className="font-medium text-sm">{n.emitenteNome}</p>
                    <p className="text-xs text-muted-foreground">{n.emitenteCnpj}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{brl(n.valor)}</TableCell>
                  {/* A chave de 44 dígitos não diz nada pra quem olha — o número é o que
                      aparece no documento, no e-mail do fornecedor e no cadastro da moto.
                      A chave continua acessível no title (mouse por cima), pra consultar
                      no portal da SEFAZ ou conferir. */}
                  <TableCell className="font-mono text-xs text-muted-foreground" title={n.chave}>
                    {n.numeroNota}
                  </TableCell>
                  <TableCell className="pr-4"><Situacao n={n} /></TableCell>
                  <TableCell className="pr-4">
                    <NotaDownloads chave={n.chave} temXml={n.temXml} />
                  </TableCell>
                </TableRow>
              ))}
              {notas.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-12">
                    <Radar size={32} className="mx-auto mb-2 opacity-20" />
                    {vazio}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>}
        </CardContent>
      </Card>

      {varios && notas.length > 0 && (
        <ul className="space-y-3 lg:hidden">
          {notas.map(n => (
            <li key={n.chave} className="space-y-2 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium">{n.emitenteNome}</span>
                <Situacao n={n} />
              </div>
              <div className="flex justify-between gap-2 text-muted-foreground">
                <span>Nota {n.numeroNota} · {diaBrt(n.dataEmissao)}</span>
                <span className="font-semibold text-foreground">{brl(n.valor)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Recebida por</span>
                <div className="text-right"><QuemRecebeu {...quemRecebeu(n)} /></div>
              </div>
              <NotaDownloads chave={n.chave} temXml={n.temXml} tamanho="toque" />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
