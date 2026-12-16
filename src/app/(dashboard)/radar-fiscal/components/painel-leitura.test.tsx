// Painel "Leitura da SEFAZ" de Notas Recebidas com 2 ou mais CNPJs (#629): uma linha por CNPJ, uma leitura por vez (o resto fica "Na fila…"),
// sem Atualizar para CNPJ sem A1 ou inativo, e travado enquanto a janela de 1 hora do CNPJ está fechada. A action é a fronteira simulada.
import { createElement, type ReactNode } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import type { LinhaLeitura } from './painel-leitura'

const { desmontar: desmontarDom } = montarDom()

type Resultado = { ok: boolean; mensagem: string; janelaIntacta?: true }
type Chamada = { desdeZero: boolean; cnpjGrupoId: string; resolver: (r: Resultado) => void; falhar: (e: Error) => void }
const chamadas: Chamada[] = []
const mocks = [
  mock.module('../actions', {
    namedExports: {
      atualizarLeituraSefaz: (desdeZero: boolean, cnpjGrupoId: string) =>
        new Promise<Resultado>((resolver, falhar) => chamadas.push({ desdeZero, cnpjGrupoId, resolver, falhar })),
    },
  }),
  mock.module('next/link', { defaultExport: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children) }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  chamadas.length = 0
  mock.timers.reset()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const linha = (extra: Partial<LinhaLeitura> = {}): LinhaLeitura => ({
  id: 'id-a', razao: 'Horizonte Veículos Ltda.', cnpj: '11.222.333/0001-81', ativo: true, semCertificado: null,
  ultimaLeitura: '15/12/2026 08:47', comErro: false, proximaConsultaEmIso: null, liberadoNoServidor: true, avisos: [], ...extra,
})
const A = linha()
const B = linha({ id: 'id-b', razao: 'Horizonte Peças Ltda.', cnpj: '45.997.418/0001-53', ultimaLeitura: '14/12/2026 17:20' })

async function montar(linhas: LinhaLeitura[]) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { PainelLeitura } = await import('./painel-leitura')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(PainelLeitura, { linhas })) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const deste = (razao: string) => {
    const achada = [...container.querySelectorAll('li')].find(li => li.textContent?.includes(razao))
    assert.ok(achada, `a linha de "${razao}" não está na tela`)
    return achada
  }
  // [rótulo, desabilitado] de cada botão da linha, na ordem da tela
  const botoes = (razao: string) => [...deste(razao).querySelectorAll('button')].map(b => [b.textContent, b.disabled])
  const botao = (razao: string, rotulo: string) => {
    const achado = [...deste(razao).querySelectorAll('button')].find(b => b.textContent === rotulo)
    assert.ok(achado, `o botão "${rotulo}" da linha de "${razao}" não está na tela`)
    return achado
  }
  const clicar = (b: HTMLButtonElement) => act(async () => { b.click() })
  const avisos = (razao: string) => [...deste(razao).querySelectorAll('[role="status"]')].map(e => e.textContent)
  return { act, container, deste, botoes, botao, clicar, avisos }
}

test('uma linha por CNPJ: razão, CNPJ, última leitura e os dois botões, com o nome do CNPJ no nome acessível', async () => {
  const t = await montar([A, B])
  assert.equal(t.container.querySelectorAll('li').length, 2)
  const texto = t.deste('Horizonte Veículos Ltda.').textContent ?? ''
  assert.match(texto, /11\.222\.333\/0001-81/)
  assert.match(texto, /Última leitura: 15\/12\/2026 08:47/)
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Atualizar', false], ['Reler 90 dias', false]])
  assert.deepEqual([...t.deste('Horizonte Peças Ltda.').querySelectorAll('button')].map(b => b.getAttribute('aria-label')),
    ['Atualizar, Horizonte Peças Ltda.', 'Reler 90 dias, Horizonte Peças Ltda.'])
})

test('CNPJ sem razão social mostra só o CNPJ, uma vez; CNPJ que nunca foi lido diz "Ainda não foi lido"', async () => {
  const t = await montar([A, linha({ id: 'id-c', razao: null, cnpj: '07.526.557/0001-00', ultimaLeitura: null })])
  const texto = t.deste('07.526.557/0001-00').textContent ?? ''
  assert.equal(texto.split('07.526.557/0001-00').length, 2, 'o CNPJ aparece uma vez só')
  assert.match(texto, /Ainda não foi lido/)
})

test('erro gravado na última leitura: a hora é da "Última tentativa", e só na linha daquele CNPJ', async () => {
  const t = await montar([A, { ...B, comErro: true }])
  const texto = t.deste('Horizonte Peças Ltda.').textContent ?? ''
  assert.match(texto, /Última tentativa: 14\/12\/2026 17:20/)
  assert.doesNotMatch(texto, /Última leitura/)
  assert.match(t.deste('Horizonte Veículos Ltda.').textContent ?? '', /Última leitura: 15\/12\/2026 08:47/)
})

test('sem certificado: selo, a frase e o link "Enviar certificado" no lugar dos botões', async () => {
  const frase = 'O CNPJ 45.997.418/0001-53 não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.'
  const t = await montar([A, { ...B, semCertificado: frase, ultimaLeitura: null }])
  const sem = t.deste('Horizonte Peças Ltda.')
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [])
  assert.match(sem.textContent ?? '', /Sem certificado/)
  assert.ok((sem.textContent ?? '').includes(frase))
  assert.equal(sem.querySelector('a')?.getAttribute('href'), '/admin/notas-fiscais')
  assert.match(sem.querySelector('a')?.textContent ?? '', /Enviar certificado/)
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Atualizar', false], ['Reler 90 dias', false]], 'o outro CNPJ segue com os botões')
})

test('inativo: selo e frase, sem botão nem link', async () => {
  const t = await montar([A, { ...B, ativo: false }])
  const inativo = t.deste('Horizonte Peças Ltda.')
  assert.match(inativo.textContent ?? '', /Inativo/)
  assert.match(inativo.textContent ?? '', /CNPJ inativo: a SEFAZ não é mais consultada\. As notas já lidas continuam na lista\./)
  assert.equal(inativo.querySelectorAll('button, a').length, 0)
})

test('os avisos da leitura aparecem na linha do CNPJ que os tem, e só nela', async () => {
  const aviso = 'A SEFAZ recusou a última leitura deste CNPJ por consumo indevido (656). A lista dele pode estar desatualizada.'
  const t = await montar([A, { ...B, avisos: [{ tipo: 'erro', texto: aviso }, { tipo: 'alerta', texto: 'Última sincronização falhou: Falha de rede' }] }])
  assert.ok((t.deste('Horizonte Peças Ltda.').textContent ?? '').includes(aviso))
  assert.match(t.deste('Horizonte Peças Ltda.').textContent ?? '', /Última sincronização falhou: Falha de rede/)
  assert.doesNotMatch(t.deste('Horizonte Veículos Ltda.').textContent ?? '', /consumo indevido|falhou/)
})

test('janela fechada: o rótulo diz a hora de liberar e os dois botões ficam desabilitados; só aquele CNPJ trava', async () => {
  const t = await montar([A, { ...B, liberadoNoServidor: false, proximaConsultaEmIso: '2026-12-15T14:31:00.000Z' }])
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Atualizar: liberado às 11:31', true], ['Reler 90 dias', true]])
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Atualizar', false], ['Reler 90 dias', false]])
})

test('janela fechada: na hora de liberar os botões voltam sozinhos', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-15T14:00:00.000Z') })
  const t = await montar([{ ...B, liberadoNoServidor: false, proximaConsultaEmIso: '2026-12-15T14:31:00.000Z' }])
  await t.act(async () => { mock.timers.tick(30 * 60_000) })
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Atualizar: liberado às 11:31', true], ['Reler 90 dias', true]])
  await t.act(async () => { mock.timers.tick(60_000) })
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Atualizar', false], ['Reler 90 dias', false]])
})

test('Atualizar manda o id do CNPJ da linha; Reler 90 dias manda também desdeZero', async () => {
  const t = await montar([A, B])
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  assert.deepEqual(chamadas.map(c => [c.desdeZero, c.cnpjGrupoId]), [[false, 'id-b']])
  await t.act(async () => { chamadas[0].resolver({ ok: true, mensagem: 'Nenhum documento novo na SEFAZ.' }) })
  await t.clicar(t.botao('Horizonte Veículos Ltda.', 'Reler 90 dias'))
  assert.deepEqual(chamadas.map(c => [c.desdeZero, c.cnpjGrupoId]), [[false, 'id-b'], [true, 'id-a']])
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Atualizar', true], ['Relendo…', true]])
})

test('uma leitura por vez: o 2º clique fica "Na fila…", roda quando o 1º termina e cada resultado aparece na linha dele', async () => {
  const t = await montar([A, B])
  await t.clicar(t.botao('Horizonte Veículos Ltda.', 'Atualizar'))
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Consultando a SEFAZ…', true], ['Reler 90 dias', true]])
  assert.match(t.avisos('Horizonte Veículos Ltda.').join(' '), /Pode levar até um minuto/)
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Na fila…', true], ['Reler 90 dias', true]])
  assert.equal(chamadas.length, 1, 'a 2ª leitura não sai antes da 1ª terminar')

  await t.act(async () => { chamadas[0].resolver({ ok: true, mensagem: '4 documentos lidos da SEFAZ.' }) })
  assert.deepEqual(chamadas.map(c => c.cnpjGrupoId), ['id-a', 'id-b'])
  assert.deepEqual(t.avisos('Horizonte Veículos Ltda.'), ['4 documentos lidos da SEFAZ.'])
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Atualizar', true], ['Reler 90 dias', true]], 'a janela do CNPJ lido fecha')
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Consultando a SEFAZ…', true], ['Reler 90 dias', true]])

  await t.act(async () => { chamadas[1].resolver({ ok: false, mensagem: 'Ainda dentro da janela de 1 hora da SEFAZ — nada foi consultado.' }) })
  assert.deepEqual(t.avisos('Horizonte Peças Ltda.'), ['Ainda dentro da janela de 1 hora da SEFAZ — nada foi consultado.'])
})

test('o nome acessível de cada botão acompanha o texto que ele mostra: Consultando…, Na fila… e Relendo…', async () => {
  const t = await montar([A, B])
  const nomes = (razao: string) => [...t.deste(razao).querySelectorAll('button')].map(b => [b.textContent, b.getAttribute('aria-label')])
  await t.clicar(t.botao('Horizonte Veículos Ltda.', 'Reler 90 dias'))
  assert.deepEqual(nomes('Horizonte Veículos Ltda.'), [
    ['Atualizar', 'Atualizar, Horizonte Veículos Ltda.'],
    ['Relendo…', 'Relendo…, Horizonte Veículos Ltda.'],
  ])
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  assert.deepEqual(nomes('Horizonte Peças Ltda.'), [
    ['Na fila…', 'Na fila…, Horizonte Peças Ltda.'],
    ['Reler 90 dias', 'Reler 90 dias, Horizonte Peças Ltda.'],
  ])
  await t.act(async () => { chamadas[0].resolver({ ok: true, mensagem: 'Nenhum documento novo na SEFAZ.' }) })
  assert.deepEqual(nomes('Horizonte Peças Ltda.'), [
    ['Consultando a SEFAZ…', 'Consultando a SEFAZ…, Horizonte Peças Ltda.'],
    ['Reler 90 dias', 'Reler 90 dias, Horizonte Peças Ltda.'],
  ])
})

test('a fila anda na ordem dos cliques e segue mesmo quando a leitura da frente lança erro: o erro aparece na linha dela', async () => {
  const t = await montar([A, B, linha({ id: 'id-c', razao: 'Horizonte Norte Ltda.', cnpj: '07.526.557/0001-00' })])
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  await t.clicar(t.botao('Horizonte Norte Ltda.', 'Atualizar'))
  await t.clicar(t.botao('Horizonte Veículos Ltda.', 'Atualizar'))
  assert.deepEqual(chamadas.map(c => c.cnpjGrupoId), ['id-b'])

  await t.act(async () => { chamadas[0].falhar(new Error('Failed to fetch')) })
  assert.match(t.avisos('Horizonte Peças Ltda.').join(' '), /A leitura não terminou/)
  assert.deepEqual(chamadas.map(c => c.cnpjGrupoId), ['id-b', 'id-c'], 'o 2º clique roda mesmo com a 1ª leitura quebrada')

  await t.act(async () => { chamadas[1].resolver({ ok: true, mensagem: '1 documento lido da SEFAZ.' }) })
  assert.deepEqual(chamadas.map(c => c.cnpjGrupoId), ['id-b', 'id-c', 'id-a'])
  assert.deepEqual(t.botoes('Horizonte Veículos Ltda.'), [['Consultando a SEFAZ…', true], ['Reler 90 dias', true]])
})

test('recusa que não gastou a janela mostra a frase e deixa os botões da linha liberados; a que gastou trava', async () => {
  const t = await montar([A, B])
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  await t.act(async () => { chamadas[0].resolver({ ok: false, mensagem: 'Recusa sem gastar a janela.', janelaIntacta: true }) })
  assert.deepEqual(t.avisos('Horizonte Peças Ltda.'), ['Recusa sem gastar a janela.'])
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.'), [['Atualizar', false], ['Reler 90 dias', false]])
  await t.clicar(t.botao('Horizonte Peças Ltda.', 'Atualizar'))
  await t.act(async () => { chamadas[1].resolver({ ok: false, mensagem: 'Falha depois da janela.' }) })
  assert.deepEqual(t.botoes('Horizonte Peças Ltda.').map(([, travado]) => travado), [true, true])
})
