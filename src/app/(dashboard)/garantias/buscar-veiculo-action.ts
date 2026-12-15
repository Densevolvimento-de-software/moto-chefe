'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirLojaQueLanca, podeAgirNaLoja } from '@/lib/acesso-registro'
import { modeloUsavelNaLoja } from '@/lib/modelos-da-conta'
import { db } from '@/lib/db'
import { motos, modelos, lojas, historicoEstoque } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { cnpjGrupoDaLoja, contaDoGrupoAtivo } from '@/lib/grupo'
import { contaDaLoja } from '@/lib/conta'
import { buscarMotosPorChassi } from '@/lib/busca-chassi'
import { acao } from '@/lib/resultado-action'

const ADMINS = ['admin_geral', 'admin_socio', 'aux_adm']

export type VeiculoGarantia = {
  motoId: string
  chassi: string
  marca: string
  modelo: string
  cor: string
  status: string
  lojaId: string
  lojaNome: string
  clienteNome?: string | null
}

// Motos da Conta do grupo ativo, em qualquer loja dela (estoque ou vendidas): a garantia
// é aberta na loja da própria moto. admin_geral acha de qualquer Conta (#325).
export async function buscarVeiculoGarantiaAction(chassi: string): Promise<VeiculoGarantia[]> {
  const usuario = await getUsuarioLogado()
  const termo = chassi.trim().toUpperCase()
  if (termo.length < 3) return []

  const conta = await contaDoGrupoAtivo(usuario)
  const resultados = await buscarMotosPorChassi(termo, {
    contaDasMotos: usuario.papel === 'admin_geral' ? null : conta,
    contaDoComprador: conta,
    grupoLiberado: usuario.grupoLiberado,
    limite: 10,
  })
  return resultados.map(m => ({
    motoId: m.motoId, chassi: m.chassi, marca: m.marca, modelo: m.modelo, cor: m.cor,
    status: m.status, lojaId: m.lojaId, lojaNome: m.lojaNome, clienteNome: m.clienteNome,
  }))
}

// Só a recusa do CD volta como { ok: false, erro }: lançada, a frase some no build de produção (#404). Os `throw new Error`
// daqui seguem lançados, como antes.
export async function cadastrarVeiculoGarantiaAction(...a: Parameters<typeof cadastrarVeiculoGarantia>) {
  return acao(() => cadastrarVeiculoGarantia(...a))
}

async function cadastrarVeiculoGarantia(input: {
  chassi: string
  modeloId: string
  cor: string
  lojaId: string
  notaFiscalEntrada: string
}): Promise<VeiculoGarantia> {
  const usuario = await getUsuarioLogado()
  if (!ADMINS.includes(usuario.papel)) throw new Error('Sem permissão')

  const chassi = input.chassi.trim().toUpperCase()
  if (!chassi) throw new Error('Chassi é obrigatório')
  if (!input.modeloId) throw new Error('Modelo é obrigatório')
  if (!input.cor.trim()) throw new Error('Cor é obrigatória')
  if (!input.notaFiscalEntrada.trim()) throw new Error('Nota fiscal de entrada é obrigatória')

  // aux_adm só cadastra na própria loja; admins escolhem a loja no formulário
  const lojaId = ['admin_geral', 'admin_socio'].includes(usuario.papel)
    ? input.lojaId
    : usuario.lojaId
  if (!lojaId) throw new Error('Loja é obrigatória')
  if (!(await podeAgirNaLoja(usuario, lojaId))) throw new Error('Sem permissão para esta loja')
  await exigirLojaQueLanca(lojaId)
  if (!(await modeloUsavelNaLoja(lojaId, input.modeloId))) throw new Error('Modelo não encontrado')
  // Garantia grava o CNPJ de entrada da loja que a recebe, sem perguntar (#630). O CD, que não tem CNPJ, já foi recusado acima (#631).
  const cnpjDaLoja = await cnpjGrupoDaLoja(await contaDaLoja(lojaId), lojaId)

  try {
    const [nova] = await db.insert(motos).values({
      chassi,
      modeloId: input.modeloId,
      lojaId,
      cnpjEntradaId: cnpjDaLoja?.cnpjGrupoId,
      status: 'montada', // já elegível para abrir garantia imediatamente
      cor: input.cor.trim().toUpperCase(),
      notaFiscalEntrada: input.notaFiscalEntrada.trim(),
      // Só existe para registrar a garantia de um veículo externo — NUNCA é
      // estoque. O filtro em listarMotos a mantém fora do Showroom.
      somenteGarantia: true,
    }).returning({ id: motos.id, lojaId: motos.lojaId, status: motos.status, cor: motos.cor, chassi: motos.chassi })

    await db.insert(historicoEstoque).values({
      motoId: nova.id,
      lojaDestinoId: lojaId,
      usuarioId: usuario.id,
      tipo: 'entrada',
      statusNovo: 'montada',
      observacao: 'Cadastro via abertura de garantia',
    })

    const [modelo] = await db
      .select({ marca: modelos.marca, modelo: modelos.modelo })
      .from(modelos)
      .where(eq(modelos.id, input.modeloId))
      .limit(1)

    const [loja] = await db
      .select({ nome: lojas.nome })
      .from(lojas)
      .where(eq(lojas.id, lojaId))
      .limit(1)

    return {
      motoId:   nova.id,
      chassi:   nova.chassi,
      marca:    modelo?.marca ?? '',
      modelo:   modelo?.modelo ?? '',
      cor:      nova.cor,
      status:   nova.status,
      lojaId:   nova.lojaId,
      lojaNome: loja?.nome ?? '',
    }
  } catch (e: any) {
    const isDup = e.code === '23505' || e.cause?.code === '23505' ||
      e.message?.includes('unique') || e.message?.includes('duplicate key')
    if (isDup) throw new Error('Já existe uma moto cadastrada com esse chassi')
    throw e
  }
}
