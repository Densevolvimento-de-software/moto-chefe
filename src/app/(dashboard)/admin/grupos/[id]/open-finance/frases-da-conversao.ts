// Frases do resultado da conversão (#634, PR4c): a rota devolve só códigos e contagens (nunca nome, id ou final de conta), e o texto de cada
// motivo mora aqui, numa tabela só. Cada recusa diz o motivo, o que fazer e que nada mudou; com 2 motivos ou mais, uma chamada e um item por motivo.
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import type { Contagens, MotivoDaRecusa } from '@/lib/open-finance-conversao'
import type { ResultadoDaConversaoNoGrupo } from '@/lib/open-finance-conversao-gravacao'
import { TETO_CUSTO_DA_CONTA } from '@/lib/open-finance-por-conta'
import { comMaiuscula, emLista, plural } from '@/lib/texto'

export type FraseDoResultado =
  | { tipo: 'sucesso'; frase: string }
  // `itens` só vem com 2 motivos ou mais; com um, a `frase` já traz o motivo.
  | { tipo: 'erro'; frase: string; itens: string[] }

type Motivo = { motivo: string; fazer: string }

const NADA_MUDOU = 'Nada mudou.'
const SEM_CONTAGEM: Contagens = { contas: 0, pix: 0, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }

const sobra = ({ sobrasPix, sobrasDespesa }: Contagens) => emLista([
  ...(sobrasPix > 0 ? [plural(sobrasPix, 'ID do Editar grupo', 'IDs do Editar grupo')] : []),
  ...(sobrasDespesa > 0 ? [plural(sobrasDespesa, 'linha de Despesas', 'linhas de Despesas')] : []),
])

const MOTIVOS: Record<MotivoDaRecusa, (c: Contagens) => Motivo> = {
  sobra: c => ({
    motivo: `${sobra(c)} ${c.sobrasPix + c.sobrasDespesa === 1 ? 'não acha conta' : 'não acham conta'} na URL.`,
    fazer: 'Corrija ou tire em Editar grupo e converta de novo.',
  }),
  titular_de_outra_rede: c => ({
    motivo: `${plural(c.outraRede, 'conta liberada hoje é de titular de outra Rede', 'contas liberadas hoje são de titular de outra Rede')}.`,
    fazer: 'Tire a liberação em Editar grupo (ID do PIX ou linha de Despesas) e converta de novo.',
  }),
  // O outro grupo pode ser da MESMA Rede: a frase nunca diz "outra Rede".
  sim_em_outro_grupo: c => ({
    motivo: `${plural(c.simEmOutroGrupo, 'conta já responde', 'contas já respondem')} "Sim" em outro grupo.`,
    fazer: 'A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo.',
  }),
  // Defeito do MOVA, não do grupo: o admin não tem o que corrigir.
  diverge: c => ({
    motivo: `${plural(c.divergentes, 'conta ficaria diferente', 'contas ficariam diferentes')} do PIX e das Despesas de hoje.`,
    fazer: 'É defeito do MOVA, não do grupo: avise o desenvolvimento.',
  }),
  grupo_inativo: () => ({ motivo: 'o grupo está inativo.', fazer: 'Ative o grupo em Editar grupo e converta de novo.' }),
  sem_url_propria: () => ({ motivo: 'o grupo não tem URL própria.', fazer: 'Cole a URL do grupo acima e converta de novo.' }),
  custo_acima_do_teto: () => ({
    motivo: `o custo do PIX do grupo passa de ${Math.round(TETO_CUSTO_DA_CONTA * 100)}%.`,
    fazer: 'Corrija o custo do PIX na Precificação (aba PIX) e converta de novo.',
  }),
  leitura_invalida: () => ({ motivo: 'a URL trouxe uma conta com identificação inválida.', fazer: 'Leia de novo; se repetir, confira a conexão no mcp.ai.' }),
  sem_contas: () => ({ motivo: 'a URL respondeu, mas não trouxe nenhuma conta.', fazer: 'Confira a conexão no mcp.ai e converta de novo.' }),
}

const erro = (frase: string, itens: string[] = []): FraseDoResultado => ({ tipo: 'erro', frase, itens })

const FRASE_JA_CONVERTIDO = `Este grupo já foi convertido. ${NADA_MUDOU}`
const FRASE_DESCARTADA = `A lista mudou durante a conversão. ${NADA_MUDOU} Converta de novo.`
const FRASE_DESLIGADA = `A liberação deste grupo foi desligada durante a conversão. ${NADA_MUDOU} Atualize a página.`

/** O que a tela escreve para o que a rota devolveu. A falha traz a frase do servidor (`FRASE_CONVERSAO_FALHOU`), que a tela só repassa. */
export function fraseDoResultado(r: ResultadoDaConversaoNoGrupo): FraseDoResultado {
  switch (r.situacao) {
    case 'convertido':
      return { tipo: 'sucesso', frase: `Convertido: ${plural(r.contagens.pix, 'conta no PIX', 'contas no PIX')} e ${r.contagens.despesa} em Despesas. Agora dá para responder cada conta.` }
    case 'descartada':
      return erro(FRASE_DESCARTADA)
    case 'desligada':
      return erro(FRASE_DESLIGADA)
    case 'falhou':
      return erro(r.erro)
    case 'recusada': {
      if (r.motivos.length === 1 && r.motivos[0] === 'ja_convertido') return erro(FRASE_JA_CONVERTIDO)
      const partes = r.motivos.flatMap(m => (m === 'ja_convertido' ? [] : [MOTIVOS[m](r.contagens ?? SEM_CONTAGEM)]))
      if (partes.length === 1) return erro(`Não convertido: ${partes[0].motivo} ${partes[0].fazer} ${NADA_MUDOU}`)
      return erro(`Não convertido, por ${partes.length} motivos. ${NADA_MUDOU}`, partes.map(p => `${comMaiuscula(p.motivo)} ${p.fazer}`))
    }
  }
}

/**
 * A recusa da rota (sessão, papel, Liberação), que vem só com `error`. A Liberação desligada tem frase própria: a rota a devolve igual
 * antes e durante a leitura (nunca como `desligada`), então é a mensagem dela que a identifica.
 */
export function fraseDaRecusaDaRota(mensagem: string): FraseDoResultado {
  return mensagem === MENSAGEM_LIBERACAO_DESLIGADA ? erro(FRASE_DESLIGADA) : erro(mensagem)
}
