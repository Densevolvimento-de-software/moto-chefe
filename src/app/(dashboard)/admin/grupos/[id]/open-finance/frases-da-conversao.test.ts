// Frases do resultado da conversão (#634, PR4c): a rota devolve códigos e contagens, e o texto de cada motivo vem daqui. Os textos esperados são
// os do protótipo aprovado (esteira/prototipos/open-finance-634-pr4c), escritos por extenso: o teste compara com o que o Luis aprovou, não com a tabela.
import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import type { Contagens, MotivoDaRecusa } from '@/lib/open-finance-conversao'
import type { ResultadoDaConversaoNoGrupo } from '@/lib/open-finance-conversao-gravacao'
import { FALHA_AO_FALAR_COM_O_SERVIDOR } from '@/hooks/use-acao-demorada'
import { fraseDaRecusaDaRota, fraseDoResultado } from './frases-da-conversao'

const ZERO: Contagens = { contas: 6, pix: 0, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }
const recusada = (motivos: (MotivoDaRecusa | 'ja_convertido')[], contagens: Partial<Contagens> | null = {}): ResultadoDaConversaoNoGrupo =>
  ({ ok: false, situacao: 'recusada', motivos, contagens: contagens && { ...ZERO, ...contagens } })
const convertido = (pix: number, despesa: number): ResultadoDaConversaoNoGrupo => ({ ok: true, situacao: 'convertido', contagens: { ...ZERO, pix, despesa } })

test('convertido: contagens no singular e no plural', () => {
  assert.deepEqual(fraseDoResultado(convertido(2, 2)), { tipo: 'sucesso', frase: 'Convertido: 2 contas no PIX e 2 em Despesas. Agora dá para responder cada conta.' })
  assert.deepEqual(fraseDoResultado(convertido(1, 1)), { tipo: 'sucesso', frase: 'Convertido: 1 conta no PIX e 1 em Despesas. Agora dá para responder cada conta.' })
  assert.deepEqual(fraseDoResultado(convertido(0, 0)), { tipo: 'sucesso', frase: 'Convertido: 0 contas no PIX e 0 em Despesas. Agora dá para responder cada conta.' })
})

const FRASES_DE_UM_MOTIVO: [string, MotivoDaRecusa | 'ja_convertido', Partial<Contagens> | null, string][] = [
  ['sobra de PIX e de Despesas', 'sobra', { sobrasPix: 2, sobrasDespesa: 1 },
    'Não convertido: 2 IDs do Editar grupo e 1 linha de Despesas não acham conta na URL. Corrija ou tire em Editar grupo e converta de novo. Nada mudou.'],
  ['uma sobra só, no singular', 'sobra', { sobrasPix: 1 }, 'Não convertido: 1 ID do Editar grupo não acha conta na URL. Corrija ou tire em Editar grupo e converta de novo. Nada mudou.'],
  ['sobra só de Despesas', 'sobra', { sobrasDespesa: 3 }, 'Não convertido: 3 linhas de Despesas não acham conta na URL. Corrija ou tire em Editar grupo e converta de novo. Nada mudou.'],
  ['titular de outra Rede', 'titular_de_outra_rede', { outraRede: 1 },
    'Não convertido: 1 conta liberada hoje é de titular de outra Rede. Tire a liberação em Editar grupo (ID do PIX ou linha de Despesas) e converta de novo. Nada mudou.'],
  ['titulares de outra Rede, plural', 'titular_de_outra_rede', { outraRede: 2 },
    'Não convertido: 2 contas liberadas hoje são de titular de outra Rede. Tire a liberação em Editar grupo (ID do PIX ou linha de Despesas) e converta de novo. Nada mudou.'],
  ['Sim em outro grupo', 'sim_em_outro_grupo', { simEmOutroGrupo: 1 },
    'Não convertido: 1 conta já responde "Sim" em outro grupo. A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo. Nada mudou.'],
  ['Sim em outro grupo, plural', 'sim_em_outro_grupo', { simEmOutroGrupo: 2 },
    'Não convertido: 2 contas já respondem "Sim" em outro grupo. A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo. Nada mudou.'],
  ['diverge, é defeito do MOVA', 'diverge', { divergentes: 3 },
    'Não convertido: 3 contas ficariam diferentes do PIX e das Despesas de hoje. É defeito do MOVA, não do grupo: avise o desenvolvimento. Nada mudou.'],
  ['diverge, singular', 'diverge', { divergentes: 1 },
    'Não convertido: 1 conta ficaria diferente do PIX e das Despesas de hoje. É defeito do MOVA, não do grupo: avise o desenvolvimento. Nada mudou.'],
  ['grupo inativo', 'grupo_inativo', null, 'Não convertido: o grupo está inativo. Ative o grupo em Editar grupo e converta de novo. Nada mudou.'],
  ['sem URL própria', 'sem_url_propria', null, 'Não convertido: o grupo não tem URL própria. Cole a URL do grupo acima e converta de novo. Nada mudou.'],
  ['custo do PIX acima do teto', 'custo_acima_do_teto', null,
    'Não convertido: o custo do PIX do grupo passa de 10%. Corrija o custo do PIX na Precificação (aba PIX) e converta de novo. Nada mudou.'],
  ['leitura inválida', 'leitura_invalida', {}, 'Não convertido: a URL trouxe uma conta com identificação inválida. Leia de novo; se repetir, confira a conexão no mcp.ai. Nada mudou.'],
  ['sem contas', 'sem_contas', {}, 'Não convertido: a URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai e converta de novo. Nada mudou.'],
  ['já convertido', 'ja_convertido', null, 'Este grupo já foi convertido. Nada mudou.'],
]

for (const [nome, motivo, contagens, esperada] of FRASES_DE_UM_MOTIVO) {
  test(`recusa por um motivo: ${nome}`, () => {
    assert.deepEqual(fraseDoResultado(recusada([motivo], contagens)), { tipo: 'erro', frase: esperada, itens: [] })
  })
}

test('"Sim" em outro grupo nunca diz "outra Rede": o outro grupo pode ser da mesma Rede', () => {
  const { frase } = fraseDoResultado(recusada(['sim_em_outro_grupo'], { simEmOutroGrupo: 1 }))
  assert.doesNotMatch(frase, /Rede/)
})

test('o custo acima do teto manda corrigir na Precificação, aba PIX', () => {
  const { frase } = fraseDoResultado(recusada(['custo_acima_do_teto'], null))
  assert.match(frase, /Precificação \(aba PIX\)/)
})

test('mais de um motivo: uma chamada com "Nada mudou." uma vez e um item por motivo, sem repetir "Nada mudou."', () => {
  const r = fraseDoResultado(recusada(['sobra', 'sim_em_outro_grupo'], { sobrasPix: 1, simEmOutroGrupo: 2 }))
  assert.deepEqual(r, {
    tipo: 'erro',
    frase: 'Não convertido, por 2 motivos. Nada mudou.',
    itens: [
      '1 ID do Editar grupo não acha conta na URL. Corrija ou tire em Editar grupo e converta de novo.',
      '2 contas já respondem "Sim" em outro grupo. A lista abaixo mostra qual grupo. Tire a conta daqui em Editar grupo, ou responda "Não" lá, e converta de novo.',
    ],
  })
  const tres = fraseDoResultado(recusada(['grupo_inativo', 'sem_url_propria', 'diverge'], { divergentes: 1 }))
  assert.equal(tres.tipo === 'erro' && tres.frase, 'Não convertido, por 3 motivos. Nada mudou.')
  assert.equal(tres.tipo === 'erro' && tres.itens.length, 3)
  assert.equal(tres.tipo === 'erro' && tres.itens[0], 'O grupo está inativo. Ative o grupo em Editar grupo e converta de novo.')
})

// Motivo que conta (sobra, titular de outra Rede, "Sim" em outro grupo, diverge) escreve a frase com as contagens: sem elas a frase sairia com zeros
// ("0 contas já respondem...") dizendo o que não é verdade. `null` ou chave ausente só vale para o motivo que não conta nada.
const MOTIVOS_QUE_CONTAM: MotivoDaRecusa[] = ['sobra', 'titular_de_outra_rede', 'sim_em_outro_grupo', 'diverge']
const MOTIVOS_QUE_NAO_CONTAM: (MotivoDaRecusa | 'ja_convertido')[] = ['grupo_inativo', 'sem_url_propria', 'custo_acima_do_teto', 'leitura_invalida', 'sem_contas', 'ja_convertido']
const SEM_RESULTADO = { tipo: 'erro', frase: 'Não deu para saber o resultado. Atualize a página para ver se o grupo foi convertido.', itens: [] }

for (const motivo of MOTIVOS_QUE_CONTAM) {
  test(`recusa por ${motivo} sem contagens (nula ou ausente): frase genérica, não a frase com zeros`, () => {
    const fora = (r: unknown) => fraseDoResultado(r as ResultadoDaConversaoNoGrupo)
    assert.deepEqual(fraseDoResultado(recusada([motivo], null)), SEM_RESULTADO, 'contagens nulas')
    assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: [motivo] }), SEM_RESULTADO, 'contagens ausentes')
    assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: ['grupo_inativo', motivo], contagens: null }), SEM_RESULTADO, 'junto de um motivo que não conta')
  })
}

for (const motivo of MOTIVOS_QUE_NAO_CONTAM) {
  test(`recusa por ${motivo} sem contagens (nula ou ausente): a frase do próprio motivo`, () => {
    const fora = (r: unknown) => fraseDoResultado(r as ResultadoDaConversaoNoGrupo)
    const esperada = { tipo: 'erro', frase: FRASES_DE_UM_MOTIVO.find(([, m]) => m === motivo)?.[3], itens: [] }
    assert.deepEqual(fraseDoResultado(recusada([motivo], null)), esperada, 'contagens nulas')
    assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: [motivo] }), esperada, 'contagens ausentes')
  })
}

const FRASE_SEM_RESULTADO = 'Não deu para saber o resultado. Atualize a página para ver se o grupo foi convertido.'
const FRASE_DESLIGADA = 'A liberação deste grupo está desligada. Nada mudou. Atualize a página.'

test('lista descartada, liberação desligada e falha: "Nada mudou." e o que fazer', () => {
  assert.deepEqual(fraseDoResultado({ ok: false, situacao: 'descartada' }), { tipo: 'erro', frase: 'A lista mudou durante a conversão. Nada mudou. Converta de novo.', itens: [] })
  assert.deepEqual(fraseDoResultado({ ok: false, situacao: 'desligada' }), {
    tipo: 'erro', frase: FRASE_DESLIGADA, itens: [],
  })
  // A frase da falha é a do servidor (`FRASE_CONVERSAO_FALHOU`), que já diz "Nada mudou.": a tela só a repassa.
  assert.deepEqual(fraseDoResultado({ ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. Nada mudou. Tente de novo.' }), {
    tipo: 'erro', frase: 'Não deu para ler agora. Nada mudou. Tente de novo.', itens: [],
  })
})

test('recusa da rota: a Liberação desligada vira a frase neutra (vale antes e durante a conversão); sessão e papel ficam com a frase da rota', () => {
  assert.deepEqual(fraseDaRecusaDaRota(MENSAGEM_LIBERACAO_DESLIGADA), { tipo: 'erro', frase: FRASE_DESLIGADA, itens: [] })
  assert.deepEqual(fraseDaRecusaDaRota('Acesso restrito ao Admin Geral'), { tipo: 'erro', frase: 'Acesso restrito ao Admin Geral', itens: [] })
})

// Rede caída, HTML e corpo vazio chegam pelo hook como a falha dele; a resposta que a rota não manda (null, {}, situação nova) chega como "ok".
test('resposta fora do contrato: uma frase só, que não afirma "Nada mudou." (o pedido pode ter gravado) e nunca quebra', () => {
  const fora = (r: unknown) => fraseDoResultado(r as ResultadoDaConversaoNoGrupo)
  const esperada = { tipo: 'erro', frase: FRASE_SEM_RESULTADO, itens: [] }
  assert.deepEqual(fraseDoResultado(null), esperada)
  assert.deepEqual(fora({}), esperada)
  assert.deepEqual(fora({ ok: true, situacao: 'situacao_nova' }), esperada)
  assert.deepEqual(fora({ ok: false, situacao: 'recusada' }), esperada, 'recusa sem a lista de motivos')
  assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: [] }), esperada, 'recusa com a lista vazia')
  assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: ['motivo_novo'], contagens: null }), esperada, 'recusa com um motivo que a tela não conhece')
  // Situação conhecida com o corpo incompleto: cada ramo precisa do que lê (contagens, erro), senão lançaria TypeError ou mostraria um alerta vazio.
  assert.deepEqual(fora({ ok: true, situacao: 'convertido' }), esperada, 'convertido sem contagens')
  assert.deepEqual(fora({ ok: true, situacao: 'convertido', contagens: null }), esperada, 'convertido com contagens nulas')
  assert.deepEqual(fora({ ok: true, situacao: 'convertido', contagens: { pix: 2, despesa: 2 } }), esperada, 'convertido com contagens incompletas')
  assert.deepEqual(fora({ ok: true, situacao: 'convertido', contagens: { ...ZERO, pix: '2' } }), esperada, 'convertido com contagem que não é número')
  assert.deepEqual(fora({ ok: false, situacao: 'falhou' }), esperada, 'falha sem a frase do servidor')
  assert.deepEqual(fora({ ok: false, situacao: 'falhou', erro: '' }), esperada, 'falha com a frase vazia')
  assert.deepEqual(fora({ ok: false, situacao: 'falhou', erro: 42 }), esperada, 'falha com a frase que não é texto')
  assert.deepEqual(fora({ ok: false, situacao: 'recusada', motivos: ['sobra'], contagens: { sobrasPix: 1 } }), esperada, 'recusa com contagens incompletas')
  assert.deepEqual(fraseDaRecusaDaRota(FALHA_AO_FALAR_COM_O_SERVIDOR), esperada, 'rede caída, HTML ou corpo vazio')
})
