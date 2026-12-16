'use server'

import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { cnpjsDoGrupo, getGrupoAtivo, type Grupo } from '@/lib/grupo'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { cnpjsComCertificado } from '@/lib/queries/leitura-sefaz'
import { FRASE_CNPJ_INATIVO, fraseSemCertificado } from '@/lib/sefaz/frases-leitura'
import { sincronizarCnpj } from '@/lib/sefaz/sincronizar'
import { CSTAT_CONSUMO_INDEVIDO, cstatNormal } from '@/lib/sefaz/nsu'
import { revalidatePath } from 'next/cache'

/** `janelaIntacta`: recusa que veio antes da janela de 1 hora. Ela segue aberta, e a tela não trava os botões. */
export type ResultadoAtualizacao = { ok: boolean; mensagem: string; janelaIntacta?: true }

// Esta frase só aparece numa chamada sem CNPJ em grupo de 2 ou mais: tela de 1 CNPJ aberta antes de o grupo ganhar o 2º CNPJ, ou pedido direto à action.
const FRASE_ESCOLHER_CNPJ_DA_LEITURA = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da leitura.'

// O CNPJ que o clique tentou ler (o escolhido, ou o único do grupo) e quem mais tem A1: a mesma frase da linha do CNPJ na tela.
async function fraseSemCertificadoDoClique(grupo: Pick<Grupo, 'id' | 'contaId'>, cnpjGrupoId: string | undefined) {
  const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id)
  const alvo = escolherCnpjDoGrupo(cnpjs, cnpjGrupoId)
  return alvo.ok ? fraseSemCertificado(cnpjs, await cnpjsComCertificado(grupo.id), alvo.cnpj.id) : FRASE_CNPJ_NAO_ENCONTRADO
}

/**
 * Leitura da SEFAZ de um CNPJ do grupo ativo — o ÚNICO caminho que fala com a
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
 * `cnpjGrupoId` vem do navegador e quem o valida é `sincronizarCnpj` (grupo e Conta). Sem ele, lê o único CNPJ do grupo.
 */
export async function atualizarLeituraSefaz(desdeZero = false, cnpjGrupoId?: string): Promise<ResultadoAtualizacao> {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/radar-fiscal')) return { ok: false, mensagem: 'Sem permissão', janelaIntacta: true }

  const grupo = await getGrupoAtivo(usuario)
  const r = await sincronizarCnpj(grupo, cnpjGrupoId, new Date(), { desdeZero })
  revalidatePath('/radar-fiscal')

  if (r.status === 'esperando') {
    return { ok: false, mensagem: 'Ainda dentro da janela de 1 hora da SEFAZ — nada foi consultado.' }
  }
  if (r.status === 'sem_certificado') {
    return { ok: false, mensagem: await fraseSemCertificadoDoClique(grupo, cnpjGrupoId) }
  }
  if (r.status === 'cnpj_inativo') {
    return { ok: false, mensagem: FRASE_CNPJ_INATIVO, janelaIntacta: true }
  }
  if (r.status === 'erro') {
    return { ok: false, mensagem: r.erro ?? 'Falha ao falar com a SEFAZ.' }
  }
  if (r.status === 'cnpj_recusado') {
    return { ok: false, mensagem: r.motivo === 'varios' ? FRASE_ESCOLHER_CNPJ_DA_LEITURA : FRASE_CNPJ_NAO_ENCONTRADO, janelaIntacta: true }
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
  if (r.cStat !== undefined && !cstatNormal(r.cStat)) {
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
