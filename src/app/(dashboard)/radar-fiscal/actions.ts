'use server'

import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { getGrupoAtivo } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { sincronizarCnpj } from '@/lib/sefaz/sincronizar'
import { CSTAT_DOCUMENTO_LOCALIZADO, CSTAT_NENHUM_DOCUMENTO, CSTAT_CONSUMO_INDEVIDO } from '@/lib/sefaz/nsu'
import { revalidatePath } from 'next/cache'

export type ResultadoAtualizacao = { ok: boolean; mensagem: string }

// Provisória: o Atualizar ainda não escolhe o CNPJ (a tela do Radar por CNPJ troca esta frase). Só aparece com 2 ou mais CNPJs no grupo.
const FRASE_ESCOLHER_CNPJ_DA_LEITURA = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da leitura.'

/**
 * Leitura da SEFAZ para o grupo ativo — o ÚNICO caminho que fala com a
 * Distribuição DF-e. Não existe mais cron: nada consulta a SEFAZ sozinho, a
 * hora de consultar é a hora em que alguém clica nesta tela.
 *
 * A reivindicação atômica da janela não é reimplementada aqui, nem
 * contornada: se a janela de 1 hora estiver fechada, `sincronizarCnpj`
 * devolve 'esperando' sem mandar nada pra SEFAZ. O botão desabilitado na tela
 * é conveniência, não é a defesa — quem garante é o UPDATE condicional (e o
 * INSERT ... ON CONFLICT DO NOTHING) lá dentro, único ponto capaz de barrar
 * duas execuções simultâneas (duas abas, duas pessoas).
 *
 * `desdeZero` é a releitura: em vez de continuar do NSU guardado, pede a fila
 * inteira dos últimos 90 dias. É o que alcança documento que a SEFAZ já
 * entregou e que não virou nota — o ponteiro normal só anda pra frente e
 * nunca voltaria lá sozinho.
 *
 * Sem CNPJ escolhido: lê o único CNPJ do grupo (hoje todo grupo tem um só).
 */
export async function atualizarLeituraSefaz(desdeZero = false): Promise<ResultadoAtualizacao> {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/radar-fiscal')) return { ok: false, mensagem: 'Sem permissão' }

  const grupo = await getGrupoAtivo(usuario)
  const r = await sincronizarCnpj(grupo, undefined, new Date(), { desdeZero })
  revalidatePath('/radar-fiscal')

  if (r.status === 'esperando') {
    return { ok: false, mensagem: 'Ainda dentro da janela de 1 hora da SEFAZ — nada foi consultado.' }
  }
  if (r.status === 'sem_certificado') {
    return { ok: false, mensagem: 'Este grupo não tem certificado digital cadastrado. Envie em /admin/certificados.' }
  }
  if (r.status === 'erro') {
    return { ok: false, mensagem: r.erro ?? 'Falha ao falar com a SEFAZ.' }
  }
  if (r.status === 'cnpj_recusado') {
    return { ok: false, mensagem: r.motivo === 'varios' ? FRASE_ESCOLHER_CNPJ_DA_LEITURA : FRASE_CNPJ_NAO_ENCONTRADO }
  }

  // status 'ok' NÃO quer dizer que a SEFAZ aceitou: a chamada foi bem-sucedida
  // e o cStat foi gravado, mas 656 (consumo indevido) chega exatamente assim —
  // 'ok' com zero documento. Dizer "nenhuma nota nova" aqui esconderia uma
  // recusa que precisa de ação. Foi o caso real do grupo Vale em 14/09.
  if (r.cStat === CSTAT_CONSUMO_INDEVIDO) {
    return {
      ok: false,
      mensagem: 'A SEFAZ recusou por consumo indevido (656) — a fila deste CNPJ já foi lida ' +
        'recentemente, possivelmente por outro sistema. A próxima tentativa só sai daqui a 1 hora.',
    }
  }
  if (r.cStat !== undefined && r.cStat !== CSTAT_DOCUMENTO_LOCALIZADO && r.cStat !== CSTAT_NENHUM_DOCUMENTO) {
    return { ok: false, mensagem: `A SEFAZ respondeu cStat ${r.cStat}, que não é um retorno normal. Nada foi lido.` }
  }

  // O descarte entra na MESMA frase do resultado, e não só em `ultimo_erro`:
  // "20 documentos lidos" com 20 descartados é o retrato de uma leitura que
  // não gravou nota nenhuma — e é essa a diferença entre "esta empresa não
  // recebeu nota" e "o sistema não entendeu o que a SEFAZ mandou".
  const descarte = r.descartados === 0
    ? ''
    : r.descartados === 1
      ? ' 1 deles o sistema não conseguiu ler.'
      : ` ${r.descartados} deles o sistema não conseguiu ler.`

  if (r.documentos === 0) {
    return {
      ok: true,
      mensagem: desdeZero
        ? 'A SEFAZ não tem nenhum documento para este CNPJ nos últimos 90 dias.'
        : 'Nenhum documento novo na SEFAZ.',
    }
  }
  return {
    ok: r.descartados === 0,
    mensagem: (r.documentos === 1
      ? '1 documento lido da SEFAZ.'
      : `${r.documentos} documentos lidos da SEFAZ.`) + descarte,
  }
}
