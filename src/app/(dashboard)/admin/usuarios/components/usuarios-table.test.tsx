// Tela de usuários e diálogo de cargos (#616, #617): cargos só para quem gerencia cargos.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()
after(desmontar)

const nada = async () => ({ ok: true })
// O que o editar manda à action: é o que o servidor lê para manter, atribuir ou tirar o cargo.
const editadas: { id: string; dados: Record<string, unknown> }[] = []
const editar = async (id: string, dados: Record<string, unknown>) => { editadas.push({ id, dados }); return { ok: true } }
const chamadas: string[] = []
const alternar = async (_id: string, ativo: boolean) => { chamadas.push(ativo ? 'reativar' : 'desativar'); return { ok: true } }
// Permissão de NF de saída (#533): o teste escolhe a resposta e pode segurar o envio para olhar o checkbox desabilitado.
const concedidas: { id: string; ligado: boolean }[] = []
let respostaNf: Promise<{ ok: true } | { ok: false; erro: string }> = Promise.resolve({ ok: true })
// Falha da chamada (rede ou servidor): a action lança em vez de devolver { ok: false }.
let erroNf: unknown = null
const concederNf = async (id: string, ligado: boolean) => { concedidas.push({ id, ligado }); if (erroNf) throw erroNf; return respostaNf }
const excluir = async () => { chamadas.push('excluir'); return { ok: true } }
const criadas: unknown[] = []
// Segura a resposta do envio para o teste olhar o diálogo enquanto ele está enviando.
let segurarEnvio: Promise<void> = Promise.resolve()
const criarCargo = async (dados: unknown) => { criadas.push(dados); await segurarEnvio; return { ok: true } }
mock.module('../actions', { namedExports: { criarUsuarioAction: nada, editarUsuarioAction: editar, excluirUsuarioAction: excluir, alternarAtivoUsuarioAction: alternar, concederNfSaidaAction: concederNf } })
mock.module('../cargos-actions', { namedExports: { criarCargoAction: criarCargo, editarCargoAction: nada, apagarCargoAction: nada } })

// Cada teste desmonta o que montou: teste que falha no meio não suja o seguinte.
const raizes: { unmount(): void }[] = []
afterEach(async () => {
  const { act } = await import('react')
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  erroNf = null
  respostaNf = Promise.resolve({ ok: true })
})

const gestor = (papel: string) => ({ id: 'g', papel, gruposVisiveis: [], gruposAprovacao: [], itensLiberaveis: [], aprovaPagamentoSensivel: false })
const cargoGerente = { id: 'c1', nome: 'Gerente', papelBase: 'aux_adm', contaId: 'A' }
const cargoCaixa = { id: 'c2', nome: 'Caixa', papelBase: 'aux_adm', contaId: 'A' }
const base = { id: 'u', email: 'u@exemplo.com', papeisExtras: [], lojaId: null, lojaNome: 'Loja Centro', conecta: null, gruposAprovacao: [],
  aprovaPagamentoSensivel: false, categorizaDespesaBanco: false, gruposAcesso: [], grupoDaLojaId: null, ativo: true, modulosExtras: [], modulosBloqueados: [], contaId: 'A' }
const marina = { ...base, id: 'u1', nome: 'Marina Costa', papel: 'cargo', cargoId: 'c1' }
const bruno = { ...base, id: 'u2', nome: 'Bruno Alves', papel: 'vendedor', cargoId: null }

type Opcoes = { gestor?: object; grupos?: object[]; lojas?: object[]; cargos?: object[] }

async function montar(papel: string, usuarios: object[] = [], opcoes: Opcoes = {}) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { UsuariosTable } = await import('./usuarios-table')
  const { limitesDaTela } = await import('@/lib/gestao-usuarios')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const raiz = createRoot(container)
  raizes.push(raiz)
  await act(async () => {
    raiz.render(React.createElement(UsuariosTable, {
      usuarios: usuarios as never, lojas: (opcoes.lojas ?? []) as never, grupos: (opcoes.grupos ?? []) as never, limites: limitesDaTela({ ...gestor(papel), ...opcoes.gestor }),
      cargos: (opcoes.cargos ?? [cargoGerente, cargoCaixa]) as never, contaAtiva: 'A', liberaveis: null, liberadosPorUsuario: {},
    }))
  })
  return container
}
const botao = (texto: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)
async function clicar(el: Element | null | undefined) { const { act } = await import('react'); assert.ok(el); await act(async () => { (el as HTMLElement).click() }) }

test('botão Cargos só para o admin_geral; sócio não o vê (#616)', async () => {
  await montar('admin_socio')
  assert.ok(!botao('Cargos'), 'sócio')
  document.body.innerHTML = ''
  await montar('admin_geral')
  assert.ok(botao('Cargos'), 'admin_geral')
})

test('sócio com a permissão de cargos vê o botão Cargos (#617)', async () => {
  await montar('admin_socio', [], { gestor: { podeCargos: true } })
  assert.ok(botao('Cargos'))
})

const abaModulos = () => [...document.querySelectorAll('[role=tab]')].find(t => t.textContent?.trim() === 'Módulos')
const caixaDe = (rotulo: string) => [...document.querySelectorAll('label')].find(l => l.textContent?.includes(rotulo))?.querySelector('input')
const adminRede = { ...base, id: 'u3', nome: 'Usuário Rede', papel: 'admin_rede', cargoId: null }

test('o admin_geral oferece Gerenciar cargos a sócio e a admin de rede, e a liga no payload (#617)', async () => {
  await montar('admin_geral', [adminRede])
  const dados = await salvarEdicaoDe('Usuário Rede', async () => {
    await clicar(abaModulos())
    await clicar(caixaDe('Gerenciar cargos'))
  })
  assert.deepEqual(dados.modulosExtras, ['cargos'])
})

const socioAlvo = { ...base, id: 'u6', nome: 'Usuário Sócio', papel: 'admin_socio', cargoId: null }
const socioComPermissao = { ...socioAlvo, id: 'u7', nome: 'Usuário Sócio Liberado', modulosExtras: ['cargos'] }
// Mesmo com 'cargos' entre as telas que o gestor vê, a tela não o oferece: só o admin_geral liga.
const gestorSocio = { itensLiberaveis: ['vendas', 'entrada', 'cargos'] }

test('o sócio não vê a caixa Gerenciar cargos de um sócio que não a tem (#617)', async () => {
  await montar('admin_socio', [socioAlvo], { gestor: gestorSocio })
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Usuário Sócio')))
  await clicar(abaModulos())
  assert.ok(!caixaDe('Gerenciar cargos'))
})

test('o sócio vê a caixa de quem já tem a permissão, marcada e travada (#617)', async () => {
  await montar('admin_socio', [socioComPermissao], { gestor: gestorSocio })
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Usuário Sócio Liberado')))
  await clicar(abaModulos())
  assert.equal(caixaDe('Gerenciar cargos')?.checked, true)
  assert.equal(caixaDe('Gerenciar cargos')?.disabled, true, 'sócio não desliga')
})

test('o admin_geral liga e desliga a caixa Gerenciar cargos (#617)', async () => {
  await montar('admin_geral', [socioComPermissao])
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Usuário Sócio Liberado')))
  await clicar(abaModulos())
  assert.equal(caixaDe('Gerenciar cargos')?.disabled, false)
})

const gruposDoCargo = [{ id: 'gA', nome: 'Grupo A', contaId: 'A' }, { id: 'gB', nome: 'Grupo B', contaId: 'A' }]
const lojasDoCargo = [{ id: 'l1', nome: 'Loja Centro', grupoId: 'gA' }]
const cargoSocio = { id: 'c3', nome: 'Cargo Sócio', papelBase: 'admin_socio', contaId: 'A' }
const usuarioComCargo = { ...base, id: 'u4', nome: 'Gerente A', papel: 'cargo', cargoId: 'c3', lojaId: 'l1', grupoDaLojaId: 'gA' }
const abas = () => [...document.querySelectorAll('[role=tab]')].map(t => t.textContent?.trim())
const aba = (nome: string) => [...document.querySelectorAll('[role=tab]')].find(t => t.textContent?.trim() === nome)
async function escolherCargo(id: string) {
  const { act } = await import('react')
  const select = document.getElementById('cargo-usuario') as HTMLSelectElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, id)
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
}

test('cargo com base Admin Sócio manda no payload a aprovação, a transferência e os grupos de acesso (#617)', async () => {
  await montar('admin_geral', [usuarioComCargo], { grupos: gruposDoCargo, lojas: lojasDoCargo, cargos: [cargoSocio, cargoGerente] })
  const dados = await salvarEdicaoDe('Gerente A', async () => {
    assert.ok(abas().includes('Aprovação'), 'aprovação aparece para cargo base Admin Sócio')
    await clicar(aba('Acesso'))
    await clicar(caixaDe('Grupo B'))
    await clicar(aba('Aprovação'))
    await clicar(caixaDe('Grupo B'))
    await clicar(caixaDe('Aprova transferência bancária'))
  })
  assert.deepEqual(dados.gruposAcesso, ['gB'])
  assert.deepEqual(dados.gruposAprovacao, ['gB'])
  assert.equal(dados.aprovaPagamentoSensivel, true)
  assert.equal(dados.cargoId, 'c3')
})

test('cargo com base Aux. Administrativo não mostra a aprovação e manda as listas vazias, mesmo se o usuário as tinha (#617)', async () => {
  const antigo = { ...usuarioComCargo, id: 'u5', nome: 'Gerente B', cargoId: 'c1', gruposAprovacao: ['gA'], gruposAcesso: ['gB'], aprovaPagamentoSensivel: true }
  await montar('admin_geral', [antigo], { grupos: gruposDoCargo, lojas: lojasDoCargo, cargos: [cargoSocio, cargoGerente] })
  const dados = await salvarEdicaoDe('Gerente B', async () => assert.ok(!abas().includes('Aprovação')))
  assert.deepEqual([dados.gruposAprovacao, dados.gruposAcesso, dados.aprovaPagamentoSensivel], [[], [], false])
})

test('trocar o cargo de base Admin Sócio para Aux. Administrativo zera as duas listas e a transferência (#617)', async () => {
  const comListas = { ...usuarioComCargo, gruposAprovacao: ['gA'], gruposAcesso: ['gB'], aprovaPagamentoSensivel: true }
  await montar('admin_geral', [comListas], { grupos: gruposDoCargo, lojas: lojasDoCargo, cargos: [cargoSocio, cargoGerente] })
  const dados = await salvarEdicaoDe('Gerente A', async () => {
    await clicar(aba('Dados'))
    await escolherCargo('c1')
    assert.ok(!abas().includes('Aprovação'))
  })
  assert.deepEqual([dados.gruposAprovacao, dados.gruposAcesso, dados.aprovaPagamentoSensivel, dados.cargoId], [[], [], false, 'c1'])
})

// Causa do "esbarra ao editar a si mesmo" (#616): sem as abas, o formulário do cargo Sócio mandava as
// listas vazias, e salvar a si mesmo apagava a aprovação e o acesso. A recusa de "trocar o próprio
// papel" não tem causa: o servidor compara cargo com cargo.
test('quem tem cargo com base Admin Sócio edita a si mesmo e mantém aprovação, transferência e grupos de acesso (#617)', async () => {
  const eu = { ...usuarioComCargo, id: 'g', gruposAprovacao: ['gA'], gruposAcesso: ['gB'], aprovaPagamentoSensivel: true }
  await montar('admin_socio', [eu], { grupos: gruposDoCargo, lojas: lojasDoCargo, cargos: [cargoSocio], gestor: { id: 'g', aprovaPagamentoSensivel: true, gruposAprovacao: ['gA'] } })
  const dados = await salvarEdicaoDe('Gerente A')
  assert.deepEqual([dados.gruposAprovacao, dados.gruposAcesso, dados.aprovaPagamentoSensivel, dados.papel], [['gA'], ['gB'], true, 'cargo'])
})

test('diálogo de cargos: a escolha da base mostra o que cada base faz e grava nome e base (#616)', async () => {
  await montar('admin_geral', [marina])
  await clicar(botao('Cargos'))
  // Lista: nome, base e número de usuários.
  assert.ok(document.body.textContent?.includes('Base Aux. Administrativo, 1 usuário'))
  await clicar(botao('Novo cargo'))
  const linha = (rotulo: string) => [...document.querySelectorAll('[role=dialog] tbody tr')].find(tr => tr.querySelector('label')?.textContent?.trim() === rotulo)
  assert.equal(document.querySelectorAll('[role=dialog] tbody tr').length, 5, 'uma linha por base')
  assert.ok(linha('Aux. Administrativo')?.textContent?.includes('sem NF; NF do MOVA devolvida, se liberado'), 'aux_adm cancela só venda sem NF, ou com a NF do MOVA devolvida se liberado')
  assert.equal(linha('Vendedor')?.textContent?.match(/não/g)?.length, 4, 'vendedor não faz nenhuma das quatro')
  assert.ok(document.body.textContent?.includes('Escolha uma base'))
  assert.ok(document.body.textContent?.includes('Aprovar venda vale só nos grupos marcados'), 'aprovar depende dos grupos de aprovação do cadastro')

  const { act } = await import('react')
  await clicar(botao('Criar cargo'))
  assert.deepEqual(criadas, [], 'sem nome e sem base, nada é enviado')

  const nome = document.getElementById('nome-cargo') as HTMLInputElement
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    set.call(nome, 'Gerente_admin'); nome.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await clicar(linha('Admin Sócio')?.querySelector('input'))
  const { oQueABaseFaz } = await import('@/lib/base-do-cargo')
  assert.ok(document.body.textContent?.includes(`Telas: as ${oQueABaseFaz('admin_socio').telas.length} telas do papel Admin Sócio.`), 'resumo das telas da base escolhida')
  await clicar(botao('Criar cargo'))
  assert.deepEqual(criadas, [{ nome: 'Gerente_admin', papelBase: 'admin_socio' }])
})

test('enquanto o cargo é enviado, nome e rádios ficam travados; as colunas têm cabeçalho (#616)', async () => {
  await montar('admin_geral', [marina])
  await clicar(botao('Cargos'))
  await clicar(botao('Novo cargo'))
  const { act } = await import('react')
  const nome = document.getElementById('nome-cargo') as HTMLInputElement
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    set.call(nome, 'Gerente_admin'); nome.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.equal(document.querySelectorAll('[role=dialog] thead th[scope=col]').length, 5, 'Base e as 4 colunas')
  const radios = () => [...document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=radio]')]
  await clicar(radios()[1])
  let liberar!: () => void
  segurarEnvio = new Promise<void>(r => { liberar = r })
  await clicar(botao('Criar cargo'))
  assert.equal(nome.disabled, true, 'nome travado')
  assert.ok(radios().every(r => r.disabled), 'rádios travados')
  await act(async () => { liberar() })
  segurarEnvio = Promise.resolve()
})

async function salvarEdicaoDe(nome: string, antes?: () => Promise<void>) {
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes(nome)))
  await antes?.()
  editadas.length = 0
  await clicar(botao('Salvar'))
  assert.equal(editadas.length, 1)
  return editadas[0].dados
}

test('editar usuário manda o cargo que ele tem, para o servidor mantê-lo (#616)', async () => {
  await montar('admin_socio', [marina])
  assert.equal((await salvarEdicaoDe('Marina Costa')).cargoId, 'c1')
})

test('editar usuário manda o cargo novo escolhido; papel fixo manda cargoId nulo (#616)', async () => {
  const { act } = await import('react')
  await montar('admin_geral', [marina, bruno])
  const novo = await salvarEdicaoDe('Marina Costa', async () => {
    const select = document.getElementById('cargo-usuario') as HTMLSelectElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, 'c2')
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  })
  assert.equal(novo.cargoId, 'c2')
  assert.equal((await salvarEdicaoDe('Bruno Alves')).cargoId, null)
})

test('só a tabela de bases rola na horizontal: o fieldset pode encolher abaixo da largura da tabela (#616)', async () => {
  await montar('admin_geral', [marina])
  await clicar(botao('Cargos'))
  await clicar(botao('Novo cargo'))
  const campos = document.querySelector('[role=dialog] fieldset')
  const rolagem = campos?.querySelector('.overflow-x-auto')
  assert.ok(rolagem?.querySelector('table'), 'a tabela está dentro do que rola')
  // O JSDOM não tem layout: o fieldset nasce com largura mínima igual à do conteúdo, e só
  // `min-w-0` deixa o contêiner de rolagem encolher (falha vista a 360 px na Etapa 6).
  assert.ok(campos?.classList.contains('min-w-0'))
})

test('lista de usuários: cargo com base Admin Sócio mostra onde aprova; base Aux. Administrativo, não (#617)', async () => {
  const gerenteAdmin = { id: 'c3', nome: 'Cargo Sócio', papelBase: 'admin_socio', contaId: 'A' }
  const sociaDoCargo = { ...base, id: 'u4', nome: 'Usuário Cargo Sócio', papel: 'cargo', cargoId: 'c3', grupoDaLojaId: 'gA' }
  const container = await montar('admin_geral', [sociaDoCargo, marina], { cargos: [gerenteAdmin, cargoGerente] })
  const linhas = [...container.querySelectorAll('tbody tr')]
  const da = (nome: string) => linhas.find(l => l.textContent?.includes(nome))?.textContent ?? ''
  assert.ok(da('Usuário Cargo Sócio').includes('1 grupo'))
  assert.ok(da('Marina Costa').includes('Não aprova'))
})

test('lista de usuários: quem tem cargo mostra o cargo e a base; papel fixo, não (#616)', async () => {
  const container = await montar('admin_geral', [marina, bruno])
  assert.ok(container.textContent?.includes('Cargo da Conta, base Aux. Administrativo'))
  assert.equal(container.textContent?.match(/Cargo da Conta, base/g)?.length, 2, 'uma vez na tabela e outra na lista do celular')
  assert.ok(container.textContent?.includes('Gerente'))
})

// Bot de revisão do #558: o painel guardava o usuário antigo; o segundo clique repetia a ação.
test('painel (#558): desativar e depois reativar alterna de verdade; excluir fecha o painel', async () => {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { UsuariosTable } = await import('./usuarios-table')
  const { limitesDaTela } = await import('@/lib/gestao-usuarios')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const limites = limitesDaTela({ id: 'geral', papel: 'admin_geral', gruposVisiveis: [], gruposAprovacao: [], itensLiberaveis: [], aprovaPagamentoSensivel: false })
  const usuario = { id: 'u1', nome: 'Helena Prado', email: 'helena@exemplo.com', papel: 'vendedor', papeisExtras: [], lojaId: null, lojaNome: 'Loja Centro', conecta: null,
    gruposAprovacao: [], aprovaPagamentoSensivel: false, categorizaDespesaBanco: false, gruposAcesso: [], grupoDaLojaId: null, ativo: true, modulosExtras: [], modulosBloqueados: [], cargoId: null, contaId: 'A', emiteNfSaida: false, nfSaidaLiberada: false }
  await act(async () => {
    createRoot(container).render(React.createElement(UsuariosTable, {
      usuarios: [usuario], lojas: [], grupos: [], limites, cargos: [], contaAtiva: 'A', liberaveis: null, liberadosPorUsuario: {},
    }))
  })
  const botao = (texto: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)
  const clicar = async (el: Element | undefined) => { assert.ok(el); await act(async () => { (el as HTMLElement).click() }) }
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes('Helena Prado')))
  chamadas.length = 0
  await clicar(botao('Desativar'))
  await clicar(botao('Reativar'))
  assert.deepEqual(chamadas, ['desativar', 'reativar'])
  await clicar(botao('Excluir'))
  const confirmar = [...document.querySelectorAll('[role=dialog] button')].filter(b => b.textContent?.trim() === 'Excluir').pop()
  await clicar(confirmar)
  assert.equal(chamadas.at(-1), 'excluir')
  assert.ok(![...document.querySelectorAll('h2')].some(h => h.textContent?.includes('Helena Prado')), 'o painel fechou')
})

// ─── Categoriza saídas do banco (#149) ─────────────────────────────────────────
const socioCategoriza = { ...socioAlvo, id: 'u8', nome: 'Sócio Que Categoriza', categorizaDespesaBanco: true }
const abaAprovacao = () => [...document.querySelectorAll('[role=tab]')].find(t => t.textContent?.trim() === 'Aprovação')
const abrirFicha = async (nome: string) => clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes(nome)))

test('admin_geral vê a caixa Categoriza saídas do banco livre na aba Aprovação do sócio e o salvar manda o valor (#149)', async () => {
  await montar('admin_geral', [socioCategoriza])
  await abrirFicha('Sócio Que Categoriza')
  await clicar(abaAprovacao())
  assert.equal(caixaDe('Categoriza saídas do banco')?.checked, true)
  assert.equal(caixaDe('Categoriza saídas do banco')?.disabled, false)
  editadas.length = 0
  await clicar(botao('Salvar'))
  assert.equal(editadas.at(-1)?.dados.categorizaDespesaBanco, true, 'salvar sem mexer na caixa manda a marca que ele tem')
})

test('sócio vê a caixa Categoriza saídas do banco travada (#149)', async () => {
  await montar('admin_socio', [socioCategoriza], { gestor: gestorSocio })
  await abrirFicha('Sócio Que Categoriza')
  await clicar(abaAprovacao())
  assert.equal(caixaDe('Categoriza saídas do banco')?.checked, true)
  assert.equal(caixaDe('Categoriza saídas do banco')?.disabled, true)
})

test('a caixa Categoriza saídas do banco não aparece para quem não é sócio, mesmo com a aba Aprovação (#149)', async () => {
  await montar('admin_geral', [{ ...base, id: 'u9', nome: 'Outro Admin Geral', papel: 'admin_geral', cargoId: null }])
  await abrirFicha('Outro Admin Geral')
  await clicar(abaAprovacao())
  assert.ok(caixaDe('Aprova transferência bancária'), 'a aba Aprovação abriu')
  assert.ok(!caixaDe('Categoriza saídas do banco'))
})

test('a caixa Categoriza saídas do banco aparece para cargo com base Admin Sócio e para admin de rede (#149)', async () => {
  const cargoSocioCaixa = { id: 'c9', nome: 'Gerente Sócio', papelBase: 'admin_socio', contaId: 'A' }
  await montar('admin_geral', [{ ...base, id: 'u10', nome: 'Gerente Com Cargo', papel: 'cargo', cargoId: 'c9' }], { cargos: [cargoSocioCaixa] })
  await abrirFicha('Gerente Com Cargo')
  await clicar(abaAprovacao())
  assert.ok(caixaDe('Categoriza saídas do banco'))
  const { act } = await import('react')
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  await montar('admin_geral', [{ ...base, id: 'u11', nome: 'Rede Da Conta', papel: 'admin_rede', cargoId: null }])
  await abrirFicha('Rede Da Conta')
  await clicar(abaAprovacao())
  assert.ok(caixaDe('Categoriza saídas do banco'))
})

// ─── NF de saída pelo vendedor (#533, ADR-0024) ────────────────────────────────
const vendedorLiberado = { ...base, id: 'v1', nome: 'Ana Vendas', papel: 'vendedor', lojaId: 'l1', cargoId: null, nfSaidaLiberada: true, emiteNfSaida: false }
const checkboxNf = () => caixaDe('Pode emitir a NF de saída') ?? null
const abrirVendedor = async (nome: string) => clicar([...document.querySelectorAll('button')].find(b => b.textContent?.includes(nome)))

test('controle de NF de saída aparece para vendedor de grupo liberado (#533)', async () => {
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  assert.ok(checkboxNf(), 'o controle aparece')
  assert.equal(checkboxNf()?.checked, false)
})

test('controle de NF de saída some quando o grupo da loja não está liberado (#533)', async () => {
  await montar('admin_geral', [{ ...vendedorLiberado, nfSaidaLiberada: false }])
  await abrirVendedor('Ana Vendas')
  assert.equal(checkboxNf(), null)
})

const campoFuncao = () => [...document.querySelectorAll('label')].find(l => l.textContent?.trim() === 'Função')?.parentElement?.querySelector('[data-slot="select-trigger"]')

// Abre o select "Função" e escolhe a opção como no navegador: o pressionar vem antes do clique.
async function escolherFuncao(texto: string) {
  const { act } = await import('react')
  await clicar(campoFuncao())
  await act(async () => { await new Promise(r => setTimeout(r, 30)) })
  const opcao = [...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').trim() === texto)
  assert.ok(opcao, `opção ${texto} não encontrada`)
  await act(async () => { opcao.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true })) })
  await clicar(opcao)
}

test('trocar a função no formulário sem salvar não mostra o controle: vale o papel gravado (#533)', async () => {
  const { rotuloDoPapelGravado } = await import('@/lib/rotulo-do-papel')
  await montar('admin_geral', [{ ...vendedorLiberado, nome: 'Mário Mecânico', papel: 'mecanico' }])
  await abrirVendedor('Mário Mecânico')
  assert.ok(!checkboxNf(), 'mecânico gravado: sem controle, mesmo em grupo liberado')
  await escolherFuncao(rotuloDoPapelGravado('vendedor'))
  assert.ok(campoFuncao()?.textContent?.includes(rotuloDoPapelGravado('vendedor')), 'o select já mostra Vendedor: a troca está no formulário')
  assert.ok(!checkboxNf(), 'vendedor só no formulário, sem salvar: o servidor ainda vê mecânico')
})

test('marcar concede na hora e o checkbox só mostra marcado depois da resposta do servidor (#533)', async () => {
  concedidas.length = 0
  respostaNf = Promise.resolve({ ok: true })
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  await clicar(checkboxNf())
  assert.deepEqual(concedidas, [{ id: 'v1', ligado: true }])
  assert.equal(checkboxNf()?.checked, true)
})

test('recusa do servidor: o checkbox volta ao estado anterior e a frase aparece no diálogo (#533)', async () => {
  concedidas.length = 0
  respostaNf = Promise.resolve({ ok: false, erro: 'Esta função não está disponível' })
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  await clicar(checkboxNf())
  assert.equal(checkboxNf()?.checked, false)
  const aviso = [...document.querySelectorAll('[role=alert]')].map(a => a.textContent).join(' ')
  assert.ok(aviso.includes('Esta função não está disponível'), `aviso na tela: "${aviso}"`)
})

test('enquanto o envio não volta, o checkbox fica desabilitado (#533)', async () => {
  const { act } = await import('react')
  concedidas.length = 0
  let liberar: (r: { ok: true }) => void = () => {}
  respostaNf = new Promise(resolve => { liberar = resolve })
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  await clicar(checkboxNf())
  assert.equal(checkboxNf()?.disabled, true)
  await act(async () => { liberar({ ok: true }) })
  assert.equal(checkboxNf()?.disabled, false)
  assert.equal(checkboxNf()?.checked, true)
})

test('falha de rede ao alterar a NF mostra a frase de falha de rede, sem o texto cru (#533)', async () => {
  erroNf = new TypeError('Failed to fetch')
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  await clicar(checkboxNf())
  const texto = dom.window.document.body.textContent ?? ''
  assert.ok(texto.includes('Não deu para confirmar se salvou. Recarregue a tela para conferir.'), 'frase de falha de rede na tela')
  assert.ok(!texto.includes('Failed to fetch'), 'o texto cru do erro não aparece')
  assert.equal(checkboxNf()?.checked, false, 'sem resposta do servidor, o controle volta ao que estava')
})

test('falha do servidor ao alterar a NF mostra a frase compartilhada de falha, sem o texto cru (#533)', async () => {
  erroNf = new Error('boom interno')
  await montar('admin_geral', [vendedorLiberado])
  await abrirVendedor('Ana Vendas')
  await clicar(checkboxNf())
  const texto = dom.window.document.body.textContent ?? ''
  assert.ok(texto.includes('Não consegui salvar agora. Tente de novo.'), 'frase compartilhada na tela')
  assert.ok(!texto.includes('boom interno'), 'o texto cru do erro não aparece')
})
