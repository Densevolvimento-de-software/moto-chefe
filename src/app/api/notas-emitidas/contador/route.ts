import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { cnpjsDoGrupo, grupoAtivoDaRequisicao } from '@/lib/grupo'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO, grupoTemVariosCnpjs } from '@/lib/grupo-cnpj'
import { periodoDoMesBrt } from '@/lib/data-venda'
import { emailValido, enviarEmail } from '@/lib/email'
import { registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { FRASE_ESCOLHER_CNPJ_DO_ENVIO, VALIDADE_LINK_DIAS, enviarAoContador, nomeNoEmail } from '@/lib/notas-contador'
import { notasParaContador, salvarEmailDoContador } from '@/lib/queries/notas-contador'
import { BUCKET_CONTADOR as BUCKET } from '@/lib/notas-contador-limpeza'

// Route Handler e não Server Action: o zip de um mês leva minutos e Server Action trava as outras (hotfix v1.2.2).
export const maxDuration = 300
// Folga para subir o zip, se for por link, e mandar o e-mail.
const PRAZO_DOWNLOADS_MS = 220_000
export const dynamic = 'force-dynamic'

async function baixar(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
}

async function publicar(grupoId: string, zip: Uint8Array): Promise<string | null> {
  const storage = clienteSupabaseAdmin().storage
  const caminho = `${grupoId}/${randomUUID()}.zip`
  const subir = () => storage.from(BUCKET).upload(caminho, zip, { contentType: 'application/zip' })
  let { error } = await subir()
  if (error) {
    // Bucket criado aqui e não na migração: o Postgres descartável do CI não tem o schema do Storage.
    await storage.createBucket(BUCKET, { public: false })
    ;({ error } = await subir())
  }
  if (error) {
    console.error('[notas-contador] falha ao subir o zip:', error.message)
    return null
  }
  const { data, error: erroLink } = await storage.from(BUCKET).createSignedUrl(caminho, VALIDADE_LINK_DIAS * 24 * 60 * 60)
  if (erroLink || !data) return null
  return data.signedUrl
}

const ERROS = {
  sem_notas: [404, 'Nenhuma nota autorizada ou cancelada de produção neste período.'],
  link: [502, 'Não deu para gerar o link do arquivo. Tente de novo.'],
  email: [502, 'O e-mail não saiu. Tente de novo em alguns minutos.'],
} as const

/**
 * "Enviar ao contador" (#402): produção, autorizadas e canceladas do período, de um CNPJ do grupo ativo (#629); grava o e-mail nesse CNPJ.
 * O corpo traz `cnpjGrupoId`; sem ele vale o único CNPJ do grupo. O id só vale se for da lista do grupo, lida com a Conta na consulta.
 */
export async function POST(req: NextRequest) {
  let usuario
  try {
    usuario = await getUsuarioLogado()
  } catch {
    return NextResponse.json({ error: 'Sessão expirada. Entre de novo.' }, { status: 401 })
  }
  if (!usuarioPodeAcessar(usuario, '/notas-emitidas')) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

  const corpo = await req.json().catch(() => ({})) as Record<string, unknown>
  const email = typeof corpo.email === 'string' ? corpo.email.trim() : ''
  if (!emailValido(email)) return NextResponse.json({ error: 'E-mail do contador inválido.' }, { status: 400 })
  const periodo = periodoDoMesBrt({
    de: typeof corpo.de === 'string' ? corpo.de : undefined,
    ate: typeof corpo.ate === 'string' ? corpo.ate : undefined,
  })

  const grupo = await grupoAtivoDaRequisicao(usuario)
  const doGrupo = { grupoId: grupo.id, contaId: usuario.papel === 'admin_geral' ? null : grupo.contaId }
  // O que não é texto nunca vira "sem escolha": '' não é id de nenhum CNPJ e cai na mesma recusa do inexistente.
  const pedido = corpo.cnpjGrupoId === undefined ? undefined : typeof corpo.cnpjGrupoId === 'string' ? corpo.cnpjGrupoId : ''
  const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id)
  const escolha = escolherCnpjDoGrupo(cnpjs, pedido)
  if (!escolha.ok) {
    return escolha.motivo === 'varios'
      ? NextResponse.json({ error: FRASE_ESCOLHER_CNPJ_DO_ENVIO }, { status: 400 })
      : NextResponse.json({ error: FRASE_CNPJ_NAO_ENCONTRADO }, { status: 404 })
  }
  const { cnpj } = escolha
  if (!(await salvarEmailDoContador({ ...doGrupo, cnpjGrupoId: cnpj.id, email }))) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

  const inicio = Date.now()
  const r = await enviarAoContador({
    grupo: nomeNoEmail(grupo.nome, cnpj, grupoTemVariosCnpjs(cnpjs)), ...periodo,
    notas: await notasParaContador({ ...doGrupo, ...periodo, cnpjGrupoId: cnpj.id }),
    tempoEsgotado: () => Date.now() - inicio > PRAZO_DOWNLOADS_MS,
  }, {
    baixar,
    publicar: zip => publicar(grupo.id, zip),
    enviar: async e => (await enviarEmail({ para: email, assunto: e.assunto, texto: e.texto, anexos: e.anexo ? [e.anexo] : undefined })).status === 'enviado',
  })
  if (!r.ok) {
    const [status, error] = ERROS[r.erro]
    return NextResponse.json({ error }, { status })
  }

  await registrarAcaoSensivelSemFalhar({
    tipo: 'notas_enviadas_contador', usuarioId: usuario.id, grupoId: grupo.id,
    detalhe: { para: email, cnpjGrupoId: cnpj.id, ...periodo, notas: r.notas, modo: r.modo, faltaram: r.faltaram },
  })
  return NextResponse.json(r)
}
