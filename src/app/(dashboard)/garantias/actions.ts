'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { lojaDaMotoParaGravar, travarMotoNaoArquivada } from '@/lib/moto-do-usuario'
import { exigirLojaQueLanca, lojaIdEhCd, podeAbrirRegistroDaLoja } from '@/lib/acesso-registro'
import { contaDoGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { lojasDoUsuario } from '@/lib/lojas-do-escopo-grupo'
import { motoDaContaPorChassi } from '@/lib/busca-chassi'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { motos, garantias } from '@/lib/db/schema'
import { and, eq, ilike, inArray, isNotNull, sql } from 'drizzle-orm'
import { motivoDoErro } from '@/lib/erro-motivo'
import { loginFabrica, buscarStatusGarantiaFabrica, listarPedidosGarantiaFabrica, buscarDetalhePedidoGarantia } from '@/lib/fabrica-scraper'
import { escolherMotoPorChassi, garantiaEmAndamento, normalizarNumeroPedido, MIN_DIGITOS_SUFIXO_CHASSI } from '@/lib/garantia-importacao'
import { exportarRelatorioGarantias } from '@/lib/queries/garantias'
import { listarContasFabrica, lojaDaContaDaGarantia } from '@/lib/fabrica-contas'
import { conferirVinculosDaConta } from '@/lib/vinculos-da-conta'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { addDias } from '@/lib/calendario'
import { motivoParaNaoAbrirGarantia } from '@/lib/estado-moto'

export async function exportarRelatorioGarantiasAction(filtros: {
  lojaId?: string
  status?: string
  modeloId?: string
  statusFabrica?: string
  dataInicio?: string
  dataFim?: string
}) {
  const u = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(u.papel)) {
    throw new Error('Sem permissão')
  }
  const { lojaId, ...resto } = filtros
  return exportarRelatorioGarantias({ ...resto, lojaIds: await lojasDoUsuario(u, lojaId) })
}

// Recusa volta como valor ({ ok: false, erro }): em produção o React troca a mensagem do throw (#404).
export async function abrirGarantiaAction(...a: Parameters<typeof abrirGarantia>) {
  return acao(() => abrirGarantia(...a))
}

async function abrirGarantia(params: {
  motoId: string
  osId?: string
  descricao: string
  dataInicio: string
  dataPedidoPeca?: string
  numeroPedidoFabrica?: string
}) {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new RecusaUsuario('Sem permissão para abrir garantia')
  }

  // O RPC valida que moto.loja_id == p_loja_id; admins não têm lojaId próprio,
  // então sempre buscamos a loja da moto para passar ao RPC.
  const moto = await lojaDaMotoParaGravar(usuario, params.motoId)
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  await conferirVinculosDaConta(moto.lojaId, { osId: params.osId }, usuario.grupoLiberado)

  await gravarGarantia({ ...params, lojaId: moto.lojaId, abertaPor: usuario.id })
  revalidatePath('/garantias')
  revalidatePath('/vendas')
  revalidatePath(`/estoque/${params.motoId}`)
}

/** Abre a garantia pela função do banco, com prazo fixo de 30 dias a partir da abertura. */
async function gravarGarantia(g: {
  motoId: string
  lojaId: string
  abertaPor: string
  osId?: string
  descricao: string
  dataInicio: string
  dataPedidoPeca?: string
  numeroPedidoFabrica?: string
}) {
  // A loja da garantia é a da moto, que quem chama já achou na Conta e na loja que o usuário opera.
  await exigirLojaQueLanca(g.lojaId)
  const dataFim = addDias(g.dataInicio, 30)

  // A função do banco roda na transação que já travou a moto: um arquivar no meio faz recusar (#688).
  // O status sai da linha travada, a mesma que a função do banco vai ler.
  await db.transaction(async tx => {
    const naoAbre = motivoParaNaoAbrirGarantia((await travarMotoNaoArquivada(tx, g.motoId)).status)
    if (naoAbre) throw new RecusaUsuario(naoAbre)
    await tx.execute(sql`select abrir_garantia(${g.motoId}::uuid, ${g.lojaId}::uuid, ${g.abertaPor}::uuid,
      ${g.osId ?? null}::uuid, ${g.descricao}::text, ${g.dataInicio}::date, ${dataFim}::date,
      ${g.dataPedidoPeca ?? null}::date, ${g.numeroPedidoFabrica ?? null}::text)`)
  })
}

export async function sincronizarFabricaAction(): Promise<{
  porLoja: { loja: string; atualizadas: number; erros: number }[]
  semCredencial: string[]
}> {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new Error('Sem permissão')
  }

  const { contas, semCredencial } = await listarContasFabrica(usuario)
  const porLoja: { loja: string; atualizadas: number; erros: number }[] = []

  // Uma consulta só, do grupo ativo inteiro, agrupada em memória por
  // `lojaDaContaDaGarantia`: o pedido antigo de Varginha vive na conta velha, e
  // deixar esse desvio no SQL duplicaria a regra num segundo lugar.
  const lojaIdsDoGrupo = await listarLojaIdsDoGrupoAtivo(usuario)
  const doGrupo = await db
    .select({
      id: garantias.id,
      numeroPedidoFabrica: garantias.numeroPedidoFabrica,
      lojaId: garantias.lojaId,
      fabricaContaLojaId: garantias.fabricaContaLojaId,
    })
    .from(garantias)
    .where(and(
      inArray(garantias.lojaId, lojaIdsDoGrupo),
      isNotNull(garantias.numeroPedidoFabrica),
    ))

  // Sequencial: o portal é frágil e login em paralelo na mesma origem arrisca
  // derrubar a sessão da outra loja.
  for (const conta of contas) {
    const lista = doGrupo.filter(g => lojaDaContaDaGarantia(g) === conta.lojaId)

    if (lista.length === 0) {
      porLoja.push({ loja: conta.lojaNome, atualizadas: 0, erros: 0 })
      continue
    }

    let atualizadas = 0
    let erros = 0

    try {
      const session = await loginFabrica({ email: conta.email, senha: conta.senha })
      const agora = new Date()
      for (const g of lista) {
        if (!g.numeroPedidoFabrica) continue
        try {
          const status = await buscarStatusGarantiaFabrica(session, g.numeroPedidoFabrica)
          // null = portal fora, sessão expirada, ou pedido que não pertence a esta conta.
          // Gravar isso apagaria um status bom — inclusive os que disparam o alerta na tela.
          if (!status) { erros++; continue }
          await db
            .update(garantias)
            .set({ statusFabrica: status, statusFabricaSyncEm: agora })
            .where(eq(garantias.id, g.id))
          atualizadas++
        } catch {
          erros++
        }
      }
    } catch {
      // Login recusado ou portal fora do ar: a loja inteira falhou, mas as
      // outras ainda têm que sincronizar.
      erros = lista.length
    }

    porLoja.push({ loja: conta.lojaNome, atualizadas, erros })
  }

  revalidatePath('/garantias')
  return { porLoja, semCredencial }
}

export type ResultadoImportacaoFabrica = {
  /** `noCd`: chassis das motos que estão no CD e por isso ficaram sem garantia, para quem importa mandá-las a uma loja. */
  porLoja: { loja: string; importadas: number; semChassi: number; noCd: string[]; erro?: string }[]
  semCredencial: string[]
}

export async function importarGarantiasFabricaAction(): Promise<ResultadoImportacaoFabrica> {
  const usuario = await getUsuarioLogado()
  if (!['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel)) {
    throw new Error('Sem permissão')
  }

  const { contas, semCredencial } = await listarContasFabrica(usuario)
  const porLoja: ResultadoImportacaoFabrica['porLoja'] = []
  const lojaIdsDoGrupo = await listarLojaIdsDoGrupoAtivo(usuario)
  const contaId = await contaDoGrupoAtivo(usuario)

  // Carrega os números já lançados uma vez só, normalizados: quem lança à mão
  // grava "#38780", a importação grava "38780".
  const jaCadastrados = new Set(
    (await db
      .select({ numero: garantias.numeroPedidoFabrica })
      .from(garantias)
      .where(isNotNull(garantias.numeroPedidoFabrica)))
      .map(g => normalizarNumeroPedido(g.numero)),
  )

  for (const conta of contas) {
    let importadas = 0
    let semChassi = 0
    const noCd: string[] = []

    try {
      const session = await loginFabrica({ email: conta.email, senha: conta.senha })
      const lista = await listarPedidosGarantiaFabrica(session)

      // Varre a lista inteira. Antes parava no primeiro número já cadastrado, e
      // toda garantia mais antiga que tivesse ficado sem lançar nunca entrava.
      for (const { numeroPedido, dataAbertura, status: statusLista } of lista) {
        if (jaCadastrados.has(normalizarNumeroPedido(numeroPedido))) continue
        // Só o que ainda está andando na fábrica. Encerrada (ou situação que não
        // conhecemos) já se resolveu, e abrir_garantia poria uma moto vendida há
        // meses de volta em "em garantia".
        if (!garantiaEmAndamento(statusLista)) continue

        const { chassi, peca, status } = await buscarDetalhePedidoGarantia(session, numeroPedido)
        if (!chassi) {
          semChassi++
          continue
        }

        // Chassi exato em toda a Conta (moto transferida de grupo cai certo, a loja
        // da garantia sai de moto.loja_id); nunca em moto de outra Conta (#325). Final do chassi só dentro do grupo:
        // na base toda, um "3024" casaria com moto de outro CNPJ.
        // O exato vem numa consulta própria: junto com os do final, um corte de
        // linhas podia deixá-lo de fora e a garantia cair na moto errada.
        const alvo = chassi.replace(/\s+/g, '').toUpperCase()
        const colunas = { id: motos.id, lojaId: motos.lojaId, chassi: motos.chassi }
        const exata = await motoDaContaPorChassi(chassi, contaId, usuario.grupoLiberado)
        const exatas = exata ? [exata] : []
        const podeBuscarPeloFinal = /^[A-Z0-9]+$/.test(alvo) && alvo.length >= MIN_DIGITOS_SUFIXO_CHASSI && lojaIdsDoGrupo.length > 0
        // Duas já bastam para ser ambíguo; o limite só evita trazer o estoque inteiro.
        const candidatas = exatas.length || !podeBuscarPeloFinal
          ? exatas
          : await db.select(colunas).from(motos)
            .where(and(inArray(motos.lojaId, lojaIdsDoGrupo), ilike(motos.chassi, `%${alvo}`), motoNaoArquivada()))
            .limit(20)
        const moto = escolherMotoPorChassi(chassi, candidatas)
        if (!moto) {
          semChassi++
          continue
        }
        // O CD não recebe garantia (ADR-0030, D5 do #631). A moto nele não conta como importada nem como sem chassi, e o pedido
        // não entra em `jaCadastrados`: a próxima importação, depois da transferência para uma loja, abre a garantia dela.
        if (await lojaIdEhCd(moto.lojaId)) {
          if (!noCd.includes(moto.chassi)) noCd.push(moto.chassi)
          continue
        }

        await gravarGarantia({
          motoId: moto.id,
          lojaId: moto.lojaId,
          abertaPor: usuario.id,
          descricao: peca ?? `Pedido fábrica #${numeroPedido}`,
          dataInicio: dataAbertura,
          numeroPedidoFabrica: numeroPedido,
        })
        jaCadastrados.add(normalizarNumeroPedido(numeroPedido))

        // A garantia já existe a partir daqui — o update de status abaixo é só
        // enfeite e não pode derrubar a importação nem deixar de contar a garantia.
        importadas++

        // Marca a conta que trouxe o pedido, mesmo quando é a da própria loja: se
        // a moto for transferida depois, o Sincronizar tem que continuar batendo
        // na conta que enxerga o pedido, não na loja nova da moto.
        try {
          await db
            .update(garantias)
            .set({
              fabricaContaLojaId: conta.lojaId,
              ...(status ? { statusFabrica: status, statusFabricaSyncEm: new Date() } : {}),
            })
            .where(eq(garantias.numeroPedidoFabrica, numeroPedido))
        } catch {
          // Enfeite: a garantia já foi criada e contada acima.
        }
      }

      porLoja.push({ loja: conta.lojaNome, importadas, semChassi, noCd })
    } catch (e) {
      // Falha numa loja não pode calar as outras; o que já entrou fica.
      porLoja.push({
        loja: conta.lojaNome,
        importadas,
        semChassi,
        noCd,
        erro: motivoDoErro(e),
      })
    }
  }

  revalidatePath('/garantias')
  return { porLoja, semCredencial }
}

export async function encerrarGarantiaAction(garantiaId: string, observacao?: string, dataEncerramento?: string) {
  const usuario = await getUsuarioLogado()
  // A função do banco só compara com a loja do usuário: sem loja (admin_socio sem loja) ela deixa passar.
  const [garantia] = await db.select({ lojaId: garantias.lojaId }).from(garantias).where(eq(garantias.id, garantiaId)).limit(1)
  if (!garantia || !(await podeAbrirRegistroDaLoja(usuario, garantia.lojaId))) throw new Error('Garantia não encontrada')
  await db.execute(sql`select encerrar_garantia(${garantiaId}::uuid, ${usuario.id}::uuid, ${usuario.papel}::text,
    ${usuario.lojaId ?? null}::uuid, ${observacao ?? null}::text, ${dataEncerramento ?? null}::date)`)
  revalidatePath('/garantias')
  revalidatePath('/estoque')
}
