import { NextRequest, NextResponse } from 'next/server'
import { getUsuarioLogado } from '@/lib/auth'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { FRASE_FALHOU, grupoExiste, lerContasDoGrupo, type ResultadoLeituraOpenFinance } from '@/lib/open-finance-contas'

// Route Handler, não Server Action (como o PIX): a leitura pode passar de 1 min e uma Server Action demorada travaria as outras da tela.
// Pior caso de 90 s (sessão, contas e cartões, 30 s cada); 300 s dá folga de mais de 3 vezes.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

/**
 * Lê as contas que a URL do mcp.ai do grupo traz e guarda a lista. O navegador manda só `{ grupoId }`: a Rede e a URL saem do
 * banco. A ordem importa: sessão, papel, id, grupo, Liberação deste grupo, e só então o mcp.ai. Quem não é Admin Geral recebe a
 * mesma recusa para id que existe e que não existe.
 */
export async function POST(req: NextRequest) {
  let usuario
  try {
    usuario = await getUsuarioLogado()
  } catch {
    return NextResponse.json({ error: 'Sessão expirada' }, { status: 401 })
  }
  if (usuario.papel !== 'admin_geral') {
    return NextResponse.json({ error: 'Acesso restrito ao Admin Geral' }, { status: 403 })
  }

  const corpo = (await req.json().catch(() => null)) as { grupoId?: unknown } | null
  const grupoId = typeof corpo?.grupoId === 'string' ? corpo.grupoId : ''

  try {
    if (!(await grupoExiste(grupoId))) return NextResponse.json({ error: 'Grupo não encontrado' }, { status: 404 })
    // O grupo do pedido, não o ativo do menu: ação sobre um registro decide pelo grupo dele (ADR-0022).
    if (!(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId))) {
      return NextResponse.json({ error: MENSAGEM_LIBERACAO_DESLIGADA }, { status: 403 })
    }
    const resultado = await lerContasDoGrupo(grupoId)
    return NextResponse.json(resultado, { status: resultado.ok ? 200 : 502 })
  } catch (e) {
    // Sem a mensagem nem a causa: a de uma falha de conexão ou de credencial pode trazer a URL, que é senha.
    console.error('[open-finance] falhou', e instanceof Error ? e.name : 'desconhecido')
    return NextResponse.json({ ok: false, situacao: 'falhou', erro: FRASE_FALHOU } satisfies ResultadoLeituraOpenFinance, { status: 500 })
  }
}
