import { NextRequest, NextResponse } from 'next/server'
import { getUsuarioLogado } from '@/lib/auth'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { saidaDeOutroSite } from '@/lib/login-fabrica'
import { grupoExiste } from '@/lib/open-finance-contas'
import { converterGrupo, FRASE_CONVERSAO_FALHOU, type ResultadoDaConversaoNoGrupo } from '@/lib/open-finance-conversao-gravacao'

// Route Handler, não Server Action (como a leitura do grupo): ler a URL do mcp.ai pode passar de 1 min e uma Server Action demorada
// travaria as outras da tela. Pior caso de 90 s (sessão, contas e cartões, 30 s cada); 300 s dá folga de mais de 3 vezes.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

const liberacaoDesligada = () => NextResponse.json({ error: MENSAGEM_LIBERACAO_DESLIGADA }, { status: 403 })

/**
 * Converte o Open Finance do grupo para as respostas por conta. O navegador manda só `{ grupoId }`: a Rede, a URL e a configuração de
 * hoje saem do banco, e qualquer outro campo do pedido é ignorado. A ordem importa: sessão, papel, origem (a conversão sempre grava),
 * id, grupo, Liberação deste grupo, e só então o que lê o mcp.ai; a Liberação é conferida de novo dentro da gravação, com o grupo
 * trancado, e desligada no meio da leitura dá o mesmo 403. Quem não é Admin Geral recebe a mesma recusa para id que existe e que não
 * existe. Convertido 200; recusa pela regra (inclusive "já convertido") ou leitura descartada 409; falha da leitura ou da gravação
 * 502; falha interna fora da conversão (conferir o grupo ou a Liberação), 500, como na rota da leitura.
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
  // Route Handler não ganha a conferência de origem que o Next faz nas Server Actions, e este grava: formulário de outro site, com o
  // cookie da sessão, não pode converter. Pedido sem cabeçalho de origem não veio de outro site num navegador.
  if (saidaDeOutroSite(req.headers.get('origin'), req.nextUrl.origin)) {
    return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })
  }

  const corpo = (await req.json().catch(() => null)) as { grupoId?: unknown } | null
  const grupoId = typeof corpo?.grupoId === 'string' ? corpo.grupoId : ''
  try {
    if (!(await grupoExiste(grupoId))) return NextResponse.json({ error: 'Grupo não encontrado' }, { status: 404 })
    // O grupo do pedido, não o ativo do menu: ação sobre um registro decide pelo grupo dele (ADR-0022).
    if (!(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId))) return liberacaoDesligada()
    const resultado = await converterGrupo({ grupoId, usuarioId: usuario.id })
    // Desligada durante a leitura: a mesma recusa de quem pediu com a Liberação já desligada.
    if (!resultado.ok && resultado.situacao === 'desligada') return liberacaoDesligada()
    return NextResponse.json(resultado, { status: resultado.ok ? 200 : resultado.situacao === 'falhou' ? 502 : 409 })
  } catch (e) {
    // Sem a mensagem nem a causa: a de uma falha de conexão ou de credencial pode trazer a URL, que é senha.
    console.error('[open-finance] conversão falhou', e instanceof Error ? e.name : 'desconhecido')
    return NextResponse.json({ ok: false, situacao: 'falhou', erro: FRASE_CONVERSAO_FALHOU } satisfies ResultadoDaConversaoNoGrupo, { status: 500 })
  }
}
