import test from 'node:test'
import assert from 'node:assert'
import { ITENS, ITENS_DO_CD, acessaModulo, itensDoMenu, itensVisiveis, liberavelPara, podeAcessar, rotaAtivaDoMenu, type ItemNav, type Papel, type UsuarioNav } from './navegacao'
import { CHAVE_DOS_TESTES } from '@/test/semear-liberacao'
import { podeOperarNfSaida } from '@/app/(dashboard)/vendas/papeis-nf-saida'
import { ROTA_PAINEL_FABRICA } from './painel-fabrica'
import { PAPEL_FABRICA } from './login-fabrica'
import { ROTA_ACESSOS_FABRICA } from './acessos-fabrica'
import { ROTA_LIBERACAO_GRADUAL } from './liberacao-gradual-mudanca'
import { ROTA_CHAVE_MOTOCHEFE, ROTA_LOJAS_MOTOCHEFE } from './motochefe-marcacao'

const SEM_REGRA_PROPRIA = {}

function ids(usuario: UsuarioNav, regras = SEM_REGRA_PROPRIA) {
  return itensVisiveis(usuario, regras).map(i => i.id).sort()
}

const ADMIN_GERAL: UsuarioNav = { papel: 'admin_geral' }
const SOCIO: UsuarioNav       = { papel: 'admin_socio' }
const AUX: UsuarioNav         = { papel: 'aux_adm' }
const VENDEDOR: UsuarioNav    = { papel: 'vendedor' }
const MECANICO: UsuarioNav    = { papel: 'mecanico' }
const MOTORISTA: UsuarioNav   = { papel: 'motorista' }

test('admin_geral vê tudo que não depende de regra própria', () => {
  const esperado = ITENS.filter(i => !i.regraPropria).map(i => i.id).sort()
  assert.deepEqual(ids(ADMIN_GERAL), esperado)
})

test('admin_socio vê tudo menos o que é exclusivo do admin_geral', () => {
  assert.deepEqual(ids(SOCIO), [
    'agenda', 'atendimento', 'avaliacoes-google', 'bancos', 'caixa', 'calendario',
    'calendario-categorias', 'canais', 'categorias-caixa', 'clientes',
    'cartoes', 'coletiva', 'comunicados', 'compras', 'conciliacao', 'contas-pagar', 'contratos', 'cupons', 'dados-funcionarios', 'dashboard', 'meus-documentos',
    'demandas', 'despesas', 'dre', 'entrada', 'fechamento', 'financeiro', 'folha', 'garantias', 'individual', 'log', 'maquininhas',
    'lojas', 'marketing', 'metas', 'modelos', 'montagens', 'notas-emitidas', 'notas-fiscais', 'ordens-servico',
    'origens', 'pecas', 'pecas-fabrica', 'pix', 'precificacao', 'radar',
    'relatorio-fabrica', 'servicos', 'showroom', 'simulador',
    'transferencias', 'usuarios', 'vendas', 'veiculos-historico',
  ].sort())
})

test('aux_adm não vê financeiro de resultado nem cadastro de sistema', () => {
  assert.deepEqual(ids(AUX), [
    'agenda', 'atendimento', 'caixa', 'calendario', 'canais', 'clientes',
    'conciliacao', 'contratos', 'cupons', 'dashboard', 'demandas', 'garantias', 'marketing', 'metas', 'meus-documentos',
    'montagens', 'notas-emitidas', 'ordens-servico', 'origens', 'pecas', 'pecas-fabrica', 'pix',
    'radar', 'relatorio-fabrica', 'servicos', 'showroom', 'simulador',
    'transferencias', 'vendas',
  ].sort())
})

test('vendedor vê o comercial, a oficina de balcão e o PIX', () => {
  assert.deepEqual(ids(VENDEDOR), [
    'agenda', 'calendario', 'clientes', 'cupons', 'dashboard', 'demandas', 'garantias',
    'meus-documentos', 'ordens-servico', 'pecas', 'pix', 'radar', 'showroom', 'simulador',
    'transferencias', 'vendas',
  ].sort())
})

test('mecânico fica com o menu enxuto da oficina, mais o calendário da empresa', () => {
  // Calendário é TODOS de propósito: é informação da empresa (feriado, evento,
  // férias) e o mecânico não tem outro caminho para ela no sistema.
  // 'cupons' entra aqui porque o mecânico precisa conferir no balcão se o código
  // que o cliente trouxe existe e ainda vale — emitir e cancelar continua com gestor.
  assert.deepEqual(ids(MECANICO), [
    'agenda', 'calendario', 'cupons', 'dashboard', 'garantias', 'meus-documentos',
    'ordens-servico', 'pecas',
  ].sort())
})

test('motorista só pega o holerite e o calendário — a oficina fica de fora', () => {
  // O papel nasceu para a folha de pagamento: ele não abre OS, não mexe em peça
  // e não vê garantia. Se um dia precisar, o caminho é liberar por pessoa em
  // /admin/usuarios (modulos_extras), não engordar o papel.
  assert.deepEqual(ids(MOTORISTA), ['calendario', 'dashboard', 'meus-documentos'].sort())
  assert.ok(!podeAcessar(MOTORISTA, '/ordens-servico', SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar(MOTORISTA, '/folha-pagamento', SEM_REGRA_PROPRIA))
  assert.ok(podeAcessar(MOTORISTA, '/meus-documentos', SEM_REGRA_PROPRIA))
})

test('papeisExtras conta — papel principal sozinho não dá o item, o extra dá', () => {
  const mecanicoVendedor: UsuarioNav = { papel: 'mecanico', papeisExtras: ['vendedor'] }
  assert.ok(!ids(MECANICO).includes('vendas'))
  assert.ok(ids(mecanicoVendedor).includes('vendas'))

  const vendedorAux: UsuarioNav = { papel: 'vendedor', papeisExtras: ['aux_adm'] }
  assert.ok(!ids(VENDEDOR).includes('marketing'))
  assert.ok(ids(vendedorAux).includes('marketing'))

  const tiago: UsuarioNav = { papel: 'aux_adm', papeisExtras: ['vendedor'] }
  assert.ok(podeAcessar(tiago, '/pecas', SEM_REGRA_PROPRIA))
})

test('modulos_extras libera item fora do papel', () => {
  const joao: UsuarioNav = { papel: 'vendedor', modulosExtras: ['marketing'] }
  assert.ok(ids(joao).includes('marketing'))
  assert.ok(podeAcessar(joao, '/marketing', SEM_REGRA_PROPRIA))
})

test('Usuários não se libera por item: só o papel abre (#322)', () => {
  const joao: UsuarioNav = { papel: 'vendedor', modulosExtras: ['usuarios'] }
  assert.ok(!ids(joao).includes('usuarios'))
  assert.ok(!podeAcessar(joao, '/admin/usuarios', SEM_REGRA_PROPRIA))
})

test('Dados de Funcionários não se libera por item: a tela grava o PIX dos colegas (#680)', () => {
  const aux: UsuarioNav = { papel: 'aux_adm', modulosExtras: ['dados-funcionarios'] }
  assert.ok(!ids(aux).includes('dados-funcionarios'))
  assert.ok(!podeAcessar(aux, '/admin/dados-funcionarios', SEM_REGRA_PROPRIA))
  assert.ok(podeAcessar(SOCIO, '/admin/dados-funcionarios', SEM_REGRA_PROPRIA), 'o sócio continua pelo papel')
})

test('modulos_bloqueados tira item que o papel dá', () => {
  const joao: UsuarioNav = { papel: 'vendedor', modulosBloqueados: ['pix'] }
  assert.ok(!ids(joao).includes('pix'))
  assert.equal(podeAcessar(joao, '/pix-mcp', SEM_REGRA_PROPRIA), false)
})

test('bloqueio ganha de liberação quando os dois marcam o mesmo item', () => {
  const confuso: UsuarioNav = {
    papel: 'vendedor', modulosExtras: ['marketing'], modulosBloqueados: ['marketing'],
  }
  assert.ok(!ids(confuso).includes('marketing'))
})

test('Entrada (#488, decisão do Luis): sócio e geral pelo papel; aux_adm só liberado por pessoa; cargo e outras funções nunca', () => {
  assert.ok(acessaModulo(ADMIN_GERAL, 'entrada'))
  assert.ok(acessaModulo({ papel: 'admin_socio' }, 'entrada'))
  assert.ok(!acessaModulo({ papel: 'aux_adm' }, 'entrada'), 'aux_adm sem liberação')
  assert.ok(acessaModulo({ papel: 'aux_adm', modulosExtras: ['entrada'] }, 'entrada'), 'aux_adm liberado')
  assert.ok(ids({ papel: 'aux_adm', modulosExtras: ['entrada'] }).includes('entrada'), 'e aparece no menu')
  assert.ok(!acessaModulo({ papel: 'vendedor', modulosExtras: ['entrada'] }, 'entrada'), 'vendedor, nem liberado')
  assert.ok(!acessaModulo({ papel: 'cargo', modulosExtras: ['entrada'] }, 'entrada'), 'cargo, nem liberado')
  assert.ok(!acessaModulo({ papel: 'admin_socio', modulosBloqueados: ['entrada'] }, 'entrada'))
  assert.deepEqual(ITENS.find(i => i.id === 'entrada')?.liberavelPara, ['aux_adm'])
})

test('item oculto some do menu de todos os papéis, e o admin_geral ainda abre a rota', () => {
  const ocultos = ITENS.filter(i => i.oculto)
  assert.ok(ocultos.length > 0)
  for (const usuario of [ADMIN_GERAL, SOCIO, AUX, VENDEDOR, MECANICO, MOTORISTA]) {
    const menu = itensDoMenu(usuario, SEM_REGRA_PROPRIA).map(i => i.id)
    for (const i of ocultos) assert.ok(!menu.includes(i.id), `${i.id} apareceu no menu de ${usuario.papel}`)
  }
  for (const i of ocultos) {
    assert.ok(podeAcessar(ADMIN_GERAL, i.href, SEM_REGRA_PROPRIA), `${i.href} ficou bloqueado`)
  }
})

test('href desconhecido nunca é liberado', () => {
  assert.equal(podeAcessar(ADMIN_GERAL, '/rota-que-nao-existe', SEM_REGRA_PROPRIA), false)
})

test('todo item tem id único', () => {
  const vistos = new Set<string>()
  for (const i of ITENS) {
    assert.ok(!vistos.has(i.id), `id repetido: ${i.id}`)
    vistos.add(i.id)
  }
})

test('todo item tem href único', () => {
  // podeAcessar resolve por ITENS.find(i => i.href === href); dois itens com o
  // mesmo href fariam a rota herdar em silêncio a permissão do primeiro.
  const vistos = new Set<string>()
  for (const i of ITENS) {
    assert.ok(!vistos.has(i.href), `href repetido: ${i.href}`)
    vistos.add(i.href)
  }
})

test('Grupos: só o admin_geral, nem com liberação individual (#306)', () => {
  const liberado: UsuarioNav = { papel: 'admin_socio', modulosExtras: ['grupos'] }
  for (const u of [SOCIO, AUX, liberado]) assert.equal(podeAcessar(u, '/admin/grupos', SEM_REGRA_PROPRIA), false)
  const papelExtra: UsuarioNav = { papel: 'admin_socio', papeisExtras: ['admin_geral'] }
  assert.equal(podeAcessar(papelExtra, '/admin/grupos', SEM_REGRA_PROPRIA), false, 'admin_geral só como papel extra não abre')
  assert.equal(podeAcessar(ADMIN_GERAL, '/admin/grupos', SEM_REGRA_PROPRIA), true)
  assert.ok(itensDoMenu(ADMIN_GERAL, SEM_REGRA_PROPRIA).some(i => i.id === 'grupos'), 'aparece no menu do admin_geral')
})

// As actions dessas três telas só aceitam o papel principal admin_geral; sem a trava no menu, a liberação gravada
// por pessoa abria a página, e a action recusava (#897). A Saúde financeira (#971) não tem action: a trava é só a do menu e da página.
const SO_ADMIN_GERAL_897 = [
  { id: 'adesoes', href: '/admin/adesoes' },
  { id: 'mensalidades', href: '/admin/mensalidades' },
  { id: 'acoes', href: '/admin/acoes' },
  { id: 'saude-financeira', href: '/admin/saude-financeira' },
]

test('Adesões, Mensalidades, Ações e Saúde financeira: só o admin_geral, nem com a liberação por pessoa já gravada (#897, #971)', () => {
  const ids897 = SO_ADMIN_GERAL_897.map(i => i.id)
  for (const base of [{ papel: 'admin_socio' }, { papel: 'aux_adm' }, { papel: 'vendedor' }] as const) {
    const liberado: UsuarioNav = { ...base, modulosExtras: ids897 }
    for (const { id, href } of SO_ADMIN_GERAL_897) {
      assert.equal(podeAcessar(liberado, href, SEM_REGRA_PROPRIA), false, `${base.papel} liberado não abre ${href}`)
      assert.equal(acessaModulo(liberado, id), false, `${base.papel} liberado não acessa ${id}`)
    }
    const noMenu = itensDoMenu(liberado, SEM_REGRA_PROPRIA).map(i => i.id)
    for (const id of ids897) assert.ok(!noMenu.includes(id), `${base.papel} liberado não vê ${id} no menu`)
  }
  const papelExtra: UsuarioNav = { papel: 'admin_socio', papeisExtras: ['admin_geral'] }
  for (const { href } of SO_ADMIN_GERAL_897) {
    assert.equal(podeAcessar(papelExtra, href, SEM_REGRA_PROPRIA), false, `admin_geral só como papel extra não abre ${href}`)
  }
})

test('Adesões, Mensalidades, Ações e Saúde financeira: o admin_geral abre e vê no menu (#897, #971)', () => {
  for (const { href } of SO_ADMIN_GERAL_897) assert.equal(podeAcessar(ADMIN_GERAL, href, SEM_REGRA_PROPRIA), true, href)
  const noMenu = itensDoMenu(ADMIN_GERAL, SEM_REGRA_PROPRIA).map(i => i.id)
  assert.ok(noMenu.includes('adesoes') && noMenu.includes('mensalidades') && noMenu.includes('saude-financeira'), 'Adesões, Mensalidades e Saúde financeira aparecem no menu')
  assert.ok(!noMenu.includes('acoes'), 'Ações é oculto: abre pelo endereço, sem item no menu')
})

// A página decide o que cada um faz: o admin_geral edita; o admin_socio (e o admin_rede, que chega como admin_socio) só lê.
test('Lojas: abre para o admin_geral e o admin_socio, nunca para os demais papéis, nem com liberação individual (#632)', () => {
  for (const u of [ADMIN_GERAL, SOCIO]) {
    assert.equal(podeAcessar(u, '/admin/lojas', SEM_REGRA_PROPRIA), true, u.papel)
    assert.ok(itensDoMenu(u, SEM_REGRA_PROPRIA).some(i => i.id === 'lojas'), `${u.papel} vê no menu`)
  }
  const liberados: UsuarioNav[] = [AUX, VENDEDOR, MECANICO, MOTORISTA].map(u => ({ ...u, modulosExtras: ['lojas'] }))
  for (const u of [AUX, VENDEDOR, MECANICO, MOTORISTA, ...liberados]) {
    assert.equal(podeAcessar(u, '/admin/lojas', SEM_REGRA_PROPRIA), false, u.papel)
    assert.equal(itensDoMenu(u, SEM_REGRA_PROPRIA).some(i => i.id === 'lojas'), false, `${u.papel} não vê no menu`)
  }
  assert.equal(podeAcessar({ papel: 'admin_socio', modulosBloqueados: ['lojas'] }, '/admin/lojas', SEM_REGRA_PROPRIA), false, 'bloqueio individual ganha')
})

test('Notas Emitidas: só quem emite NF de saída, nunca por liberação individual (#348)', () => {
  for (const u of [ADMIN_GERAL, SOCIO, AUX]) assert.ok(podeAcessar(u, '/notas-emitidas', SEM_REGRA_PROPRIA), u.papel)
  assert.ok(!podeAcessar(VENDEDOR, '/notas-emitidas', SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'vendedor', modulosExtras: ['notas-emitidas'] }, '/notas-emitidas', SEM_REGRA_PROPRIA))
})

test('Notas Emitidas abre para exatamente os papéis que operam NF de saída (#348)', () => {
  const papeis: Papel[] = ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor', 'mecanico', 'motorista']
  for (const papel of papeis) {
    assert.equal(podeAcessar({ papel }, '/notas-emitidas', SEM_REGRA_PROPRIA), podeOperarNfSaida(papel), papel)
  }
})

test('cargo ainda sem papel base (cargo não achado) vê só o que todos veem (#449)', () => {
  assert.deepEqual(ids({ papel: 'cargo' }), ['calendario', 'dashboard', 'meus-documentos'])
  assert.deepEqual(ids({ papel: 'cargo', modulosExtras: ['usuarios', 'lojas'] }), ['calendario', 'dashboard', 'meus-documentos'])
})

test('acessaModulo segue a mesma regra do menu, por id (#450)', () => {
  assert.ok(!acessaModulo({ papel: 'cargo' }, 'clientes'))
  assert.ok(!acessaModulo({ papel: 'mecanico' }, 'clientes'))
  assert.ok(acessaModulo({ papel: 'vendedor' }, 'clientes'))
  assert.ok(!acessaModulo({ papel: 'vendedor', modulosBloqueados: ['clientes'] }, 'clientes'))
  assert.ok(!acessaModulo({ papel: 'admin_geral' }, 'nao-existe'))
})

test('itens da mesma seção ficam juntos na categoria, senão o subtítulo se repete no menu', () => {
  const vistas = new Set<string>()
  let anterior: string | undefined
  for (const i of ITENS) {
    const chave = i.secao ? `${i.categoria}/${i.secao}` : undefined
    if (chave && chave !== anterior) {
      assert.ok(!vistas.has(chave), `seção repetida: ${chave} (${i.id})`)
      vistas.add(chave)
    }
    anterior = chave
  }
})

// Lojas é a exceção (#632): o admin_geral edita e o admin_socio abre para ler.
test('Plataforma: papel só admin_geral, salvo Lojas, que o admin_socio também abre', () => {
  const itens = ITENS.filter(i => i.categoria === 'plataforma')
  assert.ok(itens.length > 0)
  for (const i of itens) assert.deepStrictEqual(i.papeis, i.id === 'lojas' ? ['admin_geral', 'admin_socio'] : ['admin_geral'], i.id)
})

test('Gerenciar cargos: admin_geral sempre; sócio só com a liberação individual (#617)', () => {
  assert.ok(acessaModulo(ADMIN_GERAL, 'cargos'))
  assert.ok(!acessaModulo(SOCIO, 'cargos'))
  assert.ok(acessaModulo({ papel: 'admin_socio', modulosExtras: ['cargos'] }, 'cargos'))
  assert.ok(!acessaModulo({ papel: 'admin_socio', modulosExtras: ['cargos'], modulosBloqueados: ['cargos'] }, 'cargos'), 'bloqueio ganha')
  for (const papel of ['aux_adm', 'vendedor', 'mecanico', 'motorista', 'cargo']) {
    assert.ok(!acessaModulo({ papel, modulosExtras: ['cargos'] }, 'cargos'), `${papel}, nem liberado`)
  }
})

test('Gerenciar cargos: o formulário grava o papel real, então vale para admin_socio e admin_rede (#617)', () => {
  const item = ITENS.find(i => i.id === 'cargos')
  assert.ok(item)
  assert.ok(liberavelPara(item, 'admin_socio'))
  assert.ok(liberavelPara(item, 'admin_rede'))
  assert.ok(!liberavelPara(item, 'aux_adm'))
})

test('Gerenciar cargos: na persona do admin_rede (grupo liberado) nem liberado abre (#617)', () => {
  const persona: UsuarioNav = { papel: 'admin_socio', modulosExtras: ['cargos'], grupoLiberado: 'g1' }
  assert.ok(!acessaModulo(persona, 'cargos'))
})

test('Gerenciar cargos é permissão, não tela: fora do menu, dos hubs e da rota (#617)', () => {
  for (const u of [ADMIN_GERAL, { papel: 'admin_socio', modulosExtras: ['cargos'] }]) {
    assert.ok(!itensDoMenu(u, SEM_REGRA_PROPRIA).some(i => i.id === 'cargos'), u.papel)
  }
  assert.equal(podeAcessar(ADMIN_GERAL, ITENS.find(i => i.id === 'cargos')?.href ?? '', SEM_REGRA_PROPRIA), true)
})

test('login da fábrica só alcança o painel da fábrica, nem com liberação individual (#901)', () => {
  const fabrica: UsuarioNav = { papel: PAPEL_FABRICA, modulosExtras: ['pix', 'despesas', 'marketing'] }
  assert.deepEqual(ids(fabrica), ['painel-fabrica'])
  assert.ok(podeAcessar(fabrica, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar(fabrica, '/pix-mcp', SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar(fabrica, '/despesas', SEM_REGRA_PROPRIA))
})

test('painel da fábrica: admin_geral abre; sócio, aux_adm e admin_geral com o item bloqueado não', () => {
  assert.ok(podeAcessar(ADMIN_GERAL, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar(SOCIO, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar(AUX, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'admin_rede' }, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'admin_socio', modulosExtras: ['painel-fabrica'] }, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'admin_geral', modulosBloqueados: ['painel-fabrica'] }, ROTA_PAINEL_FABRICA, SEM_REGRA_PROPRIA))
})

test('Acessos da Fábrica (#3): só o admin_geral, nem com liberação individual; o login da fábrica não abre', async () => {
  assert.ok(podeAcessar(ADMIN_GERAL, ROTA_ACESSOS_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(ids(ADMIN_GERAL).includes('acessos-fabrica'))
  assert.ok(!podeAcessar(SOCIO, ROTA_ACESSOS_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'admin_socio', modulosExtras: ['acessos-fabrica'] }, ROTA_ACESSOS_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: 'admin_rede' }, ROTA_ACESSOS_FABRICA, SEM_REGRA_PROPRIA))
  assert.ok(!podeAcessar({ papel: PAPEL_FABRICA }, ROTA_ACESSOS_FABRICA, SEM_REGRA_PROPRIA))
})

test('Lojas MotoChefe (#321): só admin_geral, nem com liberação individual; a rota segue a mesma regra', () => {
  const liberado: UsuarioNav = { papel: 'admin_socio', modulosExtras: ['lojas-motochefe'] }
  for (const u of [SOCIO, AUX, liberado]) {
    assert.equal(podeAcessar(u, '/admin/motochefe', SEM_REGRA_PROPRIA), false)
  }
  assert.equal(podeAcessar(ADMIN_GERAL, '/admin/motochefe', SEM_REGRA_PROPRIA), true)
  assert.ok(ids(ADMIN_GERAL).includes('lojas-motochefe'))
  assert.equal(ids(SOCIO).includes('lojas-motochefe'), false)
})

test('Chave da API (#322): item de menu e rota só para admin_geral, como as Lojas MotoChefe', () => {
  const liberado: UsuarioNav = { papel: 'admin_socio', modulosExtras: ['chave-motochefe'] }
  for (const u of [SOCIO, AUX, liberado]) {
    assert.equal(podeAcessar(u, ROTA_CHAVE_MOTOCHEFE, SEM_REGRA_PROPRIA), false)
  }
  assert.equal(podeAcessar(ADMIN_GERAL, ROTA_CHAVE_MOTOCHEFE, SEM_REGRA_PROPRIA), true)
  assert.ok(ids(ADMIN_GERAL).includes('chave-motochefe'))
  assert.equal(ids(SOCIO).includes('chave-motochefe'), false)
})

test('Lojas MotoChefe: admin_rede (com e sem grupo liberado) e o login da fábrica não abrem a rota', () => {
  const liberadoNoGrupo: UsuarioNav = { papel: 'admin_rede', modulosExtras: ['lojas-motochefe'] }
  for (const u of [{ papel: 'admin_rede' } as UsuarioNav, liberadoNoGrupo, { papel: PAPEL_FABRICA } as UsuarioNav]) {
    assert.equal(podeAcessar(u, ROTA_LOJAS_MOTOCHEFE, SEM_REGRA_PROPRIA), false)
  }
  assert.equal(ids({ papel: PAPEL_FABRICA } as UsuarioNav).includes('lojas-motochefe'), false)
})

test('Liberação gradual (#364): item de menu e rota só para admin_geral, nem com liberação individual', () => {
  const liberado: UsuarioNav = { papel: 'admin_socio', modulosExtras: ['liberacao-gradual'] }
  const outros: UsuarioNav[] = [SOCIO, AUX, VENDEDOR, liberado, { papel: 'admin_rede' }, { papel: 'admin_rede', modulosExtras: ['liberacao-gradual'] }, { papel: PAPEL_FABRICA }]
  for (const u of outros) {
    assert.equal(podeAcessar(u, ROTA_LIBERACAO_GRADUAL, SEM_REGRA_PROPRIA), false, u.papel)
    assert.equal(ids(u).includes('liberacao-gradual'), false, u.papel)
  }
  assert.equal(podeAcessar(ADMIN_GERAL, ROTA_LIBERACAO_GRADUAL, SEM_REGRA_PROPRIA), true)
  assert.ok(ids(ADMIN_GERAL).includes('liberacao-gradual'))
})

// Destaque do menu: a rota de maior prefixo de segmento fica ativa; a irmã mais curta não acende junto.
const TODAS_AS_ROTAS = ITENS.map(i => i.href)
test('destaque: /admin/motochefe marca só Lojas MotoChefe, não a Chave da API', () => {
  assert.equal(rotaAtivaDoMenu('/admin/motochefe', TODAS_AS_ROTAS), '/admin/motochefe')
})
test('destaque: /admin/motochefe/chave marca só a Chave da API, não as Lojas MotoChefe', () => {
  assert.equal(rotaAtivaDoMenu('/admin/motochefe/chave', TODAS_AS_ROTAS), '/admin/motochefe/chave')
})
test('destaque: subrota de detalhe continua marcando o item pai', () => {
  assert.equal(rotaAtivaDoMenu('/estoque/abc123', TODAS_AS_ROTAS), '/estoque')
  assert.equal(rotaAtivaDoMenu('/caixa/novo', TODAS_AS_ROTAS), '/caixa')
})
test('destaque: prefixo sem barra não conta (/caixa-xyz não acende /caixa)', () => {
  assert.equal(rotaAtivaDoMenu('/caixa-xyz', TODAS_AS_ROTAS), null)
})
test('destaque: cada item do menu acende só a si mesmo (inclui o par Lojas x Chave e os demais pares de prefixo)', () => {
  for (const item of ITENS) assert.equal(rotaAtivaDoMenu(item.href, TODAS_AS_ROTAS), item.href, item.id)
})

// Liberação gradual (ADR-0022): nenhum item real do menu usa ainda. O item fictício entra em ITENS só enquanto o teste
// roda, para provar o ramo `liberacao` de `visivel` sem mudar a produção.
const ITEM_FICTICIO: ItemNav = {
  id: 'tela-ficticia', href: '/tela-ficticia', label: 'Tela fictícia', icon: ITENS[0].icon, categoria: 'gestao',
  papeis: ['admin_geral', 'admin_socio', 'aux_adm'], regraPropria: true, soPeloPapel: true, liberacao: CHAVE_DOS_TESTES,
}
function comItemFicticio(corpo: () => void) {
  ITENS.push(ITEM_FICTICIO)
  try { corpo() } finally { ITENS.splice(ITENS.indexOf(ITEM_FICTICIO), 1) }
}
const LIGADA = { [ITEM_FICTICIO.id]: true }
const DESLIGADA = { [ITEM_FICTICIO.id]: false }

test('liberação desligada: o item some do menu e dos hubs, para todo papel, inclusive admin_geral', () => comItemFicticio(() => {
  for (const u of [ADMIN_GERAL, SOCIO, AUX, VENDEDOR, MECANICO, MOTORISTA]) {
    assert.equal(itensDoMenu(u, DESLIGADA).some(i => i.id === ITEM_FICTICIO.id), false, u.papel)
    assert.equal(itensDoMenu(u, SEM_REGRA_PROPRIA).some(i => i.id === ITEM_FICTICIO.id), false, u.papel)
  }
}))

test('liberação ligada: o item aparece no hub Gestão só para admin_geral, admin_socio e aux_adm', () => comItemFicticio(() => {
  for (const u of [ADMIN_GERAL, SOCIO, AUX]) {
    const item = itensDoMenu(u, LIGADA).find(i => i.id === ITEM_FICTICIO.id)
    assert.equal(item?.categoria, 'gestao', u.papel)
  }
  for (const u of [VENDEDOR, MECANICO, MOTORISTA]) {
    assert.equal(itensDoMenu(u, LIGADA).some(i => i.id === ITEM_FICTICIO.id), false, u.papel)
  }
}))

test('liberação ligada não abre a rota para quem o papel não deixa; desligada não abre para ninguém', () => comItemFicticio(() => {
  assert.equal(podeAcessar(AUX, ITEM_FICTICIO.href, LIGADA), true)
  assert.equal(podeAcessar(VENDEDOR, ITEM_FICTICIO.href, LIGADA), false)
  assert.equal(podeAcessar(ADMIN_GERAL, ITEM_FICTICIO.href, DESLIGADA), false)
}))

test('item com liberação segue só o papel: outro papel não o recebe por módulo extra', () => comItemFicticio(() => {
  const comExtra: UsuarioNav = { papel: 'vendedor', modulosExtras: [ITEM_FICTICIO.id] }
  assert.equal(itensDoMenu(comExtra, LIGADA).some(i => i.id === ITEM_FICTICIO.id), false)
  assert.equal(podeAcessar(comExtra, ITEM_FICTICIO.href, LIGADA), false)
}))

// Opção do grupo (#443): a regra vem do grupo ativo, e o papel continua valendo (admin_geral e admin_socio).
const REGRA_DEFINIR_LIGADA = { 'definir-metas-individuais': true }
const REGRA_DEFINIR_DESLIGADA = { 'definir-metas-individuais': false }
const DEFINIR_METAS = (u: UsuarioNav, regras: Record<string, boolean>) =>
  itensVisiveis(u, regras).some(i => i.id === 'definir-metas-individuais')

test('definir metas individuais: no hub Gestão, só admin_geral e admin_socio com a opção do grupo ligada', () => {
  const item = ITENS.find(i => i.id === 'definir-metas-individuais')
  assert.ok(item, 'o item existe na tabela')
  assert.equal(item.categoria, 'gestao')
  assert.equal(item.href, '/admin/metas/individuais')
  assert.equal(DEFINIR_METAS(ADMIN_GERAL, REGRA_DEFINIR_LIGADA), true)
  assert.equal(DEFINIR_METAS(SOCIO, REGRA_DEFINIR_LIGADA), true)
  for (const u of [AUX, VENDEDOR, MECANICO]) assert.equal(DEFINIR_METAS(u, REGRA_DEFINIR_LIGADA), false, u.papel)
})

test('definir metas individuais: grupo com a opção desligada (ou sem regra) não mostra o item a ninguém', () => {
  for (const u of [ADMIN_GERAL, SOCIO, AUX]) {
    assert.equal(DEFINIR_METAS(u, REGRA_DEFINIR_DESLIGADA), false, u.papel)
    assert.equal(DEFINIR_METAS(u, SEM_REGRA_PROPRIA), false, u.papel)
  }
})

test('o item de /admin/metas-individuais tem o rótulo "Metas e comissão", diferente do "Metas individuais" de #443', () => {
  const item = ITENS.find(i => i.id === 'metas-individuais')
  assert.equal(item?.href, '/admin/metas-individuais')
  assert.equal(item?.label, 'Metas e comissão')
  assert.notEqual(item?.label, 'Metas individuais')
})

const PENDENCIAS_LIGADA = { 'pendencias-checklist': true }
const PENDENCIAS_DESLIGADA = { 'pendencias-checklist': false }

test('Pendências de checklist: admin e aux_adm veem o item com a liberação ligada', () => {
  for (const usuario of [ADMIN_GERAL, SOCIO, AUX]) {
    assert.ok(ids(usuario, PENDENCIAS_LIGADA).includes('pendencias-checklist'), usuario.papel)
  }
})

test('Pendências de checklist: vendedor e mecânico não veem o item, nem com a liberação ligada', () => {
  for (const usuario of [VENDEDOR, MECANICO]) {
    assert.equal(ids(usuario, PENDENCIAS_LIGADA).includes('pendencias-checklist'), false, usuario.papel)
  }
})

test('Pendências de checklist: com a liberação desligada ninguém vê o item', () => {
  for (const usuario of [ADMIN_GERAL, SOCIO, AUX]) {
    assert.equal(ids(usuario, PENDENCIAS_DESLIGADA).includes('pendencias-checklist'), false, usuario.papel)
  }
})

test('Pendências de checklist: o item governa pela chave de liberação e fica fora do seletor por pessoa', () => {
  const item = ITENS.find(i => i.id === 'pendencias-checklist')
  assert.ok(item, 'o item deveria estar na navegação')
  assert.equal(item.liberacao, 'pendencias_checklist')
  assert.equal(item.regraPropria, true)
  assert.equal(item.href, '/pendencias-checklist')
})

// CD (#631, D3): quem tem o CD como loja no cadastro e não é de ADMINS só vê e só abre as telas do CD. A lista só tira: cada
// tela continua dependendo do papel. As listas esperadas abaixo estão escritas à mão, de propósito.
const noCd = (u: UsuarioNav): UsuarioNav => ({ ...u, lojaTipo: 'cd' })
const PRESOS_A_LOJA = [AUX, VENDEDOR, MECANICO, MOTORISTA]

test('no CD, aux_adm, vendedor, mecânico, motorista e cargo veem só as telas do CD que o papel dá (C15)', () => {
  assert.deepEqual(ids(noCd(AUX)), ['calendario', 'dashboard', 'meus-documentos', 'montagens', 'showroom', 'transferencias'])
  assert.deepEqual(ids(noCd(VENDEDOR)), ['calendario', 'dashboard', 'meus-documentos', 'showroom', 'transferencias'])
  assert.deepEqual(ids(noCd(MECANICO)), ['calendario', 'dashboard', 'meus-documentos'])
  assert.deepEqual(ids(noCd(MOTORISTA)), ['calendario', 'dashboard', 'meus-documentos'])
  assert.deepEqual(ids(noCd({ papel: 'cargo' })), ['calendario', 'dashboard', 'meus-documentos'])
})

test('no CD, o menu, os hubs, a rota e acessaModulo recusam o que está fora da lista (C15)', () => {
  for (const u of PRESOS_A_LOJA.map(noCd)) {
    for (const href of ['/caixa', '/vendas']) assert.equal(podeAcessar(u, href, SEM_REGRA_PROPRIA), false, `${u.papel} ${href}`)
    assert.equal(acessaModulo(u, 'caixa'), false, u.papel)
    assert.equal(acessaModulo(u, 'vendas'), false, u.papel)
  }
  const aux = noCd(AUX)
  assert.ok(acessaModulo(AUX, 'clientes') && !acessaModulo(aux, 'clientes'), 'o aux_adm de loja comum abre Clientes; no CD não')
  assert.ok(acessaModulo(aux, 'montagens'), 'o que a lista dá segue pelo papel')
  // Os hubs agrupam por categoria: só as do que sobra (Estoque, Gestão, Oficina), nenhuma de Comercial ou Financeiro.
  assert.deepEqual(itensDoMenu(aux, SEM_REGRA_PROPRIA).map(i => i.categoria).filter(c => c !== null).sort(), ['estoque', 'estoque', 'gestao', 'oficina'])
})

test('no CD, liberação individual e papel extra não abrem tela fora da lista; dentro dela valem (C15)', () => {
  const liberado = noCd({ papel: 'vendedor', modulosExtras: ['caixa', 'marketing', 'clientes'] })
  assert.deepEqual(ids(liberado), ['calendario', 'dashboard', 'meus-documentos', 'showroom', 'transferencias'])
  assert.equal(podeAcessar(liberado, '/caixa', SEM_REGRA_PROPRIA), false)
  assert.equal(acessaModulo(liberado, 'marketing'), false)

  // O papel extra dá Montagens (dentro da lista) e não dá Caixa, Vendas nem Clientes (fora dela).
  const comPapelExtra = noCd({ papel: 'vendedor', papeisExtras: ['aux_adm'] })
  assert.deepEqual(ids(comPapelExtra), ['calendario', 'dashboard', 'meus-documentos', 'montagens', 'showroom', 'transferencias'])

  const comEntrada = noCd({ papel: 'aux_adm', modulosExtras: ['entrada'] })
  assert.deepEqual(ids(comEntrada), ['calendario', 'dashboard', 'entrada', 'meus-documentos', 'montagens', 'showroom', 'transferencias'])
  assert.ok(podeAcessar(comEntrada, '/entrada', SEM_REGRA_PROPRIA) && acessaModulo(comEntrada, 'entrada'), 'Entrada liberada abre')
  assert.equal(acessaModulo(noCd(AUX), 'entrada'), false, 'sem a liberação, não')
})

test('no CD, o bloqueio individual continua ganhando, até da liberação de uma tela do CD (C15)', () => {
  assert.ok(!ids(noCd({ papel: 'aux_adm', modulosBloqueados: ['showroom'] })).includes('showroom'))
  const entradaLiberadaEBloqueada = noCd({ papel: 'aux_adm', modulosExtras: ['entrada'], modulosBloqueados: ['entrada'] })
  assert.ok(!ids(entradaLiberadaEBloqueada).includes('entrada'))
  assert.equal(podeAcessar(noCd({ papel: 'aux_adm', modulosBloqueados: ['transferencias'] }), '/transferencias', SEM_REGRA_PROPRIA), false)
})

test('admin_socio e admin_geral com o CD como loja veem e abrem o mesmo que sem ele (C16)', () => {
  for (const u of [ADMIN_GERAL, SOCIO]) {
    assert.deepEqual(ids(noCd(u)), ids(u), u.papel)
    for (const href of ['/caixa', '/vendas', '/admin/dre', '/clientes']) assert.equal(podeAcessar(noCd(u), href, SEM_REGRA_PROPRIA), true, `${u.papel} ${href}`)
  }
})

test('lojaTipo de loja comum, nulo ou ausente não muda o menu de nenhum papel (C19)', () => {
  for (const u of [ADMIN_GERAL, SOCIO, AUX, VENDEDOR, MECANICO, MOTORISTA, { papel: 'cargo' }]) {
    for (const lojaTipo of ['loja', null, undefined]) {
      assert.deepEqual(ids({ ...u, lojaTipo }), ids(u), `${u.papel} com lojaTipo ${String(lojaTipo)}`)
    }
  }
  assert.ok(podeAcessar({ ...AUX, lojaTipo: 'loja' }, '/caixa', SEM_REGRA_PROPRIA) && podeAcessar({ ...VENDEDOR, lojaTipo: null }, '/vendas', SEM_REGRA_PROPRIA))
})

test('no CD, Pendências de checklist e Metas individuais somem mesmo com a regra do grupo ligada', () => {
  const ligadas = { 'pendencias-checklist': true, 'definir-metas-individuais': true }
  // Fora do CD o mesmo usuário os vê; o papel extra de sócio é só para o aux_adm alcançar as Metas individuais, que são de ADMINS.
  const comPapelDeSocio: UsuarioNav = { papel: 'aux_adm', papeisExtras: ['admin_socio'] }
  assert.ok(ids(comPapelDeSocio, ligadas).includes('pendencias-checklist') && ids(comPapelDeSocio, ligadas).includes('definir-metas-individuais'))
  assert.equal(ids(noCd(AUX), ligadas).includes('pendencias-checklist'), false)
  assert.equal(ids(noCd(comPapelDeSocio), ligadas).includes('definir-metas-individuais'), false)
  assert.equal(podeAcessar(noCd(AUX), '/pendencias-checklist', ligadas), false)
})

test('todo id da lista do CD existe em ITENS e não se repete', () => {
  const existentes = new Set(ITENS.map(i => i.id))
  for (const id of ITENS_DO_CD) assert.ok(existentes.has(id), `${id} não existe em ITENS`)
  assert.equal(new Set(ITENS_DO_CD).size, ITENS_DO_CD.length)
})
