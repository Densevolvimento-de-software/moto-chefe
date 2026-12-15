// Card da logo do DANFE de Notas fiscais (#628, PR21): uma linha por CNPJ, e o diálogo da linha escolhida manda o grupo e o CNPJ
// dela na prévia e no envio (o servidor recusa o grupo de 2 CNPJs sem o CNPJ da logo). A prévia, o envio e o aviso são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const previa = mock.fn(async (_fd: FormData) => ({ ok: true as const, dataUrl: 'data:image/png;base64,AAAA', kb: 7 }))
const envio = mock.fn(async (_fd: FormData) => ({ ok: true as const, kb: 7 }))
const toast = { success: mock.fn(), error: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { previaLogoDanfeAction: (fd: FormData) => previa(fd), enviarLogoDanfeAction: (fd: FormData) => envio(fd) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [previa, envio, ...Object.values(toast)]) m.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

const linha = (o: Partial<LinhaCnpj>): LinhaCnpj => ({
  cnpjGrupoId: 'c', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: { ambiente: 'Homologacao' }, regra: false, valoresDaRegra: null,
  siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [], ...o,
})

// O grupo g1 tem 2 CNPJs, o 1º com logo e o 2º sem; o grupo g2 tem um CNPJ sem logo e outro sem empresa na Nota Gateway.
const GRUPOS: GrupoDaTela[] = [
  {
    grupoId: 'g1', grupoNome: 'Grupo Um', contaNome: 'Rede',
    cnpjs: [
      linha({ cnpjGrupoId: 'c1', cnpj: '11111111000111', siteDanfe: 'www.um.com.br', logoEnviadaEm: '2026-12-02T15:00:00.000Z', logoEnviadaPor: 'Ana' }),
      linha({ cnpjGrupoId: 'c2', cnpj: '22222222000122' }),
    ],
  },
  {
    grupoId: 'g2', grupoNome: 'Grupo Dois', contaNome: 'Rede',
    cnpjs: [linha({ cnpjGrupoId: 'c3', cnpj: '33333333000133' }), linha({ cnpjGrupoId: 'c4', cnpj: '44444444000144', ng: null })],
  },
]
const LINKS = { c1: 'https://storage.teste.invalid/c1.png' }

async function montar() {
  const { LogoDanfeCard } = await import('./logo-danfe-card')
  const t = await montarDialogo(LogoDanfeCard, { grupos: GRUPOS, links: LINKS })
  montados.push(t.desmontar)
  return t
}

const botaoDaLinha = (cnpjFormatado: string) =>
  [...document.querySelectorAll('tbody tr')].find(tr => (tr.textContent ?? '').includes(cnpjFormatado))?.querySelector('button')

/** Escolhe o arquivo no diálogo aberto: a prévia sai ao escolher. */
const escolherArquivo = (t: Awaited<ReturnType<typeof montar>>) => t.act(async () => {
  const campo = document.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(campo, 'files', { value: [new File(['x'], 'logo.png', { type: 'image/png' })], configurable: true })
  campo.dispatchEvent(new window.Event('change', { bubbles: true }))
  await esperar(50)
})

const campos = (fd: FormData) => ({ grupoId: fd.get('grupoId'), cnpjGrupoId: fd.get('cnpjGrupoId'), site: fd.get('site') })

test('uma linha por CNPJ, com o CNPJ formatado no lugar do nome do grupo; sem a Nota Gateway do CNPJ, o aviso no lugar do botão', async () => {
  await montar()
  const tela = textoDaTela()
  for (const cnpj of ['11.111.111/0001-11', '22.222.222/0001-22', '33.333.333/0001-33', '44.444.444/0001-44']) assert.ok(tela.includes(cnpj), cnpj)
  assert.ok(!tela.includes('Grupo Um') && !tela.includes('Grupo Dois'), 'o nome do grupo não aparece')
  assert.ok(tela.includes('por Ana'))
  assert.deepEqual([botaoDaLinha('11.111.111/0001-11')?.textContent, botaoDaLinha('22.222.222/0001-22')?.textContent], ['Trocar logo', 'Enviar logo'])
  assert.equal(botaoDaLinha('44.444.444/0001-44'), null)
  assert.ok(tela.includes('Configure a Nota Gateway antes'))
  assert.equal(document.querySelectorAll('tbody tr').length, 4)
})

test('o diálogo da linha escolhida manda o grupo e o CNPJ dela na prévia e no envio, e o aviso de sucesso diz o CNPJ', async () => {
  const t = await montar()
  await t.act(async () => { clicar(botaoDaLinha('22.222.222/0001-22')) })
  assert.ok(textoDaTela().includes('Enviar logo do DANFE · 22.222.222/0001-22'))
  await escolherArquivo(t)
  assert.deepEqual(previa.mock.calls.map(c => campos(c.arguments[0])), [{ grupoId: 'g1', cnpjGrupoId: 'c2', site: '' }])
  await t.clique('Enviar para a nota fiscal')
  assert.deepEqual(envio.mock.calls.map(c => campos(c.arguments[0])), [{ grupoId: 'g1', cnpjGrupoId: 'c2', site: '' }])
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Logo de 22.222.222/0001-22 enviada. Vale para as próximas notas.'])
})

test('CNPJ de outro grupo manda o grupo dele; trocar a logo do 1º CNPJ manda o CNPJ dele e o site gravado nele', async () => {
  const t = await montar()
  await t.act(async () => { clicar(botaoDaLinha('33.333.333/0001-33')) })
  await escolherArquivo(t)
  assert.deepEqual(previa.mock.calls.map(c => campos(c.arguments[0])), [{ grupoId: 'g2', cnpjGrupoId: 'c3', site: '' }])
  await t.clique('Cancelar')
  await t.act(async () => { clicar(botaoDaLinha('11.111.111/0001-11')) })
  await escolherArquivo(t)
  assert.deepEqual(previa.mock.calls.slice(1).map(c => campos(c.arguments[0])), [{ grupoId: 'g1', cnpjGrupoId: 'c1', site: 'www.um.com.br' }])
})
