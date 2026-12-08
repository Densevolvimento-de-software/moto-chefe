'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { podeAgirNaLoja } from '@/lib/acesso-registro'
import { db } from '@/lib/db'
import { conferirMaquininhas } from '@/lib/maquininhas'
import { demandas } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { modeloUsavelNaLoja } from '@/lib/modelos-da-conta'
import { pagamentosFecham, somaPagamentos, type PagamentoEntrada } from '@/lib/pagamentos-entrada'
import { CAMPOS_PAGAMENTO_ENTRADA, pagamentosParaGravar } from '@/lib/pagamentos-gravacao'
import { lerDocumentoCliente } from '@/lib/documento'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { getGrupoIdDaLoja } from '@/lib/grupo'
import {
  PASTA_COMPROVANTES_SINAL, arquivosDoFormData, caminhoDoComprovanteSinal, recusaDosComprovantesSinal,
} from '@/lib/comprovante-sinal'

const ADMINS = ['admin_geral', 'admin_socio']
const PODE = ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor']
// Outra Conta, loja em que ele não age e id inexistente recebem a mesma frase.
const NAO_ENCONTRADA = 'Demanda não encontrada'
const DEMANDA_ENCERRADA = 'Esta demanda não está mais aberta'
const SINAL_JA_REGISTRADO = 'Esta demanda já tem sinal registrado'
const BUCKET = 'comprovantes'
const ERRO_NO_UPLOAD = 'Erro no upload'

/** Arquivos do sinal já conferidos (quantidade, formato, tamanho), ou a recusa lançada. Nada sobe aqui. */
function exigirComprovantesSinal(fd: FormData | undefined): File[] {
  const arquivos = arquivosDoFormData(fd)
  const recusa = recusaDosComprovantesSinal(arquivos)
  if (recusa) throw new Error(recusa)
  return arquivos
}

/**
 * Sobe os comprovantes para a pasta do grupo da loja (caminho montado aqui, nunca vindo do navegador).
 * Se um falhar, remove os que já subiram e lança `Erro no upload`. O detalhe do Storage vai só para o log do
 * servidor, nunca para a tela.
 */
async function subirComprovantesSinal(lojaId: string, arquivos: File[]): Promise<string[]> {
  const grupoId = await getGrupoIdDaLoja(lojaId)
  const storage = clienteSupabaseAdmin().storage.from(BUCKET)
  const subidos: string[] = []
  for (const arquivo of arquivos) {
    const caminho = caminhoDoComprovanteSinal(grupoId, arquivo.type, `${Date.now()}-${crypto.randomUUID()}`)
    let falha: unknown = null
    try {
      const { error } = await storage.upload(caminho, arquivo, { contentType: arquivo.type })
      if (error) falha = error
    } catch (e) {
      falha = e ?? 'exceção sem detalhe'
    }
    if (falha !== null) {
      console.error('[demandas] upload do comprovante do sinal falhou', falha)
      await removerComprovantesSinal(subidos)
      throw new Error(ERRO_NO_UPLOAD)
    }
    subidos.push(caminho)
  }
  return subidos
}

/** Sem a linha gravada, os arquivos ficariam órfãos no bucket. Falha aqui não esconde o erro original. */
async function removerComprovantesSinal(caminhos: string[]) {
  if (caminhos.length === 0) return
  try {
    const { error } = await clienteSupabaseAdmin().storage.from(BUCKET).remove(caminhos)
    if (error) console.error('[demandas] remoção de comprovantes do sinal falhou', caminhos.length, error)
  } catch (e) {
    console.error('[demandas] remoção de comprovantes do sinal falhou', caminhos.length, e)
  }
}

export type ClienteSnapshot = {
  clienteNome: string
  clienteCpf: string
  clienteCelular: string
  clienteEmail: string
  clienteCep: string
  clienteLogradouro: string
  clienteNumero: string
  clienteComplemento: string
  clienteBairro: string
  clienteCidade: string
  clienteEstado: string
}

export type DadosSinal = ClienteSnapshot & {
  /** Valor do sinal — obrigatório desde a 0089, é contra ele que a soma fecha. */
  valorSinal: number
  /** O sinal pode ser dividido em mais de uma forma de pagamento. */
  pagamentos: PagamentoEntrada[]
}

export type NovaDemanda = {
  modelo: string            // label exibido (marca + modelo)
  modeloId: string | null
  cor: string
  lojaId: string
  sinal?: DadosSinal | null
}

function validarSnapshot(s: ClienteSnapshot) {
  if (!s.clienteNome?.trim()) throw new Error('Nome do cliente é obrigatório')
  const doc = lerDocumentoCliente(s.clienteCpf)
  if (!doc.ok) throw new Error(doc.erro)
  if (!s.clienteCelular?.trim()) throw new Error('Celular do cliente é obrigatório')
}

/**
 * Confere o sinal e devolve a forma principal — a que vai para `meio_pagamento`,
 * lido pelo recibo impresso. O detalhe completo vai no jsonb `pagamentos`.
 */
function validarSinal(valorSinal: number, pgs: PagamentoEntrada[]): PagamentoEntrada {
  if (!(valorSinal > 0)) throw new Error('Valor do sinal é obrigatório')
  if (pgs.length === 0) throw new Error('Meio de pagamento do sinal é obrigatório')
  if (pgs.some(p => !p.tipo || !(p.valor > 0))) {
    throw new Error('Toda forma de pagamento precisa de tipo e valor')
  }
  if (!pagamentosFecham(pgs, valorSinal)) {
    throw new Error(
      `A soma das formas de pagamento (${somaPagamentos(pgs).toFixed(2)}) não bate com o sinal (${valorSinal.toFixed(2)})`,
    )
  }
  return pgs[0]
}

function snapshotCols(s: ClienteSnapshot) {
  return {
    clienteNome: s.clienteNome.trim(),
    clienteCpf: s.clienteCpf,
    clienteCelular: s.clienteCelular,
    clienteEmail: s.clienteEmail || null,
    clienteCep: s.clienteCep || null,
    clienteLogradouro: s.clienteLogradouro || null,
    clienteNumero: s.clienteNumero || null,
    clienteComplemento: s.clienteComplemento || null,
    clienteBairro: s.clienteBairro || null,
    clienteCidade: s.clienteCidade || null,
    clienteEstado: s.clienteEstado || null,
  }
}

// Com sinal, os comprovantes (1 a 5, campo `file` do FormData) são obrigatórios; sem sinal, o FormData é ignorado.
// Ordem: conferir tudo → subir → insert; se o insert falhar, os arquivos subidos são removidos.
export async function criarDemandaAction(dados: NovaDemanda, comprovantes?: FormData): Promise<{ id: string }> {
  const usuario = await getUsuarioLogado()
  if (!PODE.includes(usuario.papel)) throw new Error('Sem permissão')
  // Não-admins só criam na própria loja
  const effectiveLojaId = ADMINS.includes(usuario.papel) ? dados.lojaId : usuario.lojaId
  if (!effectiveLojaId) throw new Error('Usuário sem loja associada')
  if (!(await podeAgirNaLoja(usuario, effectiveLojaId))) throw new Error('Sem permissão para esta loja')
  if (!dados.modelo.trim() || !dados.cor.trim()) throw new Error('Modelo e cor são obrigatórios')
  if (dados.modeloId && !(await modeloUsavelNaLoja(effectiveLojaId, dados.modeloId))) {
    throw new Error('Modelo não encontrado')
  }
  const pagamentosDoSinal = pagamentosParaGravar(dados.sinal?.pagamentos ?? [], CAMPOS_PAGAMENTO_ENTRADA, [])
  if (dados.sinal) await conferirMaquininhas(db, effectiveLojaId, pagamentosDoSinal)

  const base = {
    modelo: dados.modelo.trim(),
    modeloId: dados.modeloId || null,
    cor: dados.cor.trim(),
    lojaId: effectiveLojaId,
    solicitanteId: usuario.id,
  }

  if (dados.sinal) {
    validarSnapshot(dados.sinal)
    const principal = validarSinal(dados.sinal.valorSinal, pagamentosDoSinal)
    const arquivos = exigirComprovantesSinal(comprovantes)
    const caminhos = await subirComprovantesSinal(effectiveLojaId, arquivos)
    let id: string
    try {
      const [row] = await db.insert(demandas).values({
        ...base,
        sinalRecebido: true,
        valorSinal: String(dados.sinal.valorSinal),
        meioPagamento: principal.tipo,
        pagamentos: pagamentosDoSinal,
        numero: sql`nextval('numero_venda_seq')`,
        sinalRecebidoEm: new Date(),
        comprovantesSinal: caminhos,
        ...snapshotCols(dados.sinal),
      }).returning({ id: demandas.id })
      id = row.id
    } catch (e) {
      await removerComprovantesSinal(caminhos)
      throw e
    }
    revalidatePath('/demandas')
    return { id }
  }

  const [row] = await db.insert(demandas)
    .values({ ...base, sinalRecebido: false })
    .returning({ id: demandas.id })
  revalidatePath('/demandas')
  return { id: row.id }
}

async function exigirDemandaNoEscopo(usuario: Awaited<ReturnType<typeof getUsuarioLogado>>, demandaId: string) {
  const [demanda] = await db.select({ lojaId: demandas.lojaId }).from(demandas).where(eq(demandas.id, demandaId)).limit(1)
  if (!demanda || !(await podeAgirNaLoja(usuario, demanda.lojaId))) throw new Error(NAO_ENCONTRADA)
}

export async function darBaixaAction(demandaId: string) {
  const usuario = await getUsuarioLogado()
  if (!ADMINS.includes(usuario.papel)) {
    throw new Error('Sem permissão para dar baixa')
  }
  await exigirDemandaNoEscopo(usuario, demandaId)
  await db.delete(demandas).where(eq(demandas.id, demandaId))
  revalidatePath('/demandas')
}

// Registrar o sinal numa demanda existente — passa a exigir o cadastro completo do cliente e os comprovantes
// do pagamento (1 a 5, campo `file` do FormData). Conferir tudo → subir → update; se o update não gravar, remove
// os subidos. Só vale para demanda aberta e ainda sem sinal: encerrada não pode ganhar comprovante (a referência
// nunca mais sairia e o arquivo não expiraria), e trocar um sinal existente passa pelo desmarcar (só admin).
// Marcar de novo depois de desmarcar substitui a lista de caminhos.
export async function marcarSinalDemandaAction(demandaId: string, sinal: DadosSinal, comprovantes?: FormData): Promise<{ id: string }> {
  const usuario = await getUsuarioLogado()
  if (!PODE.includes(usuario.papel)) throw new Error('Sem permissão')

  const [demanda] = await db.select({
    lojaId: demandas.lojaId, status: demandas.status, sinalRecebido: demandas.sinalRecebido, numero: demandas.numero,
  }).from(demandas).where(eq(demandas.id, demandaId)).limit(1)
  // Escopo primeiro: demanda de outra Conta recebe a mesma frase de id inexistente, seja qual for o estado dela.
  if (!demanda || !(await podeAgirNaLoja(usuario, demanda.lojaId))) throw new Error(NAO_ENCONTRADA)
  if (demanda.status !== 'aberta') throw new Error(DEMANDA_ENCERRADA)
  if (demanda.sinalRecebido) throw new Error(SINAL_JA_REGISTRADO)

  validarSnapshot(sinal)
  const pagamentos = pagamentosParaGravar(sinal.pagamentos ?? [], CAMPOS_PAGAMENTO_ENTRADA, [])
  const principal = validarSinal(sinal.valorSinal, pagamentos)
  await conferirMaquininhas(db, demanda.lojaId, pagamentos)
  const arquivos = exigirComprovantesSinal(comprovantes)

  const caminhos = await subirComprovantesSinal(demanda.lojaId, arquivos)
  try {
    const gravadas = await db.update(demandas).set({
      sinalRecebido: true,
      valorSinal: String(sinal.valorSinal),
      meioPagamento: principal.tipo,
      pagamentos,
      // atribui número do recibo só na primeira vez
      numero: demanda.numero ?? sql`nextval('numero_venda_seq')`,
      sinalRecebidoEm: new Date(),
      comprovantesSinal: caminhos,
      ...snapshotCols(sinal),
    }).where(and(
      eq(demandas.id, demandaId), eq(demandas.lojaId, demanda.lojaId),
      eq(demandas.status, 'aberta'), eq(demandas.sinalRecebido, false),
    )).returning({ id: demandas.id })
    // Entre a leitura e o update a demanda saiu (baixa), foi encerrada (venda/reserva) ou ganhou sinal: nada gravou.
    if (gravadas.length === 0) throw new Error(NAO_ENCONTRADA)
  } catch (e) {
    await removerComprovantesSinal(caminhos)
    throw e
  }

  revalidatePath('/demandas')
  return { id: demandaId }
}

/**
 * Link assinado (10 min) do comprovante `indice` do sinal. O caminho sai da linha da demanda, nunca do navegador;
 * a demanda só abre se for de loja em que o usuário age.
 */
export async function linkComprovanteSinalAction(demandaId: string, indice: number): Promise<string> {
  const usuario = await getUsuarioLogado()
  if (!PODE.includes(usuario.papel)) throw new Error('Sem permissão')

  const [demanda] = await db.select({ lojaId: demandas.lojaId, comprovantesSinal: demandas.comprovantesSinal })
    .from(demandas).where(eq(demandas.id, demandaId)).limit(1)
  if (!demanda || !(await podeAgirNaLoja(usuario, demanda.lojaId))) throw new Error(NAO_ENCONTRADA)

  const caminhos = demanda.comprovantesSinal ?? []
  const caminho = Number.isInteger(indice) && indice >= 0 ? caminhos[indice] : undefined
  if (!caminho || !caminho.startsWith(PASTA_COMPROVANTES_SINAL) || caminho.includes('..')) {
    throw new Error('Comprovante não encontrado')
  }

  const { data, error } = await clienteSupabaseAdmin().storage.from(BUCKET).createSignedUrl(caminho, 600)
  if (error || !data?.signedUrl) throw new Error('Erro ao gerar URL do comprovante')
  return data.signedUrl
}

// Desmarcar o sinal (remover a prioridade) — ação sensível, só admin.
export async function desmarcarSinalDemandaAction(demandaId: string) {
  const usuario = await getUsuarioLogado()
  if (!ADMINS.includes(usuario.papel)) throw new Error('Sem permissão para desmarcar o sinal')
  await exigirDemandaNoEscopo(usuario, demandaId)

  await db.update(demandas)
    // Os caminhos saem da linha; o cron de limpeza apaga os arquivos que ficaram sem demanda.
    .set({ sinalRecebido: false, comprovantesSinal: null })
    .where(eq(demandas.id, demandaId))
  revalidatePath('/demandas')
}
