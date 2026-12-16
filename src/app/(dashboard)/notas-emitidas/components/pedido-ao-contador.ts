import { plural } from '@/lib/texto'

export type RetornoDoEnvio = { ok: boolean; mensagem: string }

/**
 * O pedido de envio e a frase do resultado, os mesmos no diálogo de 1 CNPJ e na linha de cada CNPJ. Route Handler e não Server Action:
 * o envio leva minutos (ver a rota). `notasDoResumo` vale quando a resposta não traz a contagem.
 */
export async function pedirEnvioAoContador(
  corpo: { email: string; de: string; ate: string; cnpjGrupoId?: string },
  notasDoResumo: number,
): Promise<RetornoDoEnvio> {
  try {
    const r = await fetch('/api/notas-emitidas/contador', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })
    const resposta = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, mensagem: resposta?.error ?? 'O envio falhou. Tente de novo.' }
    const faltaram = resposta?.faltaram > 0 ? ` ${plural(resposta.faltaram, 'arquivo não estava disponível', 'arquivos não estavam disponíveis')}; a lista foi no zip.` : ''
    return { ok: true, mensagem: `${plural(resposta?.notas ?? notasDoResumo, 'nota enviada', 'notas enviadas')} para ${corpo.email}${resposta?.modo === 'link' ? ', por link' : ''}.${faltaram}` }
  } catch {
    return { ok: false, mensagem: 'O envio falhou. Confira a conexão e tente de novo.' }
  }
}
