'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Plus, Pencil, X } from 'lucide-react'
import { toast } from 'sonner'
import { criarGrupoAction, editarGrupoAction, rotulosDosIdsAction } from '../actions'
import { AVISO_OUTRO_CNPJ, ehRecusaDoMp } from '@/lib/mercadopago/frases'
import { ehRecusaDoCnpj } from '@/lib/grupo-cnpj'
import { emLista } from '@/lib/texto'
import { chavePropriaAposSalvar } from '@/lib/pix-contas-liberadas'
import { FALHA_AO_ROTULAR, NAO_ENCONTRADO } from '@/lib/rotulos-contas-mcp'
import { CamposDoCnpj, CNPJ_EM_BRANCO, type CnpjNovo } from '../../components/campos-do-cnpj'
import { CamposDaLoja, LOJA_EM_BRANCO } from '../../components/campos-da-loja'
import { BotaoDaLista } from './botao-da-lista'
import { CartaoDoCnpjNovo, CnpjsDoGrupo, cnpjsMudados, digitadosDosSalvos, type CnpjDoGrupoNaTela } from './cnpjs-do-grupo'

type Grupo = {
  id: string
  nome: string
  ativo: boolean
  blingClientId: string | null
  // O Client Secret do Bling não vem para cá — só se existe (#1035). O valor não trafega para o navegador.
  blingSecretConfigurado: boolean
  // A chave do mcp.ai não vem para cá — só se ela existe e um resumo dela
  // (host + últimos caracteres). É credencial de acesso a dado bancário; o
  // valor não trafega para o navegador.
  mcpaiConfigurado: boolean
  mcpaiResumo: string | null
  // Ids de contas de outro CNPJ liberadas para a tela PIX (#236). Não é segredo: volta inteiro para a tela.
  mcpaiContasPixIds: string[]
  // Do Mercado Pago, só se há credencial e os 3 últimos dígitos da conta: o token não sai do servidor.
  mpConectado: boolean
  mpFinal: string | null
  /** O titular da conta é de outro CNPJ (comparado no servidor; o documento não vem para cá). */
  mpOutroCnpj: boolean
  sigla: string | null
  /** Os CNPJs do grupo e se a chave de vários CNPJs vale para ele: a lista de grupos os lê no servidor, só para o admin_geral. */
  cnpjs: CnpjDoGrupoNaTela[]
  variosCnpjs: boolean
  /** Chave do Open Finance por conta ligada e grupo convertido (#634, PR10a): a URL e os IDs do PIX ficam na página do Open Finance do grupo, não aqui. */
  openFinanceNaPagina: boolean
}

export type ContaOpcao = { id: string; nome: string; grupos: string[] }

type Props = {
  modo: 'criar' | 'editar'
  inicial?: Grupo
  /** Só na criação: Contas existentes para o grupo nascer dentro (#199). */
  contas?: ContaOpcao[]
  open?: boolean
  onOpenChange?: (v: boolean) => void
}

// A loja nasce com o grupo, e o CEP que o mapa não achou deixa o frete sem cálculo: avisa como o Nova Loja.
const AVISO_CEP_NAO_LOCALIZADO = 'Grupo criado, mas não foi possível localizar o CEP da loja no mapa. O frete não poderá ser calculado até ajustar o endereço.'
const TITULO_DO_BLOCO = 'text-xs font-medium uppercase tracking-wide text-muted-foreground'

/** Linhas dos campos de ID em texto para a action: sem espaço nas pontas e sem linha vazia (o servidor valida cada ID). */
const textoDosIdsPix = (linhas: readonly string[]) => linhas.map(l => l.trim()).filter(Boolean).join(', ')

export function GrupoDialog({ modo, inicial, contas = [], open, onOpenChange }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  // No Editar de um grupo que lê o Open Finance por conta, a URL e os IDs não são daqui: somem da tela e o Salvar não os manda (o servidor também os recusa).
  const urlNaPagina = modo === 'editar' && !!inicial?.openFinanceNaPagina

  // O que o grupo tem salvo (vazio no Novo Grupo). O Editar volta a isto ao fechar sem salvar, e depois do Salvar acompanha a lista recarregada.
  const salvosDoGrupo = { nome: inicial?.nome ?? '', sigla: inicial?.sigla ?? '', ativo: inicial?.ativo ?? true, blingClientId: inicial?.blingClientId ?? '' }
  const [nome, setNome] = useState(salvosDoGrupo.nome)
  // Vazio = Conta nova com o nome do grupo (padrão).
  const [contaId, setContaId] = useState('')
  const contaEscolhida = contas.find(c => c.id === contaId)
  const [sigla, setSigla] = useState(salvosDoGrupo.sigla)
  // Só no Novo Grupo: o CNPJ da empresa e a 1ª loja, nos campos de admin/components. O grupo não guarda CNPJ (#632).
  const [cnpjNovo, setCnpjNovo] = useState(CNPJ_EM_BRANCO)
  const [loja, setLoja] = useState(LOJA_EM_BRANCO)
  const [ativo, setAtivo] = useState(salvosDoGrupo.ativo)
  const [blingClientId, setBlingClientId] = useState(salvosDoGrupo.blingClientId)
  // O Secret salvo não volta para a tela: o campo começa sempre vazio (vazio mantém o atual) e "Remover" apaga o ID e o Secret ao salvar, como no mcp.ai e no Mercado Pago.
  const [blingClientSecret, setBlingClientSecret] = useState('')
  const [blingRemover, setBlingRemover] = useState(false)
  const reporDoGrupo = () => { setNome(salvosDoGrupo.nome); setSigla(salvosDoGrupo.sigla); setAtivo(salvosDoGrupo.ativo); setBlingClientId(salvosDoGrupo.blingClientId); setBlingClientSecret(''); setBlingRemover(false) }
  // Começa sempre vazio, mesmo na edição: o valor salvo não chega aqui. Vazio
  // significa "mantém o que está lá".
  const [mcpaiEndpointUrl, setMcpaiEndpointUrl] = useState('')
  const [mcpaiRemover, setMcpaiRemover] = useState(false)
  const idsPixSalvos = inicial?.mcpaiContasPixIds ?? []
  const [linhasPix, setLinhasPix] = useState(idsPixSalvos)
  // O diálogo segue montado quando a lista é recarregada depois do Salvar: sem acompanhar a prop, reabrir mostraria
  // os ids antigos e o próximo Salvar desfaria a liberação (ajuste de estado durante o render, como a doc do React).
  // Compara pelo texto porque a prop chega como array novo a cada render; id não tem vírgula (lerIdsContasPix).
  const [idsPixVistos, setIdsPixVistos] = useState(idsPixSalvos.join(','))
  if (idsPixVistos !== idsPixSalvos.join(',')) {
    setIdsPixVistos(idsPixSalvos.join(','))
    setLinhasPix(idsPixSalvos)
  }
  // O que a chave PRÓPRIA já salva enxerga no mcp.ai (id -> rótulo), lido ao abrir o Editar (#253). Vale também
  // para o ID digitado e ainda não salvo. Falha ou chave ainda não salva: sem rótulo, os campos seguem como estão.
  const consultaRotulos = open && modo === 'editar' && !!inicial?.mcpaiConfigurado && !urlNaPagina
  const idDoGrupo = inicial?.id
  const [rotulos, setRotulos] = useState<ReadonlyMap<string, string> | null>(null)
  const [erroRotulos, setErroRotulos] = useState<string | null>(null)
  useEffect(() => {
    if (!consultaRotulos || !idDoGrupo) return
    let descartado = false
    rotulosDosIdsAction(idDoGrupo).then(r => {
      if (descartado) return
      setRotulos(r.ok ? new Map(r.dados.map(x => [x.id, x.texto])) : null)
      setErroRotulos(r.ok ? null : r.erro)
    }).catch(() => {
      if (!descartado) setErroRotulos(FALHA_AO_ROTULAR)
    })
    return () => { descartado = true }
  }, [consultaRotulos, idDoGrupo])
  // Como o mcp.ai: começa vazio, vazio mantém, remover apaga ao salvar.
  const [mpToken, setMpToken] = useState('')
  const [mpRemover, setMpRemover] = useState(false)
  // O que está digitado em cada CNPJ do grupo (Editar). Esse e os campos do grupo acompanham a lista recarregada depois do Salvar, pelo
  // mesmo motivo dos ids do PIX (e porque o servidor ajusta o que recebe: nome e Bling aparados, sigla em maiúsculas).
  const salvosDosCnpjs = digitadosDosSalvos(inicial?.cnpjs ?? [])
  const salvosEmTexto = JSON.stringify([salvosDoGrupo, salvosDosCnpjs])
  const [salvosVistos, setSalvosVistos] = useState(salvosEmTexto)
  const [digitadosDosCnpjs, setDigitadosDosCnpjs] = useState(salvosDosCnpjs)
  // "Cadastrar CNPJ" (só no Editar, com a chave ligada): o cartão novo no fim da lista. Nulo = fechado. O Salvar do rodapé o grava; um CNPJ novo por Salvar.
  const [cartaoNovo, setCartaoNovo] = useState<CnpjNovo | null>(null)
  // Só o Desistir devolve o foco ao botão que reaparece no lugar do cartão; Cancelar e Salvar fecham o diálogo e o foco não vai para dentro dele.
  const botaoCadastrarRef = useRef<HTMLButtonElement>(null)
  const devolverFocoAoBotao = useRef(false)
  useEffect(() => {
    if (cartaoNovo === null && devolverFocoAoBotao.current) {
      devolverFocoAoBotao.current = false
      botaoCadastrarRef.current?.focus()
    }
  }, [cartaoNovo])
  if (salvosVistos !== salvosEmTexto) {
    setSalvosVistos(salvosEmTexto)
    reporDoGrupo()
    setDigitadosDosCnpjs(salvosDosCnpjs)
  }
  // Recusa do servidor: fica à vista no rodapé e o diálogo não fecha.
  const [erro, setErro] = useState<string | null>(null)
  // Abre sozinha quando já há integração: o "Configurada" e o "Remover chave" ficam à vista.
  const integracaoConfigurada = !!(inicial?.blingClientId || inicial?.blingSecretConfigurado || (inicial?.mcpaiConfigurado && !urlNaPagina) || inicial?.mpConectado)
  const [integracoesAbertas, setIntegracoesAbertas] = useState(integracaoConfigurada)

  // O diálogo de editar é o mesmo componente entre aberturas: ao fechar, o que era desta abertura (credencial
  // colada, remoção marcada, recusa) não pode valer na próxima.
  function mudarAberto(aberto: boolean) {
    if (!aberto) {
      setMcpaiEndpointUrl(''); setMcpaiRemover(false); setLinhasPix(idsPixSalvos); setRotulos(null); setErroRotulos(null)
      setMpToken(''); setMpRemover(false); setDigitadosDosCnpjs(salvosDosCnpjs); setCartaoNovo(null)
      // Cancelar descarta tudo no Editar (D2). O Novo Grupo mantém o digitado: só é limpo depois de criar.
      if (modo === 'editar') reporDoGrupo()
      setErro(null)
    }
    onOpenChange?.(aberto)
  }

  // As remoções marcadas, para o título das integrações; a ordem é a de antes (Open Finance e Mercado Pago), com o Bling por último.
  const remocoesPendentes = [mcpaiRemover && 'chave do Open Finance', mpRemover && 'credencial do Mercado Pago', blingRemover && 'credencial do Bling'].filter((r): r is string => !!r)

  // Recusa do Mercado Pago fica embaixo do campo dele (protótipo V1); as outras, no rodapé.
  const erroDoMp = erro !== null && ehRecusaDoMp(erro)
  // A recusa sobre o número do CNPJ vai ao rodapé e deixa o campo CNPJ em vermelho (protótipo, estados 3 e 4); mudar um campo do CNPJ a tira.
  const erroDoCnpj = erro !== null && ehRecusaDoCnpj(erro)

  // Mesma regra do servidor: id de conta só vale com chave própria depois de salvar (colar chave liga, remover desliga).
  const chavePropria = chavePropriaAposSalvar({ jaTinha: !!inicial?.mcpaiConfigurado, chaveNova: mcpaiEndpointUrl.trim() !== '', remover: mcpaiRemover })

  async function handleSalvar() {
    const criando = modo === 'criar'
    // No Editar só o nome é obrigatório: a frase é a do servidor (`exigirNome`), não a que manda preencher o que é opcional.
    if (!nome.trim() || (criando && (!cnpjNovo.cnpj.trim() || !loja.nome.trim() || !loja.cidade.trim() || !loja.endereco.trim()))) {
      toast.error(criando ? 'Preencha todos os campos' : 'Nome obrigatório')
      return
    }
    if (cartaoNovo && !cartaoNovo.cnpj.trim()) {
      toast.error('CNPJ obrigatório')
      return
    }
    setLoading(true)
    setErro(null)
    try {
      const dados = { nome, ativo, blingClientId, blingClientSecret, sigla }
      const doMcpai = { mcpaiEndpointUrl, mcpaiRemover }
      // Na página do Open Finance o pedido nem leva a URL, a remoção e os IDs: ausente o servidor não mexe, e o vazio apagaria os IDs.
      const doMcpaiNoEditar = urlNaPagina ? {} : { ...doMcpai, mcpaiContasPix: chavePropria ? textoDosIdsPix(linhasPix) : '' }
      // As actions devolvem a recusa como valor: lançada, ela some no build de produção (#404).
      const r = criando
        ? await criarGrupoAction({ ...dados, ...doMcpai, ...cnpjNovo, loja, contaId: contaId || null })
        : await editarGrupoAction(inicial!.id, { ...dados, ...doMcpaiNoEditar, blingRemover, mpToken, mpRemover, cnpjs: cnpjsMudados(inicial!.cnpjs, salvosDosCnpjs, digitadosDosCnpjs), ...(cartaoNovo ? { cnpjNovo: cartaoNovo } : {}) })
      if (!r.ok) {
        setErro(r.erro)
        return
      }
      const aviso = 'aviso' in r.dados ? r.dados.aviso : null
      const semMapa = 'geocodificado' in r.dados && !r.dados.geocodificado && loja.cep.trim() !== ''
      if (semMapa) toast.warning(AVISO_CEP_NAO_LOCALIZADO)
      else toast.success(criando ? 'Grupo criado!' : 'Grupo atualizado!')
      if (aviso) toast.warning(aviso, { duration: 15000 })
      mudarAberto(false)
      // O diálogo segue montado entre aberturas: depois de criar, reabrir mostra o formulário vazio (o que `mudarAberto` limpa não entra aqui).
      if (criando) {
        reporDoGrupo(); setContaId(''); setCnpjNovo(CNPJ_EM_BRANCO); setLoja(LOJA_EM_BRANCO); setIntegracoesAbertas(false)
      }
      router.refresh()
    } catch {
      setErro('Não deu para salvar agora. Tente de novo.')
    } finally {
      setLoading(false)
    }
  }

  // Enquanto salva, Esc e clique fora não fecham: a resposta que chegasse depois voltaria na próxima abertura.
  return (
    <Dialog open={open} onOpenChange={aberto => { if (aberto || !loading) mudarAberto(aberto) }}>
      {/* Corpo rola por dentro e o rodapé fica fixo: com os dados de contrato e as
          integrações, o formulário passa da altura de telas baixas (#313). */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-1rem)] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b py-4 pr-12 pl-4 sm:pl-6">
          <DialogTitle>{modo === 'criar' ? 'Novo Grupo' : 'Editar Grupo'}</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {/* Novo Grupo: cada bloco é um grupo com o título por nome; sem isso, o leitor de tela anuncia o "Nome" do grupo e o da loja sem dizer de quem é cada um. */}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2" role={modo === 'criar' ? 'group' : undefined} aria-labelledby={modo === 'criar' ? 'grupo-bloco-grupo-titulo' : undefined}>
            {modo === 'criar' && <p id="grupo-bloco-grupo-titulo" className={`${TITULO_DO_BLOCO} sm:col-span-2`}>Grupo</p>}
            <div className="space-y-1.5">
              <Label htmlFor="grupo-nome" className="text-xs">Nome *</Label>
              <Input id="grupo-nome" value={nome} onChange={e => setNome(e.target.value)} placeholder="Ex: BH" className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grupo-sigla" className="text-xs">Sigla</Label>
              <Input
                id="grupo-sigla"
                value={sigla}
                onChange={e => setSigla(e.target.value)}
                maxLength={6}
                placeholder="Ex: BH"
                className="h-9 text-sm"
              />
              <p className="text-[11px] text-muted-foreground">No seletor de empresa, no lugar da cidade. Até 6 caracteres.</p>
            </div>
            {modo === 'criar' && (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="grupo-conta" className="text-xs">Conta</Label>
                {/* <select> nativo: o do design system mostraria o id da Conta no lugar do nome. */}
                <select
                  id="grupo-conta"
                  value={contaId}
                  onChange={e => { setErro(null); setContaId(e.target.value) }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">Conta nova</option>
                  {contas.map(c => (
                    <option key={c.id} value={c.id}>{c.nome} ({c.grupos.length} {c.grupos.length === 1 ? 'grupo' : 'grupos'})</option>
                  ))}
                </select>
                {/* Os grupos da Conta escolhida ficam embaixo, e não na opção: com muitos, a opção ficava ilegível. */}
                {contaEscolhida && contaEscolhida.grupos.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {contaEscolhida.grupos.map(g => (
                      <span key={g} className="rounded-sm border bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{g}</span>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {contaId ? 'O grupo entra nesta Conta e compartilha usuários, clientes e modelos com os grupos dela.' : 'Cria uma Conta só para este grupo.'}
                </p>
              </div>
            )}

            {/* Com remoção pendente, abre e o título avisa: recolhida, a remoção não passa calada. */}
            <details
              className="rounded-lg border px-3 py-2 sm:col-span-2"
              open={integracoesAbertas || blingRemover || mcpaiRemover || mpRemover || erroDoMp}
              onToggle={e => setIntegracoesAbertas(e.currentTarget.open)}
            >
              <summary className="cursor-pointer text-sm font-medium">
                Integrações (opcional){' '}
                {remocoesPendentes.length > 0
                  ? <span className="ml-1 text-xs font-normal text-destructive">
                      {emLista(remocoesPendentes)} {remocoesPendentes.length > 1 ? 'serão removidas' : 'será removida'}
                    </span>
                  : <span className="ml-1 text-xs font-normal text-muted-foreground">{integracaoConfigurada ? 'configurada' : modo === 'editar' ? (urlNaPagina ? 'Bling, Mercado Pago' : 'Bling, Open Finance, Mercado Pago') : 'Bling, Open Finance'}</span>}
              </summary>
              <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Bling: Client ID</Label>
                  <Input value={blingClientId} onChange={e => setBlingClientId(e.target.value)} className="h-9 text-sm" disabled={blingRemover} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Bling: Client Secret</Label>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={blingClientSecret}
                    onChange={e => { setBlingClientSecret(e.target.value); setBlingRemover(false) }}
                    placeholder={inicial?.blingSecretConfigurado ? 'Deixe em branco para manter o atual' : undefined}
                    className="h-9 text-sm"
                    disabled={blingRemover}
                  />
                  {modo === 'editar' && inicial?.blingSecretConfigurado && (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-primary-text">Configurado</p>
                        <button
                          type="button"
                          onClick={() => { setBlingRemover(v => !v); setBlingClientSecret('') }}
                          className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-destructive"
                        >
                          {blingRemover ? 'Cancelar remoção' : 'Remover credencial'}
                        </button>
                      </div>
                      {blingRemover
                        ? <p className="text-[11px] text-destructive">O Client ID e o Client Secret serão apagados ao salvar. O Bling deixa de funcionar neste grupo.</p>
                        : <p className="text-[11px] text-muted-foreground">Trocou o app do Bling? Cole o Secret novo também.</p>}
                    </>
                  )}
                </div>
                {urlNaPagina ? (
                  <p className="text-xs text-muted-foreground sm:col-span-2">
                    Open Finance: a URL e as contas ficam na página Open Finance do grupo.
                  </p>
                ) : (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label className="text-xs">Open Finance (mcp.ai): URL do endpoint</Label>
                    <Input
                      id="grupo-mcpai"
                      type="password"
                      value={mcpaiEndpointUrl}
                      onChange={e => { setMcpaiEndpointUrl(e.target.value); setMcpaiRemover(false) }}
                      placeholder={inicial?.mcpaiConfigurado ? 'Deixe em branco para manter a atual' : 'https://api.mcp.ai/...'}
                      className="h-9 text-sm"
                      disabled={mcpaiRemover}
                    />
                    {inicial?.mcpaiConfigurado ? (
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-primary-text">
                          Configurada: {inicial.mcpaiResumo}
                        </p>
                        <button
                          type="button"
                          onClick={() => { setMcpaiRemover(v => !v); setMcpaiEndpointUrl('') }}
                          className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-destructive"
                        >
                          {mcpaiRemover ? 'Cancelar remoção' : 'Remover chave'}
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-warning">
                        Sem chave própria, esta empresa usa a conta global do sistema, e só enxerga extrato,
                        PIX e cartão se o CNPJ dela estiver conectado lá.
                      </p>
                    )}
                    {mcpaiRemover && (
                      <p className="text-[11px] text-destructive">
                        A chave será apagada ao salvar. Os módulos de Open Finance desta empresa voltam para a conta global.
                      </p>
                    )}
                  </div>
                )}
                {modo === 'editar' && !urlNaPagina && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label id="grupo-mcpai-contas-pix-rotulo" className="text-xs">IDs de outras contas do Open Finance</Label>
                    <div role="group" aria-labelledby="grupo-mcpai-contas-pix-rotulo" className="space-y-2">
                      {linhasPix.map((id, i) => {
                        const rotulo = rotulos && id.trim() ? (rotulos.get(id.trim()) ?? NAO_ENCONTRADO) : null
                        const idRotulo = `grupo-mcpai-contas-pix-${i}-rotulo`
                        return (
                          <div key={i} className="space-y-1">
                            <div className="flex items-center gap-2">
                              <Input
                                id={`grupo-mcpai-contas-pix-${i}`}
                                aria-label={`ID da conta ou da credencial ${i + 1}`}
                                aria-describedby={rotulo ? idRotulo : undefined}
                                value={id}
                                onChange={e => setLinhasPix(linhas => linhas.map((l, j) => (j === i ? e.target.value : l)))}
                                placeholder="ID da conta ou da credencial"
                                className="h-9 min-w-0 flex-1 text-sm"
                                disabled={!chavePropria}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={`Remover ID ${i + 1}`}
                                onClick={() => setLinhasPix(linhas => linhas.filter((_, j) => j !== i))}
                                disabled={!chavePropria}
                              >
                                <X />
                              </Button>
                            </div>
                            {rotulo && (
                              <p id={idRotulo} className={`text-[11px] ${rotulo === NAO_ENCONTRADO ? 'text-destructive' : 'text-muted-foreground'}`}>
                                {rotulo}
                              </p>
                            )}
                          </div>
                        )
                      })}
                      <Button type="button" variant="ghost" size="sm" onClick={() => setLinhasPix(linhas => [...linhas, ''])} disabled={!chavePropria}>
                        <Plus />
                        Adicionar conta ou credencial
                      </Button>
                    </div>
                    {erroRotulos && <p className="text-[11px] text-muted-foreground">{erroRotulos}</p>}
                    <p className="text-[11px] text-muted-foreground">
                      {chavePropria
                        ? 'Aceita o ID da conta ou da credencial (a conexão com o banco; só as contas correntes dela entram). Contas de outro CNPJ do mesmo dono. Entram só na tela PIX; Despesas, saldos e cartões não mudam.'
                        : 'Precisa da chave própria do mcp.ai deste grupo. Sem ela não dá para liberar outras contas.'}
                    </p>
                  </div>
                )}
                {modo === 'editar' && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="grupo-mp-token" className="text-xs">Maquininha Mercado Pago: Access Token</Label>
                    <Input
                      id="grupo-mp-token"
                      type="password"
                      autoComplete="new-password"
                      value={mpToken}
                      onChange={e => { setMpToken(e.target.value); setMpRemover(false) }}
                      placeholder={inicial?.mpConectado ? 'Deixe em branco para manter a atual' : 'Cole o Access Token da conta da loja'}
                      className="h-9 text-sm"
                      disabled={mpRemover}
                      aria-invalid={erroDoMp || undefined}
                      aria-describedby={erroDoMp ? 'grupo-mp-token-erro' : undefined}
                    />
                    {erroDoMp && <p id="grupo-mp-token-erro" role="alert" className="text-[11px] text-destructive">{erro}</p>}
                    {inicial?.mpConectado ? (
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-primary-text">Configurada: conta final {inicial.mpFinal}</p>
                        <button
                          type="button"
                          onClick={() => { setMpRemover(v => !v); setMpToken('') }}
                          className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-destructive"
                        >
                          {mpRemover ? 'Cancelar remoção' : 'Remover credencial'}
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-warning">Sem credencial, a importação do Mercado Pago fica desligada neste grupo.</p>
                    )}
                    {inicial?.mpConectado && inicial.mpOutroCnpj && (
                      <p id="grupo-mp-outro-cnpj" className="text-[11px] text-warning">{AVISO_OUTRO_CNPJ}</p>
                    )}
                    {mpRemover && (
                      <p className="text-[11px] text-destructive">
                        A credencial será apagada ao salvar. A importação para neste grupo; o que já foi importado continua na conciliação.
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      Gravada cifrada; nunca volta para esta tela, por isso o campo aparece vazio. O Salvar confere a conta
                      no Mercado Pago antes de gravar. Com ela, a conciliação de cartão importa as vendas da maquininha.
                    </p>
                  </div>
                )}
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  {!urlNaPagina && 'A URL do mcp.ai é gravada cifrada e nunca volta para esta tela, por isso o campo aparece vazio. '}
                  Bling é a emissão de NF-e. O login da fábrica fica no cadastro de cada loja.
                </p>
              </div>
            </details>

            <div className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" id="ativo" checked={ativo} onChange={e => setAtivo(e.target.checked)} />
              <Label htmlFor="ativo" className="text-xs">Grupo ativo</Label>
            </div>
          </div>
          {modo === 'editar' && inicial && (
            <div role="group" aria-labelledby="grupo-bloco-cnpjs-titulo" className="mt-3 space-y-3 border-t pt-3">
              <div className="space-y-1">
                <p id="grupo-bloco-cnpjs-titulo" className={TITULO_DO_BLOCO}>CNPJs do grupo</p>
                <p className="text-xs text-muted-foreground">Os dados do CNPJ valem para todas as lojas que o usam.</p>
              </div>
              <CnpjsDoGrupo
                cnpjs={inicial.cnpjs}
                digitados={digitadosDosCnpjs}
                variosCnpjs={inicial.variosCnpjs}
                onChange={(id, campo, valor) => setDigitadosDosCnpjs(prev => ({ ...prev, [id]: { ...prev[id], [campo]: valor } }))}
              />
              {cartaoNovo ? (
                <CartaoDoCnpjNovo
                  valores={cartaoNovo}
                  cnpjInvalido={erroDoCnpj}
                  salvando={loading}
                  onChange={(campo, valor) => { setErro(null); setCartaoNovo(prev => prev && { ...prev, [campo]: valor }) }}
                  onDesistir={() => { setErro(null); devolverFocoAoBotao.current = true; setCartaoNovo(null) }}
                />
              ) : inicial.variosCnpjs && (
                <Button ref={botaoCadastrarRef} type="button" variant="outline" size="sm" onClick={() => setCartaoNovo(CNPJ_EM_BRANCO)}><Plus />Cadastrar CNPJ</Button>
              )}
            </div>
          )}
          {modo === 'criar' && (
            <>
              <div role="group" aria-labelledby="grupo-bloco-cnpj-titulo" className="mt-3 space-y-3 border-t pt-3">
                <div className="space-y-1">
                  <p id="grupo-bloco-cnpj-titulo" className={TITULO_DO_BLOCO}>CNPJ da empresa</p>
                  <p className="text-xs text-muted-foreground">O grupo não tem CNPJ próprio: o CNPJ fica na loja. Todo grupo nasce com um CNPJ e a primeira loja.</p>
                </div>
                <CamposDoCnpj idBase="grupo-cnpj" valores={cnpjNovo} cnpjInvalido={erroDoCnpj} onChange={(campo, valor) => { setErro(null); setCnpjNovo(prev => ({ ...prev, [campo]: valor })) }} />
              </div>
              <div role="group" aria-labelledby="grupo-bloco-loja-titulo" className="mt-3 space-y-3 border-t pt-3">
                <p id="grupo-bloco-loja-titulo" className={TITULO_DO_BLOCO}>Primeira loja</p>
                <CamposDaLoja idBase="grupo-loja" valores={loja} onChange={(campo, valor) => setLoja(prev => ({ ...prev, [campo]: valor }))} />
              </div>
            </>
          )}
        </div>

        {erro && !erroDoMp && (
          <p role="alert" className="border-t border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive sm:px-6">{erro}</p>
        )}
        <div className="flex justify-end gap-2 border-t bg-muted/40 px-4 py-3 sm:px-6">
          <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => mudarAberto(false)} disabled={loading}>Cancelar</Button>
          <Button className="flex-1 sm:flex-none" onClick={handleSalvar} disabled={loading}>
            {loading ? 'Salvando...' : modo === 'criar' ? 'Criar grupo' : 'Salvar'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function NovoGrupoButton({ contas }: { contas: ContaOpcao[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)} size="sm" className="gap-1.5">
        <Plus size={15} /> Novo Grupo
      </Button>
      <GrupoDialog modo="criar" contas={contas} open={open} onOpenChange={setOpen} />
    </>
  )
}

/** `comTexto`: o botão do cartão da lista no celular (ícone e texto); sem ele, só o ícone da tabela. */
export function EditarGrupoButton({ grupo, comTexto }: { grupo: Grupo; comTexto?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <BotaoDaLista icone={<Pencil size={14} />} rotulo="Editar" titulo="Editar" comTexto={comTexto} onClick={() => setOpen(true)} />
      <GrupoDialog key={grupo.id} modo="editar" inicial={grupo} open={open} onOpenChange={setOpen} />
    </>
  )
}
