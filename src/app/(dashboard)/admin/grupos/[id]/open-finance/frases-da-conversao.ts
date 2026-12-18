// Frases do resultado da conversão (#634, PR4c): a rota devolve só códigos e contagens (nunca nome, id ou final de conta), e o texto de cada
// motivo mora aqui, numa tabela só. Cada recusa diz o motivo, o que fazer e que nada mudou; com 2 motivos ou mais, uma chamada e um item por motivo.
import { FALHA_AO_FALAR_COM_O_SERVIDOR } from '@/hooks/use-acao-demorada'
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
// `conta`: a frase do motivo lê as contagens. Sem elas (`null` ou ausentes) sairia com zeros, dizendo o que não é verdade; os que não contam
// (o grupo não converte, a URL não serve, já convertido) não leem nada e valem sem elas. Uma fonte só: a conferência de `fraseDoResultado` lê daqui.
type DoMotivo = { conta: boolean; frase: (c: Contagens) => Motivo }

const NADA_MUDOU = 'Nada mudou.'
const SEM_CONTAGEM: Contagens = { contas: 0, pix: 0, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }

const sobra = ({ sobrasPix, sobrasDespesa }: Contagens) => emLista([
  ...(sobrasPix > 0 ? [plural(sobrasPix, 'ID do Editar grupo', 'IDs do Editar grupo')] : []),
  ...(sobrasDespesa > 0 ? [plural(sobrasDespesa, 'linha de Despesas', 'linhas de Despesas')] : []),
])

const MOTIVOS: Record<MotivoDaRecusa, DoMotivo> = {
  sobra: {
    conta: true,
    frase: c => ({
      motivo: `${sobra(c)} ${c.sobrasPix + c.sobrasDespesa === 1 ? 'não acha conta' : 'não acham conta'} na URL.`,
      fazer: 'Corrija ou tire em Editar grupo e converta de novo.',
    }),
  },
  titular_de_outra_rede: {
    conta: true,
    frase: c => ({
      motivo: `${plural(c.outraRede, 'conta liberada hoje é de titular de outra Rede', 'contas liberadas hoje são de titular de outra Rede')}.`,
      fazer: 'Tire a liberação em Editar grupo (ID do PIX ou linha de Despesas) e converta de novo.',
    }),
  },
  // O outro grupo pode ser da MESMA Rede: a frase nunca diz "outra Rede".
  sim_em_outro_grupo: {
    conta: true,
    frase: c => ({
      motivo: `${plural(c.simEmOutroGrupo, 'conta já responde', 'contas já respondem')} "Sim" em outro grupo.`,
      fazer: 'A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo.',
    }),
  },
  // Defeito do MOVA, não do grupo: o admin não tem o que corrigir.
  diverge: {
    conta: true,
    frase: c => ({
      motivo: `${plural(c.divergentes, 'conta ficaria diferente', 'contas ficariam diferentes')} do PIX e das Despesas de hoje.`,
      fazer: 'É defeito do MOVA, não do grupo: avise o desenvolvimento.',
    }),
  },
  grupo_inativo: { conta: false, frase: () => ({ motivo: 'o grupo está inativo.', fazer: 'Ative o grupo em Editar grupo e converta de novo.' }) },
  sem_url_propria: { conta: false, frase: () => ({ motivo: 'o grupo não tem URL própria.', fazer: 'Cole a URL do grupo acima e converta de novo.' }) },
  custo_acima_do_teto: {
    conta: false,
    frase: () => ({
      motivo: `o custo do PIX do grupo passa de ${Math.round(TETO_CUSTO_DA_CONTA * 100)}%.`,
      fazer: 'Corrija o custo do PIX na Precificação (aba PIX) e converta de novo.',
    }),
  },
  leitura_invalida: {
    conta: false,
    frase: () => ({ motivo: 'a URL trouxe uma conta com identificação inválida.', fazer: 'Leia de novo; se repetir, confira a conexão no mcp.ai.' }),
  },
  sem_contas: { conta: false, frase: () => ({ motivo: 'a URL respondeu, mas não trouxe nenhuma conta.', fazer: 'Confira a conexão no mcp.ai e converta de novo.' }) },
}

const erro = (frase: string, itens: string[] = []): FraseDoResultado => ({ tipo: 'erro', frase, itens })

const FRASE_JA_CONVERTIDO = `Este grupo já foi convertido. ${NADA_MUDOU}`
const FRASE_DESCARTADA = `A lista mudou durante a conversão. ${NADA_MUDOU} Converta de novo.`
// A rota devolve o mesmo 403 com a Liberação já desligada antes do clique e desligada durante a leitura: a frase vale para os dois.
const FRASE_DESLIGADA = `A liberação deste grupo está desligada. ${NADA_MUDOU} Atualize a página.`
// Resposta que a rota não manda (corpo vazio, HTML, situação nova, rede caída): o pedido pode ter gravado, então não diz "Nada mudou.".
const FRASE_SEM_RESULTADO = 'Não deu para saber o resultado. Atualize a página para ver se o grupo foi convertido.'

const motivoConhecido = (m: unknown) => m === 'ja_convertido' || (typeof m === 'string' && Object.hasOwn(MOTIVOS, m))

// As contagens valem só inteiras, com todos os campos do tipo: com um faltando, a frase sairia com "undefined" ou nem sairia (TypeError).
const contagensValidas = (c: unknown): c is Contagens => {
  if (typeof c !== 'object' || c === null) return false
  const campos = c as Record<string, unknown>
  return Object.keys(SEM_CONTAGEM).every(campo => Number.isInteger(campos[campo]) && (campos[campo] as number) >= 0)
}
const fraseDoServidorValida = (e: unknown): e is string => typeof e === 'string' && e.trim() !== ''

/**
 * O que a tela escreve para o que a rota devolveu. A falha traz a frase do servidor (`FRASE_CONVERSAO_FALHOU`), que a tela só repassa.
 * O corpo vem da rede, e só o tipo diz que segue o contrato: situação ou motivo que a tela não conhece (um deploy do servidor na frente do navegador,
 * por exemplo), ou campo que a situação lê e não veio (contagens, erro), cai em `FRASE_SEM_RESULTADO`, nunca quebra a tela.
 */
export function fraseDoResultado(r: ResultadoDaConversaoNoGrupo | null): FraseDoResultado {
  switch (r?.situacao) {
    case 'convertido':
      if (!contagensValidas(r.contagens)) return erro(FRASE_SEM_RESULTADO)
      return { tipo: 'sucesso', frase: `Convertido: ${plural(r.contagens.pix, 'conta no PIX', 'contas no PIX')} e ${r.contagens.despesa} em Despesas. Agora dá para responder cada conta.` }
    case 'descartada':
      return erro(FRASE_DESCARTADA)
    case 'desligada':
      return erro(FRASE_DESLIGADA)
    case 'falhou':
      return fraseDoServidorValida(r.erro) ? erro(r.erro) : erro(FRASE_SEM_RESULTADO)
    case 'recusada': {
      if (!Array.isArray(r.motivos) || r.motivos.length === 0 || !r.motivos.every(motivoConhecido)) return erro(FRASE_SEM_RESULTADO)
      // Motivo que conta exige contagens inteiras; sem elas (`null` ou ausentes) a frase sairia com zeros. Os que não contam valem sem elas,
      // mas contagens que vieram têm de estar inteiras do mesmo jeito.
      const algumConta = r.motivos.some(m => m !== 'ja_convertido' && MOTIVOS[m].conta)
      if ((algumConta || r.contagens != null) && !contagensValidas(r.contagens)) return erro(FRASE_SEM_RESULTADO)
      if (r.motivos.length === 1 && r.motivos[0] === 'ja_convertido') return erro(FRASE_JA_CONVERTIDO)
      const partes = r.motivos.flatMap(m => (m === 'ja_convertido' ? [] : [MOTIVOS[m].frase(r.contagens ?? SEM_CONTAGEM)]))
      if (partes.length === 1) return erro(`Não convertido: ${partes[0].motivo} ${partes[0].fazer} ${NADA_MUDOU}`)
      return erro(`Não convertido, por ${partes.length} motivos. ${NADA_MUDOU}`, partes.map(p => `${comMaiuscula(p.motivo)} ${p.fazer}`))
    }
    default:
      return erro(FRASE_SEM_RESULTADO)
  }
}

/**
 * A recusa da rota (sessão, papel, Liberação), que vem só com `error`, e a falha do hook (a rota não respondeu). A Liberação desligada tem frase
 * própria: a rota a devolve igual antes e durante a leitura (nunca como `desligada`), então é a mensagem dela que a identifica.
 */
export function fraseDaRecusaDaRota(mensagem: string): FraseDoResultado {
  if (mensagem === MENSAGEM_LIBERACAO_DESLIGADA) return erro(FRASE_DESLIGADA)
  return erro(mensagem === FALHA_AO_FALAR_COM_O_SERVIDOR ? FRASE_SEM_RESULTADO : mensagem)
}
