// Aba "Grupo e loja" de Admin > Adesões (#704): o texto de cada grupo na lista "Grupo no MOVA" (1 CNPJ mostra o número, 2 ou mais a
// contagem, nenhum "sem CNPJ", inativo só quando é o grupo ligado) e a frase de quem ainda não pode criar a loja. Só as Server Actions
// e o toast são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { AdesaoLinha, GrupoOpcao } from '../actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const naoChamada = async () => { throw new Error('a tela não devia chamar esta action') }
const mocks = [
  mock.module('../actions', {
    namedExports: {
      salvarDadosContratoAction: naoChamada, recusarAdesaoAction: naoChamada, linkCartaoCnpjAction: naoChamada, enviarContratoAction: naoChamada,
      vincularGrupoAction: naoChamada, ligarFichaALojaAction: naoChamada, dadosAtivacaoAction: naoChamada, aplicarCertificadoAction: naoChamada,
      aplicarPortalAction: naoChamada, criarLojaAtivacaoAction: naoChamada, criarUsuariosAtivacaoAction: naoChamada,
    },
  }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {}, warning: () => {} } } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

const GRUPOS: GrupoOpcao[] = [
  { id: 'g-um', nome: 'Grupo Um', cnpjs: ['11222333000181'], ativo: true },
  { id: 'g-dois', nome: 'Grupo Dois', cnpjs: ['11222333000262', '99888777000166'], ativo: true },
  { id: 'g-nenhum', nome: 'Grupo Nenhum', cnpjs: [], ativo: true },
  { id: 'g-velho', nome: 'Grupo Velho', cnpjs: ['55444333000122'], ativo: false },
  { id: 'g-velho-dois', nome: 'Grupo Velho Dois', cnpjs: [], ativo: false },
]

const ficha = (o: Partial<AdesaoLinha> = {}): AdesaoLinha => ({
  id: 'ficha-1', loja: 'Loja Bairro', responsavel: 'Sócio Exemplo', celular: '(00) 90000-0000', usuarios: [], status: 'dados_completos',
  criadoEm: new Date('2026-12-10T12:00:00Z'), razaoSocial: null, cnpj: null, enderecoSede: null,
  sede: { cep: null, logradouro: null, numero: null, complemento: null, bairro: null, cidade: null, uf: null },
  email: null, responsavelCpf: null, valorMensal: '499.00', taxaImplantacao: '399.00', franqueadoMotochefe: false, motivoRecusa: null, recusadaEm: null, avisoRecusa: null,
  grupoId: null, lojaId: null, lojaLigadaEm: null, isento: false, lojas: [], contrato: null,
  ...o,
})

/** Monta o painel e abre a ficha, como quem clica na linha da lista. */
async function abrir(a: AdesaoLinha) {
  const { AdesoesPainel } = await import('./adesoes-painel')
  const t = await montarDialogo(AdesoesPainel, { adesoes: [a], grupos: GRUPOS, envioTravado: false })
  montados.push(t.desmontar)
  await t.act(async () => { clicar(document.querySelector('tbody tr')) })
  return t
}
const opcoes = () => [...(document.getElementById('ficha-1-grupo') as HTMLSelectElement).options].map(o => o.textContent)

test('a lista de grupos mostra o CNPJ do grupo de 1 CNPJ, a contagem do de 2 ou mais e "sem CNPJ" do que não tem; o inativo fica de fora', async () => {
  await abrir(ficha())
  assert.deepEqual(opcoes(), ['Ainda não criado', 'Grupo Um (11.222.333/0001-81)', 'Grupo Dois (2 CNPJs)', 'Grupo Nenhum (sem CNPJ)'])
})

test('o grupo inativo que já é o ligado continua na lista, com "— inativo" no fim', async () => {
  await abrir(ficha({ grupoId: 'g-velho' }))
  assert.deepEqual(opcoes(), ['Ainda não criado', 'Grupo Um (11.222.333/0001-81)', 'Grupo Dois (2 CNPJs)', 'Grupo Nenhum (sem CNPJ)', 'Grupo Velho (55.444.333/0001-22) — inativo'])
})

test('sem contrato assinado ou sem grupo, a aba diz que a loja do grupo aparece ali depois dos dois, e não que a loja "se cria"', async () => {
  await abrir(ficha())
  assert.ok(textoDaTela().includes('A loja do grupo aparece aqui depois do contrato assinado e do grupo ligado.'))
  assert.ok(!textoDaTela().includes('A loja se cria depois'))
})
