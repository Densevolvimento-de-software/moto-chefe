'use client'

import { useState, useRef, useEffect } from 'react'
import { registrarEntrada, registrarEntradaLote, registrarEntradaNota, carregarConferenciaPecas } from '../actions'
import { toast } from 'sonner'
import { Plus, Trash2, Upload, FileSpreadsheet } from 'lucide-react'
import { CurrencyInput } from '@/components/ui/currency-input'
import * as XLSX from 'xlsx'
import { parseMotosInfCpl, extrairDaNfe, extrairItensDePeca, lerItensDaNfe, ehNcmDeMoto, tagNfe, type ItemPecaNfe } from '@/lib/nfe-entrada'
import { escolherPeca, linhaInicial, paraGravacao, problemaDaLinha, type LinhaConferencia } from '@/lib/conferencia-pecas'
import type { Conferencia } from '@/lib/entrada-pecas'
import { ConferenciaPecas } from './conferencia-pecas'
import { PecasPorPlanilha } from './pecas-por-planilha'
import { MotosImportadas } from './motos-importadas'
import { StatusNaEntradaCampo } from './status-na-entrada'
import { CnpjCompradorCampo, AJUDA_CNPJ_COMPRADOR_PLANILHA, AJUDA_CNPJ_COMPRADOR_MANUAL, AVISO_CNPJ_COMPRADOR_XML, type CnpjComprador } from './cnpj-comprador-campo'
import { grupoTemVariosCnpjs } from '@/lib/grupo-cnpj'
import { temMotoSemXml } from '@/lib/entrada-destinatario'
import type { StatusNaEntrada } from '@/lib/entrada-motos-regras'
import { acrescentarDoXml, chaveDoChassi, devolverTiradas, fichasDoEnvio, tirarMarcadas, type Exclusao, type MotoImportada } from '@/lib/entrada-lista'
import { marcarVarias } from '@/lib/selecao'
import { plural } from '@/lib/texto'
import { AVISO_ENTRADA_NOTA_COM_PECAS_NO_CD, ehLojaCd } from '@/lib/loja-cd'
import { casarModelo, precoDaPlanilha } from '@/lib/entrada-preco'
import { extrairCnpjDoDestinatario, extrairFiscalDaNfe, extrairEmitenteDaNfe, ligarFichasAosChassis, resolvedorDeModelo, type NomeDeModelo } from '@/lib/nfe-fiscal'

type Modelo = {
  id: string
  modelo: string
  marca: string
}
type Loja = { id: string; nome: string; tipo?: string }
type MotoLinha = { chassi: string; cor: string; motor: string }

type EntradaFormProps = {
  modelos: Modelo[]; lojas: Loja[]; cnpjs: CnpjComprador[]; apelidos?: NomeDeModelo[]
  /** Quem tem o lápis (podeEditarLapis) muda o preço de venda da peça existente na conferência; os outros papéis só o veem. */
  podeMudarPreco: boolean
}

export function EntradaForm({ modelos, lojas, cnpjs, apelidos = [], podeMudarPreco }: EntradaFormProps) {
  const [modo, setModo] = useState<'manual' | 'planilha'>('planilha')

  const [notaFiscal, setNotaFiscal] = useState('')
  const [modeloId, setModeloId] = useState('')
  const [precoCompra, setPrecoCompra] = useState('')
  const [lojaId, setLojaId] = useState('')
  // Quem comprou as motos, quando o grupo tem 2+ CNPJs (id de cnpjs_grupo).
  const [cnpjComprador, setCnpjComprador] = useState('')
  // Um Registrar sem escolha; o erro só vale enquanto a lista ainda pede o comprador (ver abaixo).
  const [tentouSemCnpjComprador, setTentouSemCnpjComprador] = useState(false)
  const campoCnpjCompradorRef = useRef<HTMLSelectElement>(null)
  const pedeCnpjComprador = grupoTemVariosCnpjs(cnpjs)
  // Vale para o lançamento inteiro, nos dois modos; volta a Caixa depois de gravar (#10).
  const [statusNaEntrada, setStatusNaEntrada] = useState<StatusNaEntrada>('caixa')
  const [linhas, setLinhas] = useState<MotoLinha[]>([{ chassi: '', cor: '', motor: '' }])

  const [linhasPlanilha, setLinhasPlanilha] = useState<MotoImportada[]>([])
  // Posições marcadas na lista para excluir antes de registrar (#686).
  const [marcadas, setMarcadas] = useState<ReadonlySet<number>>(new Set())
  // A exclusão esvaziou a lista: mostra o aviso de lista vazia em vez de sumir com o quadro.
  const [listaEsvaziada, setListaEsvaziada] = useState(false)
  // De onde vieram as motos da lista: o contador aparece no quadro que as carregou.
  const [origemDasLinhas, setOrigemDasLinhas] = useState<'xml' | 'planilha'>('xml')
  // Moto de planilha ou manual no envio: aí o comprador é obrigatório (mesma função do servidor).
  const temMotoDePlanilha = temMotoSemXml(linhasPlanilha.map(moto => ({ moto })))
  const exigeCnpjComprador = pedeCnpjComprador && temMotoDePlanilha
  // Some quando a escolha é feita ou a lista deixa de pedir o comprador; volta só com novo Registrar.
  const erroCnpjComprador = tentouSemCnpjComprador && !cnpjComprador && (modo === 'manual' ? pedeCnpjComprador : exigeCnpjComprador)

  // Peças da nota (#427): uma nota com peças por vez, conferida contra o catálogo
  // da Conta da loja de destino.
  const [notaPecas, setNotaPecas] = useState<{
    nota: { chaveAcesso: string; numero: string; fornecedorCnpj: string; fornecedorNome: string }
    itens: ItemPecaNfe[]
  } | null>(null)
  const [conferencia, setConferencia] = useState<Conferencia | null>(null)
  const [linhasPecas, setLinhasPecas] = useState<LinhaConferencia[]>([])
  const [lancarRepetida, setLancarRepetida] = useState(false)
  // Só XML, ou nota de peças sem moto: não há moto de planilha para o comprador, então o campo some e o aviso entra no lugar.
  const campoPlanilhaVisivel = pedeCnpjComprador && (temMotoDePlanilha || (linhasPlanilha.length === 0 && !notaPecas))
  const avisoXmlPlanilha = pedeCnpjComprador && !campoPlanilhaVisivel && (linhasPlanilha.length > 0 || !!notaPecas)

  useEffect(() => {
    if (!notaPecas || !lojaId) { setConferencia(null); return }
    let vale = true
    const { fornecedorNome: _, ...nota } = notaPecas.nota
    carregarConferenciaPecas(lojaId, {
      ...nota, itens: notaPecas.itens.map(i => ({ codigo: i.codigo, nomeXml: i.nomeXml })),
    }).then(r => {
      if (!vale) return
      if ('error' in r) { toast.error(r.error); setConferencia(null); return }
      setConferencia(r.conferencia)
      // Trocar a loja pode trocar a Conta: a escolha de peça do catálogo volta para a
      // sugestão desta Conta, mas quantidade, peça nova e "não dar entrada" ficam.
      setLinhasPecas(prev => notaPecas.itens.map((it, i) => {
        const nova = linhaInicial(it, r.conferencia.sugestoes[i], r.conferencia.pecas)
        const antes = prev.length === notaPecas.itens.length ? prev[i] : null
        if (!antes) return nova
        return antes.destino === 'catalogo'
          ? { ...nova, quantidade: antes.quantidade }
          : { ...antes, ...escolherPeca(r.conferencia.pecas, '') }
      }))
      setLancarRepetida(false)
    })
    return () => { vale = false }
  }, [notaPecas, lojaId])

  const lojaDestino = lojas.find(l => l.id === lojaId)
  const qtdMotos = plural(linhasPlanilha.length, 'moto', 'motos')
  const qtdPecas = plural(linhasPecas.filter(l => l.destino !== 'ignorar').length, 'peça', 'peças')

  // O botão fica travado com o motivo na própria linha (estoque inteiro, preço da peça nova).
  const pecasComProblema = notaPecas ? linhasPecas.filter(l => problemaDaLinha(l)).length : 0

  function mudarLinhaPeca(i: number, patch: Partial<LinhaConferencia>) {
    setLinhasPecas(prev => prev.map((l, idx) => idx === i ? { ...l, ...patch } : l))
  }

  const [loading, setLoading] = useState(false)
  const enviando = useRef(false)
  // Um aviso de Desfazer por vez, cada um com id novo: o sonner não mostra um aviso que reusa o id
  // de outro já fechado pelo próprio botão (achado no navegador, #686).
  const avisoDesfazer = useRef<string | null>(null)
  const avisosCriados = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const xlsxRef = useRef<HTMLInputElement>(null)
  const xmlRef = useRef<HTMLInputElement>(null)

  // --- CNPJ comprador ---
  function escolherCnpjComprador(id: string) {
    setCnpjComprador(id)
    setTentouSemCnpjComprador(false)
  }

  // Sem toast: o erro e o foco vão para o campo (o navegador rola até ele, numa planilha longa).
  function recusarSemCnpjComprador() {
    setTentouSemCnpjComprador(true)
    campoCnpjCompradorRef.current?.focus()
  }

  // A escolha vale para a loja, o modo e o envio em que foi feita: troca de um deles começa de novo.
  function zerarCnpjComprador() {
    setCnpjComprador('')
    setTentouSemCnpjComprador(false)
  }

  function trocarLoja(id: string) {
    setLojaId(id)
    zerarCnpjComprador()
  }

  function trocarModo(novo: 'manual' | 'planilha') {
    if (novo === modo) return
    setModo(novo)
    zerarCnpjComprador()
  }

  // --- Manual helpers ---
  function addLinha() {
    setLinhas(prev => [...prev, { chassi: '', cor: '', motor: '' }])
  }

  function removeLinha(i: number) {
    setLinhas(prev => prev.filter((_, idx) => idx !== i))
  }

  function updateLinha(i: number, field: keyof MotoLinha, value: string) {
    setLinhas(prev => prev.map((l, idx) => idx === i ? { ...l, [field]: value } : l))
  }

  function handleCSV(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      const lines = text.split('\n').filter(l => l.trim())

      const header = lines[0].toLowerCase()
      const hasHeader = header.includes('chassi') || header.includes('cor')
      const dataLines = hasHeader ? lines.slice(1) : lines

      const novas: MotoLinha[] = dataLines.map(line => {
        const sep = line.includes(';') ? ';' : ','
        const parts = line.split(sep).map(s => s.trim().replace(/^["']|["']$/g, ''))
        return {
          chassi: parts[0] || '',
          cor: parts[1] || '',
          motor: parts[2] || '',
        }
      }).filter(m => m.chassi)

      if (novas.length === 0) {
        toast.error('Nenhuma moto encontrada no arquivo')
        return
      }

      setLinhas(prev => {
        const existentes = prev.filter(l => l.chassi)
        return [...existentes, ...novas]
      })
      toast.success(`${novas.length} moto(s) importada(s) do CSV`)
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  // --- Modelo das motos importadas ---
  // Casa o nome que veio do arquivo com o cadastro; o que não casar entra sem
  // modeloId e a pessoa escolhe na tela. O preço vem só do próprio arquivo (#513).
  function sugerirModelo(nomeArquivo: string, precoDoArquivo = '') {
    return { modeloId: casarModelo(nomeArquivo, modelos), preco: precoDoArquivo }
  }

  function trocarModeloDoGrupo(indices: number[], modeloId: string) {
    const alvo = new Set(indices)
    setLinhasPlanilha(prev => prev.map((l, i) => (alvo.has(i) ? { ...l, modeloId } : l)))
  }

  function updatePreco(idx: number, preco: string) {
    setLinhasPlanilha(prev => prev.map((l, i) => i === idx ? { ...l, preco } : l))
  }

  // --- Tirar motos da lista antes de registrar (#686) ---
  // Lista trocada inteira (planilha nova, registrada): as posições marcadas e o
  // Desfazer pendente valiam para a lista antiga.
  function substituirLista(novas: MotoImportada[]) {
    setLinhasPlanilha(novas)
    setTentouSemCnpjComprador(false)
    setMarcadas(new Set())
    setListaEsvaziada(false)
    fecharAvisoDesfazer()
  }

  function fecharAvisoDesfazer() {
    if (avisoDesfazer.current) toast.dismiss(avisoDesfazer.current)
    avisoDesfazer.current = null
  }

  function marcar(indices: number[], ligar: boolean) {
    setMarcadas(prev => marcarVarias(prev, indices, ligar))
  }

  // O Limpar passa por aqui com a lista inteira: também tem Desfazer.
  function excluir(indices: ReadonlySet<number>) {
    const { ficam, exclusao } = tirarMarcadas(linhasPlanilha, indices)
    const { tiradas } = exclusao
    setLinhasPlanilha(ficam)
    setTentouSemCnpjComprador(false)
    setMarcadas(new Set())
    setListaEsvaziada(ficam.length === 0)
    fecharAvisoDesfazer()
    avisosCriados.current += 1
    avisoDesfazer.current = `entrada-desfazer-${avisosCriados.current}`
    toast(tiradas.length === 1 ? `Moto ${tiradas[0].moto.chassi} tirada da lista.` : `${tiradas.length} motos tiradas da lista.`, {
      id: avisoDesfazer.current,
      duration: 6000,
      action: { label: 'Desfazer', onClick: () => desfazerExclusao(exclusao) },
    })
  }

  // Zera as marcas: as posições mudam ao devolver.
  function desfazerExclusao(exclusao: Exclusao) {
    if (enviando.current) return
    setLinhasPlanilha(prev => devolverTiradas(prev, exclusao))
    setTentouSemCnpjComprador(false)
    setMarcadas(new Set())
  }

  // Desfazer no meio do envio devolveria motos que o sucesso apaga sem gravar. O aviso demora a
  // sair da tela depois do dismiss e o botão ainda responde: por isso a ref, além de fechá-lo.
  function comecarEnvio() {
    enviando.current = true
    fecharAvisoDesfazer()
    setLoading(true)
  }

  function terminarEnvio() {
    enviando.current = false
    setLoading(false)
  }

  // --- Planilha XLSX handler ---
  function handleXLSX(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (ev) => {
      const data = new Uint8Array(ev.target?.result as ArrayBuffer)
      const wb = XLSX.read(data, { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws)

      if (rows.length === 0) {
        toast.error('Planilha vazia')
        return
      }

      const novas: MotoImportada[] = rows
        .filter(r => r['CHASSI'])
        .map(r => {
          const modelo = String(r['MODELO'] || '').trim()
          return {
            chassi: String(r['CHASSI'] || '').trim(),
            cor: String(r['COR'] || '').trim(),
            motor: String(r['MOTOR'] || '').trim(),
            modelo,
            nf: String(r['NF ENTRADA'] || '').trim(),
            ...sugerirModelo(modelo, precoDaPlanilha(r['PREÇO'] ?? r['PRECO'])),
          }
        })

      if (novas.length === 0) {
        toast.error('Nenhuma moto encontrada na planilha')
        return
      }

      substituirLista(novas)
      setOrigemDasLinhas('planilha')
      toast.success(`${novas.length} moto(s) importada(s) da planilha`)
    }
    reader.readAsArrayBuffer(file)
    e.target.value = ''
  }

  // --- XMLs de NF-e ---
  async function handleXMLs(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return

    const nomesMova = modelos.map(m => m.modelo)
    // O fornecedor pode escrever no infCpl um apelido cadastrado pela Conta.
    const modeloDoCatalogo = resolvedorDeModelo([...nomesMova, ...apelidos])
    const novas: MotoImportada[] = []
    const avisos: string[] = []
    let pecasNovas: typeof notaPecas = null

    for (const file of files) {
      try {
        const xml = await file.text()
        const { nNF, infCpl } = extrairDaNfe(xml)
        const motos = parseMotosInfCpl(infCpl, [...nomesMova, ...apelidos.map(a => a.nome)])
        const itensPeca = extrairItensDePeca(xml)

        // Ficha fiscal por CHASSI, não por modelo: o mesmo X12 vem da LAIOUNS
        // e da Q.P.A com CEST, origem e CST diferentes, e cada moto tem de sair
        // com a classificação da nota que a trouxe.
        const emitente = extrairEmitenteDaNfe(xml)
        const destinatarioCnpj = extrairCnpjDoDestinatario(xml)
        if (itensPeca.length) {
          if (pecasNovas || notaPecas) {
            avisos.push(`NF ${nNF || file.name}: já há uma nota com peças nesta entrada. Lance uma nota com peças por vez.`)
          } else {
            pecasNovas = {
              nota: { chaveAcesso: emitente.nfChave, numero: nNF, fornecedorCnpj: emitente.cnpj, fornecedorNome: emitente.nome },
              itens: itensPeca,
            }
          }
        }
        const fichaPorChassi = ligarFichasAosChassis(motos, extrairFiscalDaNfe(xml), [...nomesMova, ...apelidos])
        // Conferência: o nº de motos lidas tem que bater com a qtd de motos da nota
        // (as linhas de peça vão para a conferência de peças).
        const qtdMotosNaNota = lerItensDaNfe(xml)
          .filter(d => ehNcmDeMoto(tagNfe(d.prod, 'NCM')))
          .reduce((s, d) => s + (Number(tagNfe(d.prod, 'qCom')) || 0), 0)
        if (qtdMotosNaNota > 0 && motos.length !== qtdMotosNaNota) {
          avisos.push(`NF ${nNF || file.name}: li ${motos.length} moto(s), mas a nota tem ${qtdMotosNaNota} moto(s). Confira.`)
        }
        for (const m of motos) {
          const modelo = modeloDoCatalogo(m.modelo) ?? m.modelo
          // Ficha fiscal (NCM, CEST, origem…) dos <det>: não aparece na tela; vai no envio e é
          // gravada por moto (gravarFichaFiscalDasMotos, em src/lib/entrada-motos.ts).
          const ficha = fichaPorChassi.get(chaveDoChassi(m.chassi))
          novas.push({
            chassi: m.chassi,
            cor: m.cor,
            motor: m.motor,
            modelo,
            nf: nNF,
            // vUnCom do item desta moto na própria nota (#513).
            ...sugerirModelo(modelo, ficha?.valorUnitario ?? ''),
            ...(ficha ? { fiscal: { emitente, ficha } } : {}),
            emitenteCnpj: emitente.cnpj,
            destinatarioCnpj,
          })
        }
      } catch {
        avisos.push(`${file.name}: falha ao ler o XML`)
      }
    }

    if (pecasNovas) setNotaPecas(pecasNovas)
    if (!novas.length) {
      if (!pecasNovas) toast.error('Nenhuma moto nem peça encontrada nos XMLs')
      avisos.forEach(a => toast.warning(a, { duration: Infinity, closeButton: true }))
      return
    }

    setLinhasPlanilha(prev => acrescentarDoXml(prev, novas))
    setTentouSemCnpjComprador(false)
    setOrigemDasLinhas('xml')
    toast.success(`${novas.length} moto(s) de ${files.length} nota(s) importadas`)
    // Fixo até fechar: moto a menos na leitura passava despercebida em 9 s (#289).
    avisos.forEach(a => toast.warning(a, { duration: Infinity, closeButton: true }))
  }

  // --- Submit manual ---
  async function handleSubmitManual(e: React.FormEvent) {
    e.preventDefault()
    if (!notaFiscal || !modeloId || !precoCompra || !lojaId) {
      toast.error('Preencha a nota fiscal, modelo, preço de compra e loja de destino')
      return
    }

    const motosValidas = linhas.filter(l => l.chassi.trim())
    if (motosValidas.length === 0) {
      toast.error('Adicione pelo menos uma moto com chassi')
      return
    }

    // Manual é sempre sem XML: com 2+ CNPJs o comprador é obrigatório. Sem toast, o erro fica no campo.
    if (pedeCnpjComprador && !cnpjComprador) {
      recusarSemCnpjComprador()
      return
    }

    setLoading(true)
    try {
      const result = await registrarEntrada({
        notaFiscal,
        modeloId,
        precoCompra,
        lojaId,
        motos: motosValidas,
        statusNaEntrada,
        ...(pedeCnpjComprador && cnpjComprador ? { cnpjComprador } : {}),
      })

      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(result.success)
        setNotaFiscal('')
        setPrecoCompra('')
        setModeloId('')
        setLojaId('')
        zerarCnpjComprador()
        setStatusNaEntrada('caixa')
        setLinhas([{ chassi: '', cor: '', motor: '' }])
      }
    } finally {
      setLoading(false)
    }
  }

  // --- Submit planilha ---
  async function handleSubmitPlanilha(e: React.FormEvent) {
    e.preventDefault()

    if (!lojaId) {
      toast.error('Selecione a loja de destino')
      return
    }

    if (linhasPlanilha.length === 0 && !notaPecas) {
      toast.error('Importe uma planilha primeiro')
      return
    }

    const semNf = linhasPlanilha.filter(l => !l.nf)
    if (semNf.length > 0) {
      toast.error(`${semNf.length} moto(s) sem NF de entrada na planilha`)
      return
    }

    const semModelo = linhasPlanilha.filter(l => !l.modeloId)
    if (semModelo.length > 0) {
      toast.error(`${semModelo.length} moto(s) sem modelo selecionado`)
      return
    }

    const semPreco = linhasPlanilha.filter(l => !l.preco)
    if (semPreco.length > 0) {
      toast.error(`${semPreco.length} moto(s) sem preço de compra`)
      return
    }

    // Sem toast: o erro fica embaixo do campo (o toast cobria o campo no celular).
    if (exigeCnpjComprador && !cnpjComprador) {
      recusarSemCnpjComprador()
      return
    }

    if (notaPecas) {
      if (!conferencia) {
        toast.error('Espere carregar a conferência das peças')
        return
      }
      const comProblema = linhasPecas.filter(l => problemaDaLinha(l))
      if (comProblema.length) {
        toast.error(`${comProblema.length} linha(s) de peça precisam de correção`)
        return
      }
      if (conferencia.notaJaLancada && !lancarRepetida) {
        toast.error('Esta nota já entrou. Marque "Lançar mesmo assim" para continuar.')
        return
      }
      comecarEnvio()
      try {
        const { fornecedorNome: _, ...nota } = notaPecas.nota
        const result = await registrarEntradaNota({
          lojaId,
          nota,
          motos: linhasPlanilha.map(l => ({
            chassi: l.chassi, cor: l.cor, motor: l.motor, modeloId: l.modeloId, precoCompra: l.preco, notaFiscal: l.nf,
            emitenteCnpj: l.emitenteCnpj, destinatarioCnpj: l.destinatarioCnpj,
          })),
          fiscais: fichasDoEnvio(linhasPlanilha),
          pecas: paraGravacao(linhasPecas),
          statusNaEntrada,
          ...(campoPlanilhaVisivel && cnpjComprador ? { cnpjComprador } : {}),
        })
        if (result.error) {
          toast.error(result.error, { duration: Infinity, closeButton: true })
        } else {
          toast.success(result.success)
          substituirLista([])
          setNotaPecas(null)
          setLinhasPecas([])
          setLojaId('')
          zerarCnpjComprador()
          setStatusNaEntrada('caixa')
        }
      } finally {
        terminarEnvio()
      }
      return
    }

    comecarEnvio()
    try {
      const result = await registrarEntradaLote({
        lojaId,
        motos: linhasPlanilha.map(l => ({
          chassi: l.chassi,
          cor: l.cor,
          motor: l.motor,
          modeloId: l.modeloId,
          precoCompra: l.preco,
          notaFiscal: l.nf,
          emitenteCnpj: l.emitenteCnpj,
          destinatarioCnpj: l.destinatarioCnpj,
        })),
        fiscais: fichasDoEnvio(linhasPlanilha),
        statusNaEntrada,
        ...(campoPlanilhaVisivel && cnpjComprador ? { cnpjComprador } : {}),
      })

      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(result.success)
        substituirLista([])
        setLojaId('')
        zerarCnpjComprador()
        setStatusNaEntrada('caixa')
      }
    } finally {
      terminarEnvio()
    }
  }

  return (
    <div className="space-y-6">
      {/* Toggle modo */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => trocarModo('planilha')}
          className={`px-4 py-2 text-sm rounded-md font-medium ${modo === 'planilha' ? 'bg-primary text-primary-foreground' : 'bg-card border text-muted-foreground hover:bg-muted'}`}
        >
          <FileSpreadsheet size={14} className="inline mr-1.5 -mt-0.5" />
          Importar Planilha
        </button>
        <button
          type="button"
          onClick={() => trocarModo('manual')}
          className={`px-4 py-2 text-sm rounded-md font-medium ${modo === 'manual' ? 'bg-primary text-primary-foreground' : 'bg-card border text-muted-foreground hover:bg-muted'}`}
        >
          <Plus size={14} className="inline mr-1.5 -mt-0.5" />
          Entrada Manual
        </button>
      </div>

      {/* ===== MODO PLANILHA ===== */}
      {modo === 'planilha' && (
        <div className="space-y-6">
        <form onSubmit={handleSubmitPlanilha} className="space-y-6">
          <div className="bg-card rounded-lg border p-4 space-y-4">
            <h3 className="font-semibold text-foreground">Importar NF-e (XML) ou Planilha</h3>
            <p className="text-xs text-muted-foreground">
              Baixe os XMLs das notas (FSist) e importe direto — o MOVA lê as Informações
              Complementares e extrai modelo, chassi, motor e cor, casando o modelo com o
              cadastro. Ou use a planilha (colunas: NF ENTRADA, MODELO, CHASSI, MOTOR, COR e, se
              quiser, PREÇO).
            </p>
            <p className="text-xs text-muted-foreground">
              O preço de compra já vem do valor da nota (sem frete e IPI) ou da coluna PREÇO.
              Confira antes de salvar.
            </p>

            <div>
              <label className="block text-sm text-muted-foreground mb-1">Loja de Destino *</label>
              <select
                value={lojaId}
                onChange={e => trocarLoja(e.target.value)}
                className="w-full border rounded-md px-3 py-2 text-sm"
                required
              >
                <option value="">Selecione a loja...</option>
                {lojas.map(l => (
                  <option key={l.id} value={l.id}>{l.nome}</option>
                ))}
              </select>
            </div>

            {campoPlanilhaVisivel && (
              <CnpjCompradorCampo
                ref={campoCnpjCompradorRef}
                cnpjs={cnpjs}
                valor={cnpjComprador}
                onChange={escolherCnpjComprador}
                ajuda={AJUDA_CNPJ_COMPRADOR_PLANILHA}
                erro={erroCnpjComprador}
                obrigatorio={exigeCnpjComprador}
              />
            )}
            {avisoXmlPlanilha && <p className="text-xs text-muted-foreground">{AVISO_CNPJ_COMPRADOR_XML}</p>}

            <StatusNaEntradaCampo valor={statusNaEntrada} onChange={setStatusNaEntrada} travado={loading} />

            <div>
              <label className="block text-sm text-muted-foreground mb-1">XMLs de NF-e (recomendado)</label>
              <input
                ref={xmlRef}
                type="file"
                accept=".xml"
                multiple
                onChange={handleXMLs}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => xmlRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 border-2 border-dashed border-success/50 bg-success/10 rounded-md px-3 py-2.5 text-sm text-success hover:border-success hover:bg-success/15"
              >
                <Upload size={16} />
                {linhasPlanilha.length > 0 && origemDasLinhas === 'xml'
                  ? `${plural(linhasPlanilha.length, 'moto carregada', 'motos carregadas')}. Clique para adicionar mais XMLs`
                  : 'Selecionar XMLs das notas (.xml) — pode escolher vários'}
              </button>
            </div>

            <div>
              <label className="block text-sm text-muted-foreground mb-1">Ou planilha (.xlsx)</label>
              <input
                ref={xlsxRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={handleXLSX}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => xlsxRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 border-2 border-dashed rounded-md px-3 py-2.5 text-sm text-muted-foreground hover:border-ring hover:bg-muted"
              >
                <Upload size={16} />
                {linhasPlanilha.length > 0 && origemDasLinhas === 'planilha'
                  ? `${plural(linhasPlanilha.length, 'moto carregada', 'motos carregadas')} da planilha`
                  : 'Selecionar planilha (.xlsx)'}
              </button>
            </div>
          </div>

          {(linhasPlanilha.length > 0 || listaEsvaziada) && (
            <MotosImportadas
              linhas={linhasPlanilha}
              modelos={modelos}
              marcadas={marcadas}
              onMarcar={marcar}
              onTrocarModelo={trocarModeloDoGrupo}
              onPreco={updatePreco}
              onExcluir={() => excluir(marcadas)}
              onLimpar={() => excluir(new Set(linhasPlanilha.keys()))}
              travado={loading}
            />
          )}

          {notaPecas && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  NF {notaPecas.nota.numero}, de {notaPecas.nota.fornecedorNome || notaPecas.nota.fornecedorCnpj}
                </p>
                <button
                  type="button"
                  onClick={() => { setNotaPecas(null); setLinhasPecas([]) }}
                  className="text-sm text-destructive hover:opacity-80"
                >
                  Tirar as peças
                </button>
              </div>
              {conferencia?.notaJaLancada && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning bg-muted px-4 py-3 text-sm text-warning">
                  <span>
                    <strong>
                      {conferencia.notaJaLancada.soPeloNumero ? 'Uma nota com este número' : 'Esta nota'} já entrou em{' '}
                      {new Date(conferencia.notaJaLancada.em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} por {conferencia.notaJaLancada.por}.
                    </strong>{' '}
                    Confira antes de lançar de novo.
                  </span>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={lancarRepetida} onChange={e => setLancarRepetida(e.target.checked)} />
                    Lançar mesmo assim
                  </label>
                </div>
              )}
              {!lojaId && (
                <p className="bg-card rounded-lg border p-4 text-sm text-muted-foreground">
                  Escolha a loja de destino para conferir as peças.
                </p>
              )}
              {lojaId && conferencia && (
                <>
                  {ehLojaCd(lojaDestino?.tipo) && linhasPecas.some(l => l.destino !== 'ignorar') && (
                    <p className="rounded-lg border border-warning bg-muted px-4 py-3 text-sm text-warning">{AVISO_ENTRADA_NOTA_COM_PECAS_NO_CD}</p>
                  )}
                  <ConferenciaPecas
                    linhas={linhasPecas}
                    onChange={mudarLinhaPeca}
                    pecas={conferencia.pecas}
                    sugestoes={conferencia.sugestoes}
                    lojaNome={lojaDestino?.nome ?? 'loja'}
                    podeMudarPreco={podeMudarPreco}
                  />
                </>
              )}
            </div>
          )}

          {(linhasPlanilha.length > 0 || notaPecas) && (
            <div className="flex flex-wrap items-center justify-end gap-4">
              {pecasComProblema > 0 && (
                <span className="text-sm text-destructive">
                  {pecasComProblema === 1 ? '1 linha de peça precisa de correção.' : `${pecasComProblema} linhas de peça precisam de correção.`}
                </span>
              )}
              <button
                type="submit"
                disabled={loading || pecasComProblema > 0 || (!!conferencia?.notaJaLancada && !lancarRepetida)}
                className="px-6 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary-hover disabled:opacity-50 font-medium max-md:w-full"
              >
                {loading
                  ? 'Registrando...'
                  : notaPecas
                    ? `Registrar entrada (${qtdMotos} e ${qtdPecas})`
                    : `Registrar entrada (${qtdMotos})`}
              </button>
            </div>
          )}
        </form>
        {/* Fora do form das motos: tem gravação própria (#519). */}
        <PecasPorPlanilha lojaId={lojaId} lojaNome={lojaDestino?.nome ?? 'loja'} lojaEhCd={ehLojaCd(lojaDestino?.tipo)} podeMudarPreco={podeMudarPreco} />
        </div>
      )}

      {/* ===== MODO MANUAL ===== */}
      {modo === 'manual' && (
        <form onSubmit={handleSubmitManual} className="space-y-6">
          <div className="bg-card rounded-lg border p-4 space-y-4">
            <h3 className="font-semibold text-foreground">Dados da Nota Fiscal</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-muted-foreground mb-1">Nº Nota Fiscal *</label>
                <input
                  type="text"
                  value={notaFiscal}
                  onChange={e => setNotaFiscal(e.target.value)}
                  placeholder="Ex: 12345"
                  className="w-full border rounded-md px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-muted-foreground mb-1">Loja de Destino *</label>
                <select
                  value={lojaId}
                  onChange={e => trocarLoja(e.target.value)}
                  className="w-full border rounded-md px-3 py-2 text-sm"
                  required
                >
                  <option value="">Selecione a loja...</option>
                  {lojas.map(l => (
                    <option key={l.id} value={l.id}>{l.nome}</option>
                  ))}
                </select>
              </div>
              {pedeCnpjComprador && (
                <CnpjCompradorCampo
                  ref={campoCnpjCompradorRef}
                  cnpjs={cnpjs}
                  valor={cnpjComprador}
                  onChange={escolherCnpjComprador}
                  ajuda={AJUDA_CNPJ_COMPRADOR_MANUAL}
                  erro={erroCnpjComprador}
                  obrigatorio
                />
              )}
              <div>
                <label className="block text-sm text-muted-foreground mb-1">Modelo *</label>
                <select
                  value={modeloId}
                  onChange={e => setModeloId(e.target.value)}
                  className="w-full border rounded-md px-3 py-2 text-sm"
                  required
                >
                  <option value="">Selecione...</option>
                  {modelos.map(m => (
                    <option key={m.id} value={m.id}>{m.marca} — {m.modelo}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-muted-foreground mb-1">Preço de Compra (R$) *</label>
                <CurrencyInput
                  value={precoCompra}
                  onChange={setPrecoCompra}
                  placeholder="0,00"
                  required
                />
              </div>
            </div>
            <StatusNaEntradaCampo valor={statusNaEntrada} onChange={setStatusNaEntrada} travado={loading} />
          </div>

          <div className="bg-card rounded-lg border p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-foreground">
                Motos ({linhas.filter(l => l.chassi.trim()).length})
              </h3>
              <div className="flex gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleCSV}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-md hover:bg-muted"
                >
                  <Upload size={14} />
                  Importar CSV
                </button>
                <button
                  type="button"
                  onClick={addLinha}
                  className="flex items-center gap-1 px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-md hover:bg-primary-hover"
                >
                  <Plus size={14} />
                  Adicionar
                </button>
              </div>
            </div>

            <div className="text-xs text-muted-foreground flex items-center gap-1">
              <FileSpreadsheet size={12} />
              CSV: chassi, cor, motor (uma moto por linha)
            </div>

            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left px-2 py-2 font-medium w-8">#</th>
                  <th className="text-left px-2 py-2 font-medium">Chassi *</th>
                  <th className="text-left px-2 py-2 font-medium">Cor *</th>
                  <th className="text-left px-2 py-2 font-medium">Nº Motor</th>
                  <th className="px-2 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((linha, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="px-2 py-1 text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={linha.chassi}
                        onChange={e => updateLinha(i, 'chassi', e.target.value)}
                        placeholder="Chassi"
                        className="w-full border rounded px-2 py-1.5 text-sm font-mono"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={linha.cor}
                        onChange={e => updateLinha(i, 'cor', e.target.value)}
                        placeholder="Cor"
                        className="w-full border rounded px-2 py-1.5 text-sm"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={linha.motor}
                        onChange={e => updateLinha(i, 'motor', e.target.value)}
                        placeholder="Motor"
                        className="w-full border rounded px-2 py-1.5 text-sm font-mono"
                      />
                    </td>
                    <td className="px-2 py-1 text-center">
                      {linhas.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeLinha(i)}
                          className="text-destructive hover:opacity-80 p-1"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary-hover disabled:opacity-50 font-medium"
            >
              {loading ? 'Registrando...' : `Registrar entrada (${linhas.filter(l => l.chassi.trim()).length} motos)`}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
