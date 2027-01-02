import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agruparPorPessoa, contaDoFiltro, dispositivoLegivel, ehSensivel, resumoDoEvento, ROTULO_TIPO, type EventoLog } from './log-acoes-tela'

const ev = (p: Partial<EventoLog>): EventoLog => ({
  id: 'x', tipo: 'login', usuarioId: 'u1', usuarioNome: 'Ana', contaDoUsuario: 'c1', contaId: 'c1', grupoNome: 'Sul',
  ip: '1.1.1.1', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1',
  dia: '2026-10-20', criadoEm: new Date('2026-10-20T12:00:00Z'), detalhe: null, ...p,
})

test('dispositivo legível a partir do user agent', () => {
  assert.equal(dispositivoLegivel(ev({}).userAgent), 'iPhone · Safari')
  assert.equal(dispositivoLegivel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36'), 'Windows · Chrome')
  assert.equal(dispositivoLegivel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36'), 'Android · Chrome')
  assert.equal(dispositivoLegivel(null), 'Dispositivo desconhecido')
})

test('uma linha por pessoa, a de acesso mais recente primeiro, com o resumo', () => {
  const grupos = agruparPorPessoa([
    ev({ id: '1', criadoEm: new Date('2026-10-20T12:00:00Z') }),
    ev({ id: '2', tipo: 'venda_cancelada', dia: '2026-10-19', criadoEm: new Date('2026-10-19T12:00:00Z'), userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/141.0' }),
    ev({ id: '3', usuarioId: 'u2', usuarioNome: 'Luis', contaDoUsuario: null, criadoEm: new Date('2026-10-21T12:00:00Z') }),
  ])
  assert.deepEqual(grupos.map(g => g.nome), ['Luis', 'Ana'])
  const ana = grupos[1]
  assert.equal(ana.dias, 2)
  assert.equal(ana.dispositivos, 2)
  assert.equal(ana.sensiveis, 1)
  assert.equal(ana.deFora, false)
  assert.equal(grupos[0].deFora, true, 'sem Conta, entrando num grupo de Conta: é de fora')
})

test('usuário excluído aparece com nome próprio', () => {
  const [excluido] = agruparPorPessoa([ev({ usuarioNome: null, contaDoUsuario: null })])
  assert.equal(excluido.nome, 'Usuário excluído')
  assert.equal(excluido.deFora, false, 'sem a Conta dele, não acusa de fora')
})

test('resumo de cada ação sensível', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'venda_cancelada', detalhe: { numeroVenda: 30035, cliente: 'Fulano', valor: '7990.00', motivo: 'desistiu' } })), 'Venda #30035 · Fulano · R$ 7.990,00 · “desistiu”')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, ambiente: 'Homologacao', status: 'Autorizada' } })), 'NF 415 da venda #30041 · Autorizada · homologação')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_cancelada', detalhe: { numeroNf: '415', motivo: 'erro', extemporaneo: true, ambiente: 'Producao' } })), 'NF 415 · “erro” · extemporâneo')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_devolucao', detalhe: { notaOriginalNumero: '415', numeroVenda: 30041, numeroNf: '77', status: 'Autorizada', ambiente: 'Homologacao' } })),
    'Devolução da NF 415 da venda #30041 · NF 77 · Autorizada · homologação')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_devolucao', detalhe: { etapa: 'reenvio', notaOriginalNumero: '415', numeroVenda: 30041, statusAnterior: 'Negada', motivoAnterior: 'x' } })),
    'Devolução da NF 415 da venda #30041 · reenvio após Negada')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_devolucao', detalhe: { etapa: 'descarte', notaOriginalNumero: '415', numeroVenda: 30041, status: 'Descartada' } })),
    'Devolução da NF 415 da venda #30041 · tentativa descartada')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_devolucao', detalhe: {} })), 'Devolução da NF ? da venda #?', 'linha sem os campos não mostra undefined')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Bruno', acao: 'alterado', campos: ['papel'], papelAntes: 'vendedor', papel: 'aux_adm' } })), 'Bruno · alterado: função (Vendedor → Aux. Administrativo)')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Marina', acao: 'alterado', campos: ['papel', 'cargoId'], papelAntes: 'vendedor', papel: 'cargo', cargo: 'Gerente' } })),
    'Marina · alterado: função, cargo (Vendedor → cargo Gerente)', 'atribuir cargo diz qual')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Marina', acao: 'alterado', campos: ['cargoId'], cargoAntes: 'Gerente', cargo: 'Caixa' } })),
    'Marina · alterado: cargo (cargo Gerente → cargo Caixa)', 'trocar de cargo, com o papel igual')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Marina', acao: 'criado', papel: 'cargo', cargo: 'Gerente' } })),
    'Marina · criado (cargo Gerente)', 'usuário criado já com cargo diz qual')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Bruno', acao: 'criado', papel: 'vendedor' } })), 'Bruno · criado', 'sem cargo, como sempre')
  assert.equal(resumoDoEvento(ev({ tipo: 'troca_grupo', detalhe: { de: 'g1' } })), 'Entrou em Sul')
  assert.equal(resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Bruno', acao: 'alterado', campos: ['lojaId'] } })), 'Bruno · alterado: loja', 'sem mudança de papel, sem (→)')
  assert.equal(resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { numeroVenda: 30041, origem: 'mova' } })), 'NF da venda #30041')
  assert.equal(resumoDoEvento(ev({ tipo: 'notas_enviadas_contador', detalhe: { para: 'contador@x.com', de: '2026-10-01', ate: '2026-10-31', notas: 12, modo: 'link' } })),
    'contador@x.com · 01/10/2026 a 31/10/2026 · 12 notas · por link')
  assert.equal(resumoDoEvento(ev({ tipo: 'venda_cancelada', detalhe: {} })), 'Venda #? · ? · ? · “?”', 'linha sem os campos não mostra undefined')
})

test('NF emitida com a tributação editada: a linha lista o que a nota levou, com o nome e o texto da tela (#845)', () => {
  const nf = (alteracoes: unknown) => resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada', alteracoes } }))
  const texto = nf([
    { campo: 'cfop', de: '5102', para: '6102' },
    { campo: 'origem', de: '1', para: '2' },
    { campo: 'cest', de: '2100100', para: '' },
    { campo: 'ncm', de: null, para: '87116010' },
  ])
  assert.equal(texto, 'NF 415 da venda #30041 · Autorizada · alterado nesta nota: CFOP “5102” → “6102”; '
    + 'Origem fiscal “1 — Estrangeira, importação direta” → “2 — Estrangeira, adquirida no mercado interno”; CEST “2100100” → vazio; NCM “87116010” (preenchido nesta nota)')
  assert.doesNotMatch(texto, /cfop|origem|cest|ncm|undefined|null/, 'o nome interno do campo não aparece')
  const homologacao = resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Negada', ambiente: 'Homologacao', alteracoes: [{ campo: 'natureza', de: 'a', para: 'b' }, { campo: 'naturezaOperacao', de: 'Venda', para: 'Venda de moto elétrica' }] } }))
  assert.equal(homologacao, 'NF 415 da venda #30041 · Negada · homologação · alterado nesta nota: natureza “a” → “b”; Natureza da operação “Venda” → “Venda de moto elétrica”')
})

test('NF emitida de CNPJ sem regra: o campo que partiu de vazio diz que foi preenchido nesta nota, e o que já tinha valor segue com de e para (#848)', () => {
  const nf = (alteracoes: unknown) => resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada', alteracoes } }))
  assert.equal(nf([{ campo: 'cfop', de: '', para: '5102' }, { campo: 'cstIcms', de: '', para: '40' }, { campo: 'ncm', de: '87116000', para: '87116010' }]),
    'NF 415 da venda #30041 · Autorizada · alterado nesta nota: CFOP “5102” (preenchido nesta nota); Código do ICMS “40 · Isenta” (preenchido nesta nota); NCM “87116000” → “87116010”')
})

test('NF emitida com o valor e os pagamentos editados: a linha os mostra em reais, com o da venda e o da nota (#1037)', () => {
  const nf = (alteracoes: unknown) => resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada', alteracoes } }))
  assert.equal(nf([
    { campo: 'valor', de: '1000', para: '800.5' },
    { campo: 'pagamentos', de: 'Dinheiro R$ 1.000,00', para: 'PIX R$ 500,50 + Dinheiro R$ 300,00' },
  ]), 'NF 415 da venda #30041 · Autorizada · alterado nesta nota: Valor da nota “R$ 1.000,00” → “R$ 800,50”; '
    + 'Pagamentos “Dinheiro R$ 1.000,00” → “PIX R$ 500,50 + Dinheiro R$ 300,00”')
})

test('NF emitida: o texto digitado vai entre aspas, e um " · " dentro dele não vira outro pedaço da linha (#845)', () => {
  const nf = (alteracoes: unknown) => resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada', alteracoes } }))
  const imitacao = 'Venda · homologação · pelo Bling'
  assert.equal(nf([{ campo: 'naturezaOperacao', de: 'Venda', para: imitacao }]),
    'NF 415 da venda #30041 · Autorizada · alterado nesta nota: Natureza da operação “Venda” → “Venda · homologação · pelo Bling”')
  // "vazio" sem aspas é a palavra da tela; o texto "vazio" digitado leva aspas e se distingue dela.
  assert.equal(nf([{ campo: 'naturezaOperacao', de: 'vazio', para: 'x' }, { campo: 'cest', de: '2100100', para: '' }]),
    'NF 415 da venda #30041 · Autorizada · alterado nesta nota: Natureza da operação “vazio” → “x”; CEST “2100100” → vazio')
  assert.equal(nf([{ campo: 'cstIcms', de: '60', para: '00' }, { campo: 'aliquotaIcms', de: '18', para: '' }]),
    'NF 415 da venda #30041 · Autorizada · alterado nesta nota: Código do ICMS “60 · ICMS cobrado anteriormente por substituição tributária” → “00 · Tributada integralmente”; Alíquota do ICMS “18%” → sem alíquota')
})

test('NF emitida: lista vazia ou malformada não quebra a linha; só o item sem nome de campo some (#845)', () => {
  const antiga = resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada' } }))
  assert.equal(antiga, 'NF 415 da venda #30041 · Autorizada')
  const com = (alteracoes: unknown) => resumoDoEvento(ev({ tipo: 'nf_emitida', detalhe: { origem: 'mova', numeroNf: '415', numeroVenda: 30041, status: 'Autorizada', alteracoes } }))
  for (const lixo of [[], 'x', 7, {}, [{}], [null], [{ campo: 5, de: 'a', para: 'b' }], [[]]]) assert.equal(com(lixo), antiga, JSON.stringify(lixo))
  // Campo que esta versão não conhece (de uma lista que cresceu depois) aparece pelo nome gravado, e valor fora do texto vira "?".
  assert.equal(com([{ campo: 'xpto', de: null, para: '1' }]), `${antiga} · alterado nesta nota: xpto “1” (preenchido nesta nota)`)
  assert.equal(com([{ campo: 'cfop', de: 5102 }, { campo: 'ncm', de: '87116000', para: '87116010' }]), `${antiga} · alterado nesta nota: CFOP ? → ?; NCM “87116000” → “87116010”`)
  assert.equal(com([{}, { campo: 'cfop', de: '5102', para: '6102' }]), `${antiga} · alterado nesta nota: CFOP “5102” → “6102”`)
  // Nome do protótipo não é rótulo: aparece como veio.
  assert.equal(com([{ campo: 'constructor', de: 'a', para: 'b' }]), `${antiga} · alterado nesta nota: constructor “a” → “b”`)
})

test('mudança de permissão usa o texto da tela de usuários, não o nome do campo (#620)', () => {
  const resumo = (detalhe: Record<string, unknown>) => resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Marina', ...detalhe } }))
  assert.equal(resumo({ acao: 'alterado', campos: ['gruposAcesso', 'gruposAprovacao', 'aprovaPagamentoSensivel', 'modulosExtras', 'modulosBloqueados'] }),
    'Marina · alterado: empresas que enxerga, aprova venda em, aprova transferência bancária, módulos liberados a mais, módulos bloqueados')
  assert.equal(resumo({ acao: 'alterado', campos: ['cargoId'] }), 'Marina · alterado: cargo')
  assert.equal(resumo({ acao: 'excluido' }), 'Marina · excluído')
  assert.equal(resumo({ acao: 'grupo_liberado' }), 'Marina · grupo de outra Conta liberado')
  assert.equal(resumo({ acao: 'grupo_revogado' }), 'Marina · grupo de outra Conta revogado')
  assert.equal(resumo({ acao: 'criado' }), 'Marina · criado')
  assert.equal(resumo({ acao: 'alterado', campos: ['campoNovo'] }), 'Marina · alterado: campoNovo', 'campo fora do mapa aparece pelo nome')
})

// O log da Conta antiga não recebe o nome do cargo novo, se ele é de outra Conta (#616). Este teste prova
// o texto para esse detalhe; que o nome não é gravado está no teste de banco de nf-saida-vendedor.
test('troca de Conta: o cargo novo que não tem nome aqui aparece como "outro cargo", nunca undefined (#616)', () => {
  const resumo = (detalhe: Record<string, unknown>) => resumoDoEvento(ev({ tipo: 'permissao_alterada', detalhe: { alvoNome: 'Marina', ...detalhe } }))
  assert.equal(resumo({ acao: 'alterado', campos: ['lojaId', 'cargoId'], cargoAntes: 'Caixa' }),
    'Marina · alterado: loja, cargo (cargo Caixa → outro cargo)')
  assert.equal(resumo({ acao: 'alterado', campos: ['papel', 'cargoId'], papelAntes: 'vendedor', papel: 'cargo' }),
    'Marina · alterado: função, cargo (Vendedor → outro cargo)')
})

test('admin da Conta só vê a própria; admin_geral escolhe (ou vê todas)', () => {
  assert.deepEqual(contaDoFiltro({ papel: 'admin_socio', contaId: 'c1' }, 'c2'), { contaId: 'c1' })
  assert.deepEqual(contaDoFiltro({ papel: 'admin_socio', contaId: null }, undefined), null)
  assert.deepEqual(contaDoFiltro({ papel: 'admin_geral', contaId: null }, 'c2'), { contaId: 'c2' })
  assert.deepEqual(contaDoFiltro({ papel: 'admin_geral', contaId: null }, ''), { contaId: 'todas' })
})

test('envio da logo do DANFE mostra o grupo e o tamanho', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'logo_danfe_enviada', grupoNome: 'Cuiabá', detalhe: { kb: 9 } })), 'Cuiabá · 9 KB')
})

test('correção do preço de compra mostra chassi e os dois valores (#514)', () => {
  const resumo = resumoDoEvento(ev({ tipo: 'preco_compra_alterado', detalhe: { motoId: 'm1', chassi: 'ABC123', de: '6400.00', para: '2016.38' } }))
  assert.equal(resumo.replace(/\u00a0/g, ' '), 'ABC123 · R$ 6.400,00 → R$ 2.016,38')
})

test('transferência entre grupos: Conta e se ligou ou desligou (#552)', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'transferencia_grupos_alterada', detalhe: { contaId: 'c1', contaNome: 'Conta X', de: false, para: true } })), 'Conta X · ligou')
  assert.equal(resumoDoEvento(ev({ tipo: 'transferencia_grupos_alterada', detalhe: { contaId: 'c1', contaNome: 'Conta X', de: true, para: false } })), 'Conta X · desligou')
})

test('resumo do pedido de inutilização: número, série, venda, resultado e motivo (#597)', () => {
  const detalhe = { origem: 'mova', etapa: 'inutilizacao', numero: 974, serie: '1', numeroVenda: 31601, ambiente: 'Homologacao' }
  const evento = (p: Record<string, unknown>) => ev({ tipo: 'nf_emitida', detalhe: { ...detalhe, ...p } })
  assert.equal(resumoDoEvento(evento({ resultado: 'enviado' })), 'Inutilização do nº 974 série 1 da venda #31601 · pedida · homologação')
  assert.equal(resumoDoEvento(evento({ resultado: 'recusado', motivo: 'Faixa ja utilizada', ambiente: 'Producao' })), 'Inutilização do nº 974 série 1 da venda #31601 · recusada · “Faixa ja utilizada”')
  assert.equal(resumoDoEvento(evento({ resultado: 'sem_resposta', ambiente: 'Producao' })), 'Inutilização do nº 974 série 1 da venda #31601 · pedida sem resposta da Nota Gateway')
  // Linha da v1.15.0: só era gravada depois do envio aceito, sem `resultado`.
  assert.equal(resumoDoEvento(evento({ ambiente: 'Producao' })), 'Inutilização do nº 974 série 1 da venda #31601 · pedida')
})

test('moto arquivada mostra chassi, modelo e o motivo (#688)', () => {
  const resumo = resumoDoEvento(ev({ tipo: 'moto_arquivada', detalhe: { motoId: 'm1', chassi: 'ABC123', modelo: 'JET', loja: 'Lavras', nfEntrada: '123', motivo: 'golpe' } }))
  assert.equal(resumo, 'ABC123 · JET · “golpe”')
})

test('moto arquivada aparece como ação sensível, com rótulo próprio', () => {
  assert.equal(ehSensivel('moto_arquivada'), true)
  assert.equal(ROTULO_TIPO.moto_arquivada, 'Arquivou moto')
})

test('moto desarquivada (#691): rótulo próprio, sensível, com chassi, modelo e o motivo', () => {
  const resumo = resumoDoEvento(ev({ tipo: 'moto_desarquivada', detalhe: { motoId: 'm1', chassi: 'ABC123', modelo: 'JET', loja: 'Lavras', nfEntrada: '123', motivo: 'achamos o dono' } }))
  assert.equal(resumo, 'ABC123 · JET · “achamos o dono”')
  assert.equal(ehSensivel('moto_desarquivada'), true)
  assert.equal(ROTULO_TIPO.moto_desarquivada, 'Desarquivou moto')
})

test('moto removida (#692): rótulo próprio, sensível, com chassi, modelo e o motivo', () => {
  const resumo = resumoDoEvento(ev({ tipo: 'moto_removida', detalhe: { motoId: 'm1', chassi: 'ABC123', modelo: 'JET', loja: 'Lavras', nfEntrada: '123', motivo: 'NF do grupo errado', saiu: { historico: 1 } } }))
  assert.equal(resumo, 'ABC123 · JET · “NF do grupo errado”')
  assert.equal(ehSensivel('moto_removida'), true)
  assert.equal(ROTULO_TIPO.moto_removida, 'Removeu moto')
})

test('troca de vendedor da venda: rótulo próprio, sensível, com o número e quem saiu e quem entrou', () => {
  const resumo = resumoDoEvento(ev({ tipo: 'vendedor_venda_trocado', detalhe: { vendaId: 'v1', numeroVenda: 30035, vendedorAnteriorId: 'u1', vendedorAnterior: 'Ana', vendedorId: 'u2', vendedor: 'Bia' } }))
  assert.equal(resumo, 'Venda #30035 · Ana → Bia')
  assert.equal(resumoDoEvento(ev({ tipo: 'vendedor_venda_trocado', detalhe: {} })), 'Venda #? · ? → ?', 'linha sem os campos não mostra undefined')
  assert.equal(ehSensivel('vendedor_venda_trocado'), true)
  assert.equal(ROTULO_TIPO.vendedor_venda_trocado, 'Trocou o vendedor da venda')
})

test('tipos da API MotoChefe e da entrega: rótulo próprio e sensíveis, para a tela do log', () => {
  const novos = ['loja_motochefe_alterada', 'autorizacao_conta_alterada', 'api_chave_gerada', 'api_chave_trocada', 'api_chave_revogada']
  for (const tipo of novos) {
    assert.ok(ROTULO_TIPO[tipo], `${tipo} sem rótulo`)
    assert.equal(ehSensivel(tipo), true, `${tipo} não é sensível`)
  }
  assert.equal(ROTULO_TIPO.entrega_alterada, 'Alterou a entrega')
})

test('loja marcada e Conta autorizada: o resumo diz o que mudou, sem o id', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'loja_motochefe_alterada', detalhe: { lojaNome: 'Loja Centro', de: false, para: true } })), 'Loja Centro · marcada')
  assert.equal(resumoDoEvento(ev({ tipo: 'loja_motochefe_alterada', detalhe: { lojaNome: 'Loja Centro', de: true, para: false } })), 'Loja Centro · desmarcada')
  assert.equal(resumoDoEvento(ev({ tipo: 'autorizacao_conta_alterada', detalhe: { contaNome: 'Conta A', de: false, para: true } })), 'Conta A · autorizada')
  assert.equal(resumoDoEvento(ev({ tipo: 'autorizacao_conta_alterada', detalhe: { contaNome: 'Conta A', de: true, para: false } })), 'Conta A · sem autorização')
})

test('liberação gradual: rótulo, sensível e resumo de estado e de grupo (#364)', () => {
  assert.equal(ROTULO_TIPO.liberacao_alterada, 'Mudou liberação gradual')
  assert.equal(ehSensivel('liberacao_alterada'), true)
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'estado', nome: 'Agenda de entregas', de: 'escolhidos', para: 'todos', gruposApagados: 4 } })),
    'Agenda de entregas · alguns grupos → todos · 4 grupos desmarcados',
  )
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'estado', nome: 'Agenda de entregas', de: 'todos', para: 'desligada', gruposApagados: 0 } })),
    'Agenda de entregas · todos → ninguém',
  )
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'grupo', nome: 'Agenda de entregas', grupoNome: 'Aurora Litoral', para: true } })),
    'Agenda de entregas · Aurora Litoral · marcado',
  )
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'grupo', nome: 'Agenda de entregas', grupoNome: 'Aurora Litoral', para: false } })),
    'Agenda de entregas · Aurora Litoral · desmarcado',
  )
})

test('liberação gradual: exclusão de função que saiu do código mostra a função, o estado em que estava e os grupos (#365)', () => {
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'excluir', chave: 'agenda_de_entregas', de: 'escolhidos', gruposApagados: 3 } })),
    'Agenda de entregas · excluída da lista · estava em alguns grupos · 3 grupos desmarcados',
  )
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'excluir', chave: 'agenda_de_entregas', de: 'todos', gruposApagados: 1 } })),
    'Agenda de entregas · excluída da lista · estava em todos · 1 grupo desmarcado',
  )
  assert.equal(
    resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'excluir', chave: 'agenda_de_entregas', de: 'todos', gruposApagados: 0 } })),
    'Agenda de entregas · excluída da lista · estava em todos',
  )
  // Linha com campo ausente: "?", nunca "undefined".
  assert.equal(resumoDoEvento(ev({ tipo: 'liberacao_alterada', detalhe: { acao: 'excluir' } })), '? · excluída da lista · estava em ?')
})

test('forma da comissão e simulador do grupo têm resumo próprio, com o nome do grupo e o mês de vigência', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul',
    detalhe: { opcao: 'forma_comissao', de: 'sem_forma', para: 'forma_1', vigenciaInicio: '2027-01' } })),
  'Forma da comissão: Sem forma → Forma 1 (valor cheio das motos) no grupo Grupo Sul, a partir de janeiro de 2027')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul',
    detalhe: { opcao: 'simulador_comissao', de: false, para: true } })), 'Simulador de ganhos ligado no grupo Grupo Sul')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: null,
    detalhe: { opcao: 'simulador_comissao', de: true, para: false } })), 'Simulador de ganhos desligado · grupo excluído')
})

test('metas individuais ligadas ou desligadas no grupo: rótulo próprio, sensível, resumo com o nome do grupo', () => {
  assert.equal(ROTULO_TIPO.opcao_grupo_alterada, 'Mudou opção do grupo')
  assert.equal(ROTULO_TIPO.nf_devolucao, 'Emitiu NF de devolução')
  assert.equal(ehSensivel('nf_devolucao'), true)
  assert.equal(ehSensivel('opcao_grupo_alterada'), true)
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe: { para: true } })), 'Metas individuais ligadas no grupo Grupo Sul')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe: { para: false } })), 'Metas individuais desligadas no grupo Grupo Sul')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: null, detalhe: { para: true } })), 'Metas individuais ligadas · grupo excluído')
})

test('Open Finance: a resposta salva de uma conta aparece com PIX e Despesas, e não como "Metas individuais" (#634)', () => {
  const detalhe = {
    opcao: 'open_finance_resposta', linhaId: 'linha-1',
    de: { pix: false, despesa: false, despesaDesde: null, custo: '0.000000' },
    para: { pix: true, despesa: false, despesaDesde: null, custo: '0.008000' },
  }
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe })), 'Open Finance: conta respondida no grupo Grupo Sul · PIX Sim · Despesas Não')
  assert.equal(
    resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: null, detalhe: { ...detalhe, para: { ...detalhe.para, pix: false, despesa: true } } })),
    'Open Finance: conta respondida · grupo excluído · PIX Não · Despesas Sim',
  )
  // Linha sem as respostas em `para`: só o que se sabe, nunca "undefined" nem o rótulo das metas.
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe: { opcao: 'open_finance_resposta' } })), 'Open Finance: conta respondida no grupo Grupo Sul')
})

test('Open Finance: a conversão do grupo aparece com as contagens do PIX e de Despesas, e não como "Metas individuais" (#634)', () => {
  const detalhe = { opcao: 'open_finance_conversao', contas: 9, pix: 6, despesa: 4, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe })), 'Open Finance: grupo convertido no grupo Grupo Sul · 6 contas no PIX · 4 em Despesas')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: null, detalhe: { opcao: 'open_finance_conversao' } })), 'Open Finance: grupo convertido · grupo excluído · ? contas no PIX · ? em Despesas')
})

test('os preços copiados aparecem com a origem e o que mudou em cada loja, e não como "Metas individuais" (#932)', () => {
  const detalhe = { opcao: 'precos_copiados', origem: 'Loja Centro', lojas: [{ nome: 'Loja Norte', mudam: 12 }, { nome: 'Loja Leste', mudam: 1 }] }
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: 'Grupo Sul', detalhe })), 'Preços copiados de Loja Centro para Loja Norte (12 preços), Loja Leste (1 preço) no grupo Grupo Sul')
  // Linha sem os campos: só o que se sabe, nunca "undefined".
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome: null, detalhe: { opcao: 'precos_copiados' } })), 'Preços copiados de ? para ? · grupo excluído')
})

test('venda cancelada pela devolução mostra a NF devolvida e a NF de devolução (#713)', () => {
  assert.equal(
    resumoDoEvento(ev({ tipo: 'venda_cancelada', detalhe: { numeroVenda: 30035, cliente: 'Fulano', valor: '7990.00', motivo: 'desistiu', nfVenda: '1234', nfDevolucao: '1250' } })),
    'Venda #30035 · Fulano · R$ 7.990,00 · “desistiu” · NF 1234 devolvida pela NF 1250',
  )
})

test('L1: a numeração da NF-e gravada aparece com o ambiente, o CNPJ e de onde para onde, e não como "Metas individuais"', () => {
  const detalhe = { opcao: 'numeracao_nfe', cnpj: '11111111000191', ambiente: 'Producao', de: { serie: '1', proximoNumero: 10 }, para: { serie: '1', proximoNumero: 123_456_789 }, resultado: 'gravada' }
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', detalhe })), 'Numeração da NF-e (produção) do CNPJ 11.111.111/0001-91: série 1 nº 10 → série 1 nº 123456789')
  assert.equal(
    resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', detalhe: { ...detalhe, ambiente: 'Homologacao', de: null, para: { serie: '2', proximoNumero: 1 } } })),
    'Numeração da NF-e (homologação) do CNPJ 11.111.111/0001-91: não configurada → série 2 nº 1',
  )
})

test('L1: a numeração que a NG não confirmou ou recusou diz isso na linha, para não parecer gravada', () => {
  const detalhe = { opcao: 'numeracao_nfe', cnpj: '11111111000191', ambiente: 'Producao', de: { serie: '1', proximoNumero: 10 }, para: { serie: '1', proximoNumero: 25 } }
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', detalhe: { ...detalhe, resultado: 'sem_resposta' } })),
    'Numeração da NF-e (produção) do CNPJ 11.111.111/0001-91: série 1 nº 10 → série 1 nº 25 · sem resposta da Nota Gateway')
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', detalhe: { ...detalhe, resultado: 'recusada' } })),
    'Numeração da NF-e (produção) do CNPJ 11.111.111/0001-91: série 1 nº 10 → série 1 nº 25 · recusada pela Nota Gateway')
})

test('L1: linha da numeração com campo ausente mostra "?", nunca "undefined"', () => {
  assert.equal(resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', detalhe: { opcao: 'numeracao_nfe' } })), 'Numeração da NF-e (?) do CNPJ ?: série ? nº ? → série ? nº ?')
})

test('a URL do Open Finance do grupo aparece como cadastrada ou trocada, com o nome do grupo, e não como "Metas individuais"', () => {
  const resumo = (primeira: boolean, grupoNome: string | null) =>
    resumoDoEvento(ev({ tipo: 'opcao_grupo_alterada', grupoNome, detalhe: { opcao: 'url_open_finance', primeira } }))
  assert.equal(resumo(true, 'Grupo Sul'), 'URL do Open Finance cadastrada no grupo Grupo Sul')
  assert.equal(resumo(false, 'Grupo Sul'), 'URL do Open Finance trocada no grupo Grupo Sul')
  assert.equal(resumo(false, null), 'URL do Open Finance trocada · grupo excluído')
})
