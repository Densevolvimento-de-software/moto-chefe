import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, notasFiscaisSaida, notasFiscaisSaidaCartas } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { contaDoEditor, podeUsuarioVerGrupo } from '@/lib/grupo'
import { ehUuid } from '@/lib/uuid'
import { configNotaGateway, consultarCartaCorrecao, dadosDaEmpresaNaNg, xmlCartaCorrecao } from '@/lib/notagateway/client'
import { divergenciaDeAmbiente } from '@/lib/notagateway/ambiente'
import { montarCartaPdf } from '@/lib/notagateway/carta-pdf-dados'
import { gerarCartaPdf } from '@/lib/notagateway/carta-pdf'
import { podeOperarNfSaida } from '@/app/(dashboard)/vendas/papeis-nf-saida'

const NAO_ENCONTRADA = { error: 'Não encontrada' }
const FALHA_NA_MONTAGEM = 'Não deu para montar o PDF da carta agora. Tente de novo em alguns minutos ou baixe o XML da carta.'

/** A carta autorizada, lida já dentro da Conta do usuário; outra Conta e id inexistente dão o mesmo `undefined`. */
async function cartaAutorizadaDaConta(id: string, contaId: string | null) {
  const [linha] = await db.select({
    carta: notasFiscaisSaidaCartas,
    numeroNf: notasFiscaisSaida.numero,
    chaveNf: notasFiscaisSaida.chave,
    payloadNf: notasFiscaisSaida.payload,
  })
    .from(notasFiscaisSaidaCartas)
    .innerJoin(notasFiscaisSaida, eq(notasFiscaisSaida.id, notasFiscaisSaidaCartas.notaId))
    .innerJoin(grupos, eq(grupos.id, notasFiscaisSaidaCartas.grupoId))
    .where(and(
      eq(notasFiscaisSaidaCartas.id, id),
      eq(notasFiscaisSaidaCartas.situacao, 'autorizada'),
      contaId ? eq(grupos.contaId, contaId) : undefined,
    ))
    .limit(1)
  return linha
}

/**
 * PDF da carta de correção (#396), gerado a cada clique a partir do XML da Nota Gateway (que não entrega PDF).
 * Mesmas travas da rota do XML, com a Conta já no `where`: carta de outra Conta e id inexistente respondem
 * o mesmo 404. Erro da NG ou do gerador vira frase do MOVA; o corpo da resposta da NG não sai daqui.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let usuario
  try {
    usuario = await getUsuarioLogado()
  } catch {
    return NextResponse.redirect(new URL('/login', req.url))
  }
  if (!podeOperarNfSaida(usuario.papel)) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

  const { id } = await params
  const linha = ehUuid(id) ? await cartaAutorizadaDaConta(id, await contaDoEditor(usuario)) : undefined
  if (!linha || !(await podeUsuarioVerGrupo(usuario, linha.carta.grupoId))) return NextResponse.json(NAO_ENCONTRADA, { status: 404 })
  const { carta } = linha

  const cfg = await configNotaGateway(carta.grupoId)
  if (!cfg) return NextResponse.json({ error: 'Emissão pelo MOVA não configurada para este grupo' }, { status: 409 })
  const divergencia = divergenciaDeAmbiente(carta.ambiente, cfg.ambiente, 'baixar o PDF')
  if (divergencia) return NextResponse.json({ error: divergencia }, { status: 409 })

  try {
    const [xml, consultada, emitente] = await Promise.all([
      xmlCartaCorrecao(cfg, carta.idExterno),
      consultarCartaCorrecao(cfg, carta.idExterno),
      dadosDaEmpresaNaNg(cfg),
    ])
    if (!consultada) throw new Error('carta desconhecida na Nota Gateway')
    const dados = montarCartaPdf({
      xml,
      carta: {
        numero: carta.numero,
        correcao: carta.correcao,
        condicoesUso: consultada.condicoesUso,
        chaveAcesso: linha.chaveNf ?? consultada.chaveAcesso,
        protocolo: carta.protocolo ?? consultada.protocolo,
        ambiente: cfg.ambiente,
        dataEvento: consultada.dataCriacao ?? carta.criadoEm.toISOString(),
      },
      emitente,
      destinatario: (linha.payloadNf as { cliente?: unknown } | null)?.cliente,
    })
    if (!dados.ok) return NextResponse.json({ error: dados.erro }, { status: 502 })
    const pdf = await gerarCartaPdf(dados.carta)
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="carta-correcao-nf${linha.numeroNf ?? ''}-${carta.numero}.pdf"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    // Só o nome do erro: a mensagem de uma falha da NG pode trazer o empresaId ou o token (#126).
    console.error('[carta-pdf] falha ao montar o PDF:', err instanceof Error ? err.name : 'erro desconhecido')
    return NextResponse.json({ error: FALHA_NA_MONTAGEM }, { status: 502 })
  }
}
