// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): rótulo, titular, conta sumida no dia de Brasília e hora da
// última leitura. Sem banco: a casca entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import { fraseDaTrava, respostaDoPedido, type TravasDaConta } from '@/lib/open-finance-por-conta'
import { marcaDaConversao, resumoDaLista } from './linhas-da-lista'

const CNPJ_DA_REDE = '11222333000181'
const CNPJ_DE_FORA = '45997418000153'
const CPF = '52998224725'
const VISTA = new Date('2026-12-16T20:19:00Z')

// Sem resposta gravada: o que a leitura cria (as colunas de resposta nascem em "Não", sem `respondido_em`).
const conta = (o: Partial<ContaGuardada> = {}): ContaGuardada =>
  ({ id: 'a', banco: 'Banco Ficticio', tipo: 'corrente', final: '2468', titularDocumento: null, vistaEm: VISTA, ausenteDesde: null,
    pix: false, despesa: false, despesaDesde: null, pixCustoTaxa: '0.000000', respondidoEm: null, ...o })
const respondida = (o: Partial<ContaGuardada> = {}) => conta({ respondidoEm: VISTA, ...o })
const conhecidos = (...pares: [string, TitularConhecido][]) => new Map(pares)
const NINGUEM: TravasDaConta = { pix: null, despesa: null }
const SUL = { grupo: 'Grupo Sul', rede: 'Exemplo' }
const NORTE = { grupo: 'Grupo Norte', rede: 'Outra' }
// As travas de uma linha só: a página as traz por id de linha.
const travas = (c: ContaGuardada, t: TravasDaConta) => new Map([[c.id, t]])
const primeira = (c: ContaGuardada, c2: ReadonlyMap<string, TitularConhecido> = conhecidos(), t: TravasDaConta = NINGUEM) => resumoDaLista([c], c2, travas(c, t)).linhas[0]

test('o rótulo traz banco, tipo e final; sem final, nada de "final"', () => {
  assert.equal(primeira(conta()).rotulo, 'Banco Ficticio · Corrente · final 2468')
  assert.equal(primeira(conta({ tipo: 'poupanca', final: '7744' })).rotulo, 'Banco Ficticio · Poupança · final 7744')
  assert.equal(primeira(conta({ tipo: 'cartao', final: '9911' })).rotulo, 'Banco Ficticio · Cartão de crédito · final 9911')
  assert.equal(primeira(conta({ final: null })).rotulo, 'Banco Ficticio · Corrente')
})

test('titular da própria Rede: razão social e o CNPJ com máscara; sem razão social, só o CNPJ', () => {
  const c = conta({ titularDocumento: CNPJ_DA_REDE })
  const l = primeira(c, conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: 'Exemplo Motos Ltda' }]))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Exemplo Motos Ltda', '11.222.333/0001-81'])
  const semRazao = primeira(c, conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: null }]))
  assert.deepEqual([semRazao.titular, semRazao.titularDetalhe], ['11.222.333/0001-81', null])
})

test('titular de outra Rede: o nome da Rede e "titular de outra Rede", sem o CNPJ', () => {
  const l = primeira(conta({ titularDocumento: CNPJ_DE_FORA }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Rede Outra', 'titular de outra Rede'])
})

test('titular fora do MOVA: só o CNPJ ou o CPF com máscara, sem rótulo nem nome', () => {
  const cnpj = primeira(conta({ titularDocumento: CNPJ_DE_FORA }))
  const cpf = primeira(conta({ titularDocumento: CPF }))
  assert.deepEqual([cnpj.titular, cnpj.titularDetalhe], ['45.997.418/0001-53', null])
  assert.deepEqual([cpf.titular, cpf.titularDetalhe], ['529.982.247-25', null])
})

test('titular que o banco não informou: "Não informado"', () => {
  const l = primeira(conta({ titularDocumento: null }))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Não informado', null])
})

test('conta sumida às 23h30 de Brasília traz o dia de Brasília, e não o do UTC', () => {
  const ausenteDesde = new Date('2026-12-17T02:30:00Z')
  assert.equal(primeira(conta({ ausenteDesde })).sumiuEm, '16/12/2026')
  assert.equal(primeira(conta()).sumiuEm, null)
})

test('as contas sumidas ficam na lista e não entram na contagem de presentes', () => {
  const r = resumoDaLista([conta({ id: 'a' }), conta({ id: 'b', ausenteDesde: VISTA }), conta({ id: 'c' })], conhecidos(), new Map())
  assert.deepEqual(r.linhas.map(l => l.id), ['a', 'b', 'c'])
  assert.equal(r.presentes, 2)
})

test('a última leitura é a mais nova entre as horas vistas e as de ausência, em Brasília, com "h" entre hora e minuto', () => {
  const r = resumoDaLista([
    conta({ id: 'a', vistaEm: new Date('2026-12-16T20:19:00Z') }),
    conta({ id: 'b', vistaEm: new Date('2026-12-15T10:00:00Z'), ausenteDesde: new Date('2026-12-17T02:30:00Z') }),
  ], conhecidos(), new Map())
  assert.equal(r.ultimaLeitura, '16/12/2026 às 23h30')
  assert.equal(resumoDaLista([], conhecidos(), new Map()).ultimaLeitura, null)
})

// Cenário 24 (puro): o que a tela escreve no lugar das perguntas, e o que ela começa respondido.
test('conta corrente nova: com perguntas, sem nada escolhido e com o estado "nova, sem resposta"', () => {
  const l = primeira(conta())
  assert.equal(l.estado, 'nova_sem_resposta')
  assert.equal(l.semPerguntas, null)
  assert.equal(l.guardadas, null)
  assert.deepEqual(l.travadas, { despesa: null, pix: null })
  assert.deepEqual(l.resposta, { despesa: null, desde: null, pix: null, custo: '0,00' })
})

test('conta corrente respondida: a tela começa com o que está gravado, a data em AAAA-MM-DD e o custo em % com vírgula', () => {
  const l = primeira(respondida({ despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.008000' }))
  assert.equal(l.estado, 'respondida')
  assert.equal(l.guardadas, null)
  assert.deepEqual(l.resposta, { despesa: true, desde: '2026-01-01', pix: true, custo: '0,80' })
  assert.deepEqual(primeira(respondida()).resposta, { despesa: false, desde: null, pix: false, custo: '0,00' })
})

test('poupança e cartão: uma frase no lugar das perguntas, mesmo respondidos, e sem Sim/Não', () => {
  for (const [tipo, frase] of [['poupanca', 'poupança fica fora'], ['cartao', 'aparece em Cartões']] as const) {
    const l = primeira(respondida({ tipo }))
    assert.equal(l.estado, 'sem_perguntas')
    assert.equal(l.semPerguntas, frase)
    assert.equal(l.guardadas, null)
  }
})

// L2 (6b): a conta que não veio e ainda tem "Sim" guardado só aceita "Não": a linha ganha Sim/Não (com "Sim" desabilitado) na pergunta que está em "Sim", e a frase do porquê.
const SO_NAO = 'Esta conta não veio na última leitura. Por enquanto, só dá para responder Não.'

test('conta sumida com "Sim" guardado: perguntas só para responder "Não", a nota do que está guardado em cada "Sim" e a frase do porquê', () => {
  const sumida = { ausenteDesde: VISTA }
  const completa = primeira(respondida({ ...sumida, despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.008000' }))
  assert.equal(completa.estado, 'sumiu')
  assert.equal(completa.semPerguntas, null)
  assert.equal(completa.guardadas, null, 'a linha recebe resposta (só "Não")')
  assert.deepEqual(completa.soNao, { frase: SO_NAO, semResposta: false, despesa: 'Guardado: desde 01/01/2026', pix: 'Guardado: custo 0,80%' })
  assert.deepEqual(completa.resposta, { despesa: true, desde: '2026-01-01', pix: true, custo: '0,80' })
  assert.deepEqual(primeira(respondida({ ...sumida, despesa: true })).soNao, { frase: SO_NAO, semResposta: false, despesa: 'Guardado: desde o começo', pix: null })
  assert.deepEqual(primeira(respondida({ ...sumida, pix: true, pixCustoTaxa: '0.0025' })).soNao, { frase: SO_NAO, semResposta: false, despesa: null, pix: 'Guardado: custo 0,25%' })
})

test('conta sumida já respondida "Não" nas duas: "Não entra" nas duas, sem perguntas e sem a frase (B2)', () => {
  const l = primeira(respondida({ ausenteDesde: VISTA }))
  assert.deepEqual([l.estado, l.guardadas, l.soNao], ['sumiu', { despesa: 'Não entra', pix: 'Não entra' }, null])
})

// C3: a conta que sumiu sem nunca ter sido respondida também só aceita "Não" (o servidor decide por `soAceitaNao`): a linha oferece as duas perguntas para o "Não" gravar a resposta, sem nota (não há "Sim"
// guardado) e sem o texto fixo "Não entra" (que é de quem já respondeu). Sem a resposta, a conta que voltasse entraria como nova.
test('conta sumida nunca respondida: as duas perguntas abertas só para "Não", com a frase e sem nota nem "Não entra"', () => {
  const l = primeira(conta({ ausenteDesde: VISTA }))
  assert.equal(l.estado, 'sumiu')
  assert.equal(l.guardadas, null, 'a linha recebe resposta (só "Não")')
  assert.deepEqual(l.soNao, { frase: SO_NAO, semResposta: true, despesa: null, pix: null })
  assert.deepEqual(l.resposta, { despesa: null, desde: null, pix: null, custo: '0,00' }, 'nenhuma pergunta marcada: o "Não" é quem responde')
})

test('as outras contas não têm o "só Não": a presente, a de outra Rede, a poupança e o cartão', () => {
  const alheio = conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }])
  for (const c of [respondida({ pix: true }), conta(), respondida({ titularDocumento: CNPJ_DE_FORA, ausenteDesde: VISTA, pix: true }), respondida({ tipo: 'poupanca', ausenteDesde: VISTA, pix: true }), respondida({ tipo: 'cartao', ausenteDesde: VISTA, despesa: true })]) {
    assert.equal(primeira(c, alheio).soNao, null, JSON.stringify(c))
  }
})

test('titular de outra Rede: "Não entra" nas duas perguntas, sem perguntas e sem as respostas guardadas', () => {
  const l = primeira(respondida({ titularDocumento: CNPJ_DE_FORA, despesa: true, despesaDesde: '2026-01-01' }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.equal(l.estado, 'titular_outra_rede')
  assert.deepEqual(l.guardadas, { despesa: 'Não entra', pix: 'Não entra' })
  assert.equal(l.semPerguntas, null)
})

test('titular da própria Rede e titular fora do MOVA seguem com as perguntas', () => {
  const rede = primeira(conta({ titularDocumento: CNPJ_DA_REDE }), conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: null }]))
  const fora = primeira(conta({ titularDocumento: CNPJ_DE_FORA }))
  assert.deepEqual([rede.estado, rede.guardadas, fora.estado, fora.guardadas], ['nova_sem_resposta', null, 'nova_sem_resposta', null])
})

test('a ordem dos estados é a do servidor: poupança sumida segue "fora" e titular de outra Rede sumido segue "Não entra"', () => {
  const poupanca = primeira(respondida({ tipo: 'poupanca', ausenteDesde: VISTA }))
  assert.deepEqual([poupanca.estado, poupanca.semPerguntas, poupanca.guardadas], ['sem_perguntas', 'poupança fica fora', null])
  const alheia = primeira(respondida({ titularDocumento: CNPJ_DE_FORA, ausenteDesde: VISTA, despesa: true }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.deepEqual([alheia.estado, alheia.guardadas], ['titular_outra_rede', { despesa: 'Não entra', pix: 'Não entra' }])
})

// Tela e servidor decidem pela mesma regra (`soAceitaNao`): a linha só tem Sim/Não quando um pedido certo seria aceito por `respostaDoPedido`. A única diferença: a conta que não veio e já
// respondeu "Não" nas duas. O servidor aceita o "Não" de novo (grava o mesmo), a tela mostra "Não entra" porque não há o que mudar (B2). Nunca oferece "Sim" ao que o servidor recusa.
test('a tela oferece as perguntas exatamente quando o servidor aceita responder, em todas as combinações de tipo, sumida, respondida, titular e "Sim" guardado', () => {
  const alheio = conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }])
  for (const tipo of ['corrente', 'poupanca', 'cartao'] as const) {
    for (const ausenteDesde of [null, VISTA]) {
      for (const respondidoEm of [null, VISTA]) {
        for (const titularDocumento of [null, CNPJ_DE_FORA]) {
          for (const pix of [false, true]) {
            const c = conta({ tipo, ausenteDesde, respondidoEm, titularDocumento, pix })
            const l = primeira(c, alheio)
            const servidorAceita = respostaDoPedido({ despesa: false, pix: false }, { ...c, titularDeOutraRede: titularDocumento !== null }, { pix: null, despesa: null }).ok
            const telaOferece = l.semPerguntas === null && l.guardadas === null
            const semNadaParaMudar = ausenteDesde !== null && respondidoEm !== null && !pix
            assert.equal(telaOferece, servidorAceita && !semNadaParaMudar, JSON.stringify({ tipo, sumida: !!ausenteDesde, respondida: !!respondidoEm, alheio: !!titularDocumento, pix }))
            // E nunca oferece "Sim" ao que o servidor recusa: o pedido de "Sim" na conta que não veio é recusado.
            if (ausenteDesde !== null) assert.equal(respostaDoPedido({ despesa: false, pix: true, custo: '0' }, { ...c, titularDeOutraRede: titularDocumento !== null }, { pix: null, despesa: null }).ok, false)
          }
        }
      }
    }
  }
})

// Cenário 26 (puro): a pergunta que outro grupo já tem em "Sim" vira o texto do protótipo, só nela; a outra segue respondível.
test('conta com "Sim" no PIX de outro grupo: o texto "No PIX de <grupo> (Rede <nome>)" no lugar do PIX, e a despesa segue respondível', () => {
  const l = primeira(conta(), conhecidos(), { pix: SUL, despesa: null })
  assert.deepEqual(l.travadas, { despesa: null, pix: 'No PIX de Grupo Sul (Rede Exemplo)' })
  assert.equal(l.estado, 'travada_outro_grupo')
  assert.deepEqual([l.semPerguntas, l.guardadas], [null, null])
})

test('conta com "Sim" em Despesas de outro grupo: o texto "Em Despesas de <grupo> (Rede <nome>)" no lugar de Despesas, e o PIX segue respondível', () => {
  const l = primeira(conta(), conhecidos(), { pix: null, despesa: NORTE })
  assert.deepEqual(l.travadas, { despesa: 'Em Despesas de Grupo Norte (Rede Outra)', pix: null })
  assert.equal(l.estado, 'travada_outro_grupo')
})

test('cada pergunta traz o seu grupo: o PIX pode estar num grupo e Despesas em outro', () => {
  const l = primeira(conta(), conhecidos(), { pix: SUL, despesa: NORTE })
  assert.deepEqual(l.travadas, { despesa: 'Em Despesas de Grupo Norte (Rede Outra)', pix: 'No PIX de Grupo Sul (Rede Exemplo)' })
})

test('a conta já respondida neste grupo segue "respondida" e mostra a pergunta travada, com as respostas gravadas intactas', () => {
  const l = primeira(respondida({ despesa: true, despesaDesde: '2026-01-01' }), conhecidos(), { pix: SUL, despesa: null })
  assert.equal(l.estado, 'respondida')
  assert.equal(l.travadas.pix, 'No PIX de Grupo Sul (Rede Exemplo)')
  assert.deepEqual(l.resposta, { despesa: true, desde: '2026-01-01', pix: false, custo: '0,00' })
})

test('só a conta que recebe resposta mostra a trava: sumida, de titular de outra Rede, poupança e cartão não levam o nome do outro grupo à tela', () => {
  const alheio = conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }])
  const casos = [
    respondida({ ausenteDesde: VISTA }),
    respondida({ titularDocumento: CNPJ_DE_FORA }),
    respondida({ tipo: 'poupanca' }),
    conta({ tipo: 'cartao' }),
  ]
  for (const c of casos) {
    const l = primeira(c, alheio, { pix: SUL, despesa: NORTE })
    assert.deepEqual(l.travadas, { despesa: null, pix: null }, c.tipo)
    assert.equal(JSON.stringify(l).includes('Grupo Sul') || JSON.stringify(l).includes('Grupo Norte'), false, 'o nome do outro grupo não sai na linha')
  }
})

test('a trava de uma linha não vai para a outra: cada conta traz só a dela', () => {
  const [a, b] = [conta({ id: 'a' }), conta({ id: 'b' })]
  const r = resumoDaLista([a, b], conhecidos(), travas(a, { pix: SUL, despesa: null }))
  assert.deepEqual(r.linhas.map(l => [l.id, l.travadas.pix, l.estado]), [['a', 'No PIX de Grupo Sul (Rede Exemplo)', 'travada_outro_grupo'], ['b', null, 'nova_sem_resposta']])
})

// Tela e servidor decidem pela mesma informação: a pergunta aparece travada exatamente quando o servidor recusa o "Sim" nela, e com o mesmo grupo.
test('a pergunta aparece travada exatamente quando o servidor recusa o "Sim" nela, com o mesmo grupo', () => {
  const c = respondida({ despesa: true, despesaDesde: '2026-01-01' })
  for (const pix of [null, SUL]) {
    for (const despesa of [null, NORTE]) {
      const l = primeira(c, conhecidos(), { pix, despesa })
      const servidor = { pix: pix?.grupo ?? null, despesa: despesa?.grupo ?? null }
      const recusa = (pedido: object) => { const r = respostaDoPedido(pedido, { ...c, titularDeOutraRede: false }, servidor); return r.ok ? null : r.erro }
      const dados = JSON.stringify({ pix, despesa })
      assert.equal(recusa({ despesa: false, pix: true, custo: '0' }), pix ? fraseDaTrava('pix', pix.grupo) : null, dados)
      assert.equal(recusa({ despesa: true, despesaDesde: '2026-02-01', pix: false }), despesa ? fraseDaTrava('despesa', despesa.grupo) : null, dados)
      assert.equal(l.travadas.pix !== null, pix !== null, dados)
      assert.equal(l.travadas.despesa !== null, despesa !== null, dados)
    }
  }
})

// B1 (bots do #982): a sumida que outro grupo trava (o "Sim" legado dela, ou o de um grupo ao lado) mostra o mesmo que a sumida sem trava: Sim/Não com o "Sim" desabilitado e sem o nome do
// outro grupo. O "Não" que a tela oferece é o que o servidor grava, nas duas perguntas.
test('conta sumida com "Sim" travado por outro grupo: a tela oferece o "Não" nas duas perguntas sem o nome do outro grupo, e o servidor grava esse "Não"', () => {
  for (const trava of [{ pix: SUL, despesa: null }, { pix: null, despesa: NORTE }, { pix: SUL, despesa: NORTE }]) {
    for (const guardada of [{ respondidoEm: null }, { respondidoEm: VISTA, pix: true, despesa: true, despesaDesde: '2026-01-01' }, { respondidoEm: VISTA, pix: true }]) {
      const c = conta({ ausenteDesde: VISTA, ...guardada })
      const l = primeira(c, conhecidos(), trava)
      const dados = JSON.stringify({ trava, guardada })
      assert.equal(l.estado, 'sumiu', dados)
      assert.notEqual(l.soNao, null, dados)
      assert.deepEqual([l.guardadas, l.semPerguntas, l.travadas], [null, null, { despesa: null, pix: null }], dados)
      assert.equal(JSON.stringify(l).includes('Grupo Sul') || JSON.stringify(l).includes('Grupo Norte'), false, 'o nome do outro grupo não sai na linha')
      const servidor = { pix: trava.pix?.grupo ?? null, despesa: trava.despesa?.grupo ?? null }
      assert.deepEqual(respostaDoPedido({ despesa: false, pix: false }, { ...c, titularDeOutraRede: false }, servidor), { ok: true, resposta: { despesa: false, despesaDesde: null, pix: false } }, dados)
    }
  }
})

// A marca do grupo já convertido (D2 do protótipo do 4c): quando e por quem, no horário de Brasília.
test('a marca da conversão diz quando e por quem, na hora de Brasília', () => {
  assert.equal(marcaDaConversao(new Date('2026-12-17T19:40:00Z'), 'Admin Exemplo'), 'Convertido em 17/12/2026 às 16h40 por Admin Exemplo')
  // 23h30 de Brasília já é o dia seguinte em UTC.
  assert.equal(marcaDaConversao(new Date('2026-12-18T02:30:00Z'), 'Admin Exemplo'), 'Convertido em 17/12/2026 às 23h30 por Admin Exemplo')
})

test('a marca da conversão sem o usuário (apagado depois) diz só quando', () => {
  assert.equal(marcaDaConversao(new Date('2026-12-17T19:40:00Z'), null), 'Convertido em 17/12/2026 às 16h40')
})
