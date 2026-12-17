import { db } from '@/lib/db'
import { cnpjDoGrupoEscolhido } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ForaDaProducao, mensagemDeErroDaNg } from './ambiente'
import { configNotaGatewayDoCnpj, gravarNumeracaoNaNg, type AntesDeEnviar, type ConfigNotaGateway } from './client'
import { FRASE_SO_ADMIN_GERAL, podeGravarCredencialNg } from './credencial'
import { grupoQueOUsuarioVe } from './grupo-visivel'
import { ERRO_SEM_CONFIGURACAO } from './inutilizacao'
import {
  conferirNumeracaoDeProducao, confirmouTudo, FRASE_NAO_CONFIRMOU, FRASE_NG_NAO_ACEITOU, FRASE_NOTA_EM_ENVIO, FRASE_NUMERACAO_MUDOU, validarNumeracaoPedida,
  type Numeracao, type Pulo,
} from './numeracao'
import { temNotaEmEnvio, ultimaDoMova } from './numeracao-banco'

/**
 * Gravação da numeração da NF-e (série e próximo número) de UM ambiente do CNPJ na Nota Gateway (#628, PR11b), só pelo admin_geral. O
 * servidor refaz tudo o que a tela mostrou: papel, grupo, CNPJ, limites, o que o MOVA já usou na série e as frases que pedem confirmação.
 * O que fala com a NG, e a trava de ambiente, está em `gravarNumeracaoNaNg` (client.ts). O executor não tem `transaction`: nenhuma
 * transação do banco fica aberta durante a chamada à NG.
 */

type Executor = Pick<typeof db, 'select' | 'insert' | 'delete'>

export type PedidoDeGravacao = {
  grupoId: string
  /** Obrigatório: o CNPJ único do grupo não é adivinhado numa gravação que muda o contador de uma empresa. */
  cnpjGrupoId: string
  ambiente: ConfigNotaGateway['ambiente']
  serie: string
  proximoNumero: number
  /** O que a tela mostrou para este ambiente; null = "não configurada". */
  esperado: Numeracao | null
  /** As frases que a tela mostrou e o usuário confirmou, tal como o servidor as mandou. */
  confirmado?: string[]
}

export type ResultadoNumeracao =
  | { ok: true; numeracao: Numeracao }
  | { ok: false; confirmar: string[] }
  | { ok: false; erro: string; atual?: Numeracao | null }

const erro = (frase: string): ResultadoNumeracao => ({ ok: false, erro: frase })

export async function gravarNumeracao(
  usuario: Parameters<typeof grupoQueOUsuarioVe>[0] & { id: string },
  p: PedidoDeGravacao,
  exec: Executor = db,
): Promise<ResultadoNumeracao> {
  if (!podeGravarCredencialNg(usuario.papel)) return erro(FRASE_SO_ADMIN_GERAL)
  const pedida = validarNumeracaoPedida(p.serie, p.proximoNumero)
  if (!pedida.ok) return erro(pedida.erro)
  // O pedido vem do navegador: ambiente fora da lista é tela velha ou forjada, e nenhuma das duas grava.
  if (p.ambiente !== 'Producao' && p.ambiente !== 'Homologacao') return erro(FRASE_NUMERACAO_MUDOU)
  const g = await grupoQueOUsuarioVe(usuario, p.grupoId, exec)
  if (!g) return erro('Grupo não encontrado')
  // Sem o cnpjGrupoId o helper cairia no CNPJ único do grupo; aqui a escolha é sempre explícita. Outra Conta ou outro grupo: a mesma frase do inexistente.
  const alvo = typeof p.cnpjGrupoId === 'string' ? await cnpjDoGrupoEscolhido(g.contaId, g.id, p.cnpjGrupoId, exec) : null
  if (!alvo?.ok) return erro(FRASE_CNPJ_NAO_ENCONTRADO)

  let cfg: ConfigNotaGateway | null
  try {
    cfg = await configNotaGatewayDoCnpj(alvo.cnpj.id, exec)
  } catch (e) {
    // Sem a variável do token a frase é a do servidor; outro erro (banco) não é frase de ninguém.
    if (e instanceof RecusaUsuario) return erro(e.message)
    throw e
  }
  if (!cfg) return erro(ERRO_SEM_CONFIGURACAO)

  const { ambiente } = p
  const nova = pedida.numeracao
  let pulo: Pulo | null = null
  // O que a NG tinha quando foi lida: é o `de` do log. O `esperado` vem do navegador e só se compara com ele em série e número.
  let tinhaNaNg: Numeracao | null = null
  // A nota em envio é conferida antes do GET e de novo antes do POST. A de depois não vê a nota que estava em envio e terminou enquanto a NG
  // respondia ao GET (o contador que ele trouxe já está velho, e o POST o devolveria); a de antes não vê a que começa depois do GET. A que começa
  // e termina dentro do GET escapa das duas (docs/fiscal/ng-incluir-alterar-empresa.md, "O que sobra da corrida"). Erro do banco lança, sem chamar a NG.
  if (await temNotaEmEnvio(exec, alvo.cnpj.id)) return erro(FRASE_NOTA_EM_ENVIO)
  // Roda depois do GET e antes do POST, o mais perto dele possível. Erro do banco aqui lança: sem POST, e nunca lido como "nenhuma nota".
  const antesDeEnviar: AntesDeEnviar = async ({ atual, uf }) => {
    tinhaNaNg = atual
    if (await temNotaEmEnvio(exec, alvo.cnpj.id)) return { erro: FRASE_NOTA_EM_ENVIO }
    // A trava do maior número usado só vale em produção: na homologação o teste volta quantas vezes precisar (N04).
    if (ambiente !== 'Producao') return null
    const regra = conferirNumeracaoDeProducao({ numero: nova.proximoNumero, serie: nova.serie, maior: await ultimaDoMova(exec, alvo.cnpj.id, ambiente, nova.serie), atual, uf })
    if ('erro' in regra) return regra
    pulo = regra.pulo
    return confirmouTudo(p.confirmado, regra.confirmar) ? null : { confirmar: regra.confirmar }
  }

  let r: Awaited<ReturnType<typeof gravarNumeracaoNaNg>>
  try {
    r = await gravarNumeracaoNaNg(cfg, { cnpj: alvo.cnpj.cnpj, ambiente, ...nova, esperado: p.esperado }, antesDeEnviar)
  } catch (e) {
    if (e instanceof ForaDaProducao) return erro(mensagemDeErroDaNg(e, true))
    throw e
  }

  // Só o que chegou ao POST vai ao log, depois da NG; o que a NG respondeu (token, empresaId, texto) nunca entra.
  const registrar = (resultado: 'gravada' | 'sem_resposta' | 'recusada') => registrarAcaoSensivelSemFalhar({
    tipo: 'opcao_grupo_alterada', usuarioId: usuario.id, grupoId: g.id,
    detalhe: { opcao: 'numeracao_nfe', cnpjGrupoId: alvo.cnpj.id, cnpj: alvo.cnpj.cnpj, ambiente, de: tinhaNaNg, para: nova, ...(pulo ? { pulo } : {}), resultado },
  }, exec)
  switch (r.tipo) {
    case 'barrada': return { ok: false, ...r.barreira }
    case 'igual': return { ok: true, numeracao: r.numeracao }
    case 'gravada': await registrar('gravada'); return { ok: true, numeracao: r.numeracao }
    case 'recusada_pela_ng': await registrar('recusada'); return erro(FRASE_NG_NAO_ACEITOU)
    case 'sem_resposta': await registrar('sem_resposta'); return erro(FRASE_NAO_CONFIRMOU)
  }
}
