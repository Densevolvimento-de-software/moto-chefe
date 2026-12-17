// Teste de banco da página /radar-fiscal, Notas Recebidas (#629), contra o Postgres descartável. Só a fronteira de fora é simulada (sessão,
// cookies e redirect do Next, em `paginaPorConta`) e os componentes de cliente, trocados por um que escreve as props que recebem: o que a
// página manda ao filtro, ao painel e ao botão de 1 CNPJ, mais a lista que ela mesma desenha. Com 2 ou mais CNPJs a lista traz o CNPJ que
// recebeu cada nota e o filtro da URL só vale para CNPJ do grupo; com 1 CNPJ a tela é a de sempre.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { createTestPfx } from '@/test/certificado-pfx'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { escreveProps, propsDe } from '@/test/props-de-saida'
import { cnpjDeTeste, cnpjIdDoGrupo, type Base } from '@/test/semear-conta'
import type { LinhaLeitura } from './components/painel-leitura'

process.env.CERT_MASTER_KEY = 'b'.repeat(64)
const pagina = paginaPorConta('RFP629')
const mocks = [
  mock.module('./components/radar-filtros', { namedExports: { RadarFiltros: escreveProps('filtros') } }),
  mock.module('./components/painel-leitura', { namedExports: { PainelLeitura: escreveProps('painel') } }),
  mock.module('./components/atualizar-sefaz', { namedExports: { AtualizarSefaz: escreveProps('atualizar') } }),
]
after(() => { for (const m of mocks) m.restore() })

let Pagina: typeof import('./page')['default']
let salvarCertificado: typeof import('@/lib/sefaz/certificado')['salvarCertificado']
before(async () => {
  ;({ default: Pagina } = await import('./page'))
  ;({ salvarCertificado } = await import('@/lib/sefaz/certificado'))
})

type Filtros = { cnpjs?: { id: string; cnpj: string; razaoSocial: string | null; ativo: boolean }[]; cnpjInicial?: string }
const nome = () => randomUUID().slice(0, 8)
const abrir = (base: Base, params: Record<string, string> = {}) =>
  pagina.renderizarComo(() => Pagina({ searchParams: Promise.resolve(params) }), base, 'admin_geral', nome())

let sequencia = 0
async function nota(grupoId: string, cnpjGrupoId: string, emitente: string) {
  const chave = `${'0'.repeat(25)}${String(++sequencia).padStart(9, '0')}${'0'.repeat(10)}`
  await pagina.db().execute(sql`insert into nfe_recebidas (grupo_id, cnpj_grupo_id, chave, nsu, emitente_cnpj, emitente_nome, valor, data_emissao, situacao)
    values (${grupoId}, ${cnpjGrupoId}, ${chave}, '1', '11111111000191', ${emitente}, 100, now(), 'completa')`)
}
const estado = (grupoId: string, cnpjGrupoId: string, cStat: number) =>
  pagina.db().execute(sql`insert into nfe_dfe_sync (grupo_id, cnpj_grupo_id, ult_nsu, max_nsu, ultimo_cstat, proxima_consulta_em)
    values (${grupoId}, ${cnpjGrupoId}, '5', '5', ${cStat}, now() + interval '1 hour')`)
// O 1º pedaço do split é o que vem antes da primeira linha (ou cartão): fica de fora.
const trechoDe = (html: string, abre: string, fecha: string, texto: string) => html.split(abre).slice(1).find(l => l.includes(texto))?.split(fecha)[0] ?? ''
const linhaDaTabela = (html: string, texto: string) => trechoDe(html, '<tr', '</tr>', texto)
const cartaoDaLista = (html: string, texto: string) => trechoDe(html, '<li', '</li>', texto)
const AVISO_CNPJ = 'O CNPJ informado no endereço da página não é deste grupo. Mostrando todos os CNPJs.'

test('grupo de 2 CNPJs: cada nota mostra o CNPJ que a recebeu, e o filtro, o painel e o texto seguem o grupo de 2', async () => {
  const s = await pagina.doisCnpjs(nome())
  await nota(s.grupoId, s.cnpjAId, 'EMITENTE DO A')
  await nota(s.grupoId, s.cnpjBId, 'EMITENTE DO B')
  await salvarCertificado(s.grupoId, s.cnpjAId, createTestPfx(s.cnpjA), 'senha-a1', 'MG')
  await estado(s.grupoId, s.cnpjAId, 656)
  const html = await abrir(s)
  const [cnpjA, cnpjB] = [formatarCpfCnpj(s.cnpjA), formatarCpfCnpj(s.cnpjB)]

  assert.ok(html.includes('CNPJ que recebeu'))
  for (const [emitente, razao, certo, outro] of [['EMITENTE DO A', 'EMPRESA A', cnpjA, cnpjB], ['EMITENTE DO B', 'EMPRESA B', cnpjB, cnpjA]]) {
    for (const trecho of [linhaDaTabela(html, emitente), cartaoDaLista(html, emitente)]) {
      assert.deepEqual([trecho.includes(razao), trecho.includes(certo), trecho.includes(outro)], [true, true, false], `${emitente}: CNPJ que recebeu`)
    }
  }
  assert.match(html, /cada CNPJ tem o próprio Atualizar/)
  assert.equal(html.includes('id="atualizar"'), false, 'o botão do grupo de 1 CNPJ não aparece')
  assert.equal(html.includes('retorno normal (137/138)'), false, 'o aviso de cStat vai para a linha do CNPJ, não para o topo')

  const filtros = propsDe<Filtros>(html, 'filtros')
  assert.deepEqual(filtros.cnpjs?.map(c => [c.id, c.razaoSocial, c.ativo]).sort(), [[s.cnpjAId, 'EMPRESA A', true], [s.cnpjBId, 'EMPRESA B', true]].sort())
  assert.equal(filtros.cnpjInicial ?? '', '')

  const { linhas } = propsDe<{ linhas: LinhaLeitura[] }>(html, 'painel')
  const [doA, doB] = [linhas.find(l => l.id === s.cnpjAId)!, linhas.find(l => l.id === s.cnpjBId)!]
  assert.deepEqual([doA.razao, doA.cnpj, doA.semCertificado, doA.liberadoNoServidor], ['EMPRESA A', cnpjA, null, false])
  assert.match(doA.ultimaLeitura ?? '', /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/)
  assert.ok(doA.proximaConsultaEmIso)
  assert.deepEqual(doA.avisos.map(a => a.tipo), ['erro'])
  assert.match(doA.avisos[0].texto, /consumo indevido \(656\)/)
  assert.deepEqual([doB.razao, doB.ultimaLeitura, doB.liberadoNoServidor, doB.avisos], ['EMPRESA B', null, true, []])
  assert.equal(doB.semCertificado, `O CNPJ ${cnpjB} não tem certificado digital. O grupo tem o de ${cnpjA}, que não serve para ler as notas deste. Envie o certificado dele em /admin/notas-fiscais, no painel do CNPJ.`)
})

// Cada CNPJ tem a sua linha de estado (0259): a tela mostra a de cada um, e a leitura de um não vira o estado do outro.
test('grupo de 2 CNPJs com leitura nos dois: cada linha do painel mostra o estado do próprio CNPJ', async () => {
  const s = await pagina.doisCnpjs(nome())
  await estado(s.grupoId, s.cnpjAId, 656)
  await pagina.db().execute(sql`insert into nfe_dfe_sync (grupo_id, cnpj_grupo_id, ult_nsu, max_nsu, ultimo_cstat, proxima_consulta_em, atualizado_em)
    values (${s.grupoId}, ${s.cnpjBId}, '9', '9', 138, null, '2026-12-15T13:20:00Z')`)
  const { linhas } = propsDe<{ linhas: LinhaLeitura[] }>(await abrir(s), 'painel')
  const [doA, doB] = [linhas.find(l => l.id === s.cnpjAId)!, linhas.find(l => l.id === s.cnpjBId)!]
  assert.deepEqual([doA.liberadoNoServidor, doA.avisos.map(a => a.tipo)], [false, ['erro']])
  assert.match(doA.avisos[0].texto, /consumo indevido \(656\)/)
  assert.deepEqual([doB.ultimaLeitura, doB.comErro, doB.liberadoNoServidor, doB.avisos, doB.proximaConsultaEmIso], ['15/12/2026 10:20', false, true, [], null])
})

test('leitura que falhou: a linha leva a hora e a marca de erro, mesmo quando a SEFAZ nunca respondeu a este CNPJ', async () => {
  const s = await pagina.doisCnpjs(nome())
  const doA = async () => propsDe<{ linhas: LinhaLeitura[] }>(await abrir(s), 'painel').linhas.find(l => l.id === s.cnpjAId)!
  const comEstado = async (cStat: number | null, erro: string | null) => {
    await pagina.db().execute(sql`delete from nfe_dfe_sync where cnpj_grupo_id = ${s.cnpjAId}`)
    await pagina.db().execute(sql`insert into nfe_dfe_sync (grupo_id, cnpj_grupo_id, ultimo_cstat, ultimo_erro, atualizado_em)
      values (${s.grupoId}, ${s.cnpjAId}, ${cStat}, ${erro}, '2026-12-15T13:20:00Z')`)
  }
  const casos: [number | null, string | null, string | null, boolean][] = [
    [null, null, null, false], // linha criada só pela janela: ninguém falou com a SEFAZ
    [null, 'Falha de rede', '15/12/2026 10:20', true],
    [138, 'Falha de rede', '15/12/2026 10:20', true],
    [138, null, '15/12/2026 10:20', false],
  ]
  for (const [cStat, erro, hora, comErro] of casos) {
    await comEstado(cStat, erro)
    const linha = await doA()
    assert.deepEqual([linha.ultimaLeitura, linha.comErro], [hora, comErro], `cStat ${cStat}, erro ${erro}`)
  }
})

test('?cnpj= de um CNPJ do grupo: só as notas dele, o filtro vem selecionado e os números acompanham a lista', async () => {
  const s = await pagina.doisCnpjs(nome())
  await nota(s.grupoId, s.cnpjAId, 'EMITENTE DO A')
  await nota(s.grupoId, s.cnpjBId, 'EMITENTE DO B')
  const html = await abrir(s, { cnpj: s.cnpjBId })
  assert.deepEqual([html.includes('EMITENTE DO B'), html.includes('EMITENTE DO A')], [true, false])
  assert.equal(propsDe<Filtros>(html, 'filtros').cnpjInicial, s.cnpjBId)
  assert.equal(html.includes(AVISO_CNPJ), false)
  assert.match(html, /Notas no período<\/p><p[^>]*>1</)
})

test('?cnpj= sem nota no período diz qual CNPJ não recebeu nada, e o CNPJ inativo segue com as notas na lista', async () => {
  const s = await pagina.doisCnpjs(nome())
  await nota(s.grupoId, s.cnpjAId, 'EMITENTE DO A')
  const vazio = await abrir(s, { cnpj: s.cnpjBId })
  assert.ok(vazio.includes('Nenhuma nota recebida por EMPRESA B no período'))
  await pagina.db().execute(sql`update cnpjs_grupo set ativo = false where id = ${s.cnpjAId}`)
  const html = await abrir(s)
  assert.ok(html.includes('EMITENTE DO A'), 'as notas do CNPJ inativo continuam na lista')
  assert.equal(propsDe<{ linhas: LinhaLeitura[] }>(html, 'painel').linhas.find(l => l.id === s.cnpjAId)?.ativo, false)
  assert.equal(propsDe<Filtros>(html, 'filtros').cnpjs?.find(c => c.id === s.cnpjAId)?.ativo, false)
})

// Com 2 ou mais CNPJs e nenhuma nota, a lista é só a frase (sem tabela nem cartões de nota). Com 1 CNPJ a tela segue a de hoje: a tabela, com o
// cabeçalho e a frase.
test('2 CNPJs sem nota no período: só a frase, sem tabela nem cartões de nota; com o filtro por CNPJ a frase cita o CNPJ', async () => {
  const s = await pagina.doisCnpjs(nome())
  for (const [params, frase] of [[{}, 'Nenhuma nota recebida no período'], [{ cnpj: s.cnpjBId }, 'Nenhuma nota recebida por EMPRESA B no período']] as const) {
    const html = await abrir(s, params)
    assert.equal(html.split(frase).length - 1, 1, `${frase}: a frase aparece uma vez`)
    assert.equal(html.includes('<table') || html.includes('<th'), false, `${frase}: sem tabela`)
    assert.equal(html.includes('CNPJ que recebeu'), false, `${frase}: sem a coluna do CNPJ`)
    assert.equal(html.includes('Recebida por'), false, `${frase}: sem cartão de nota`)
  }
})

test('1 CNPJ sem nota no período: a tabela de hoje, com o cabeçalho e a frase', async () => {
  const base = await pagina.conta(nome(), cnpjDeTeste())
  const html = await abrir(base)
  assert.equal(html.split('Nenhuma nota recebida no período').length - 1, 1)
  assert.ok(html.includes('<table') && html.includes('<th'), 'a tabela e o cabeçalho continuam')
  assert.ok(html.includes('Emitente') && html.includes('Situação'))
  assert.equal(html.includes('CNPJ que recebeu'), false)
})

// O id vem do endereço da página. De outra Conta, inexistente ou lixo, a página responde igual: ignora o filtro, avisa uma vez, e nunca mostra
// nota de outra Conta.
test('?cnpj= de outra Conta, inexistente ou lixo: filtro ignorado, aviso único e nenhuma nota de outra Conta', async () => {
  const [a, b] = [await pagina.doisCnpjs(nome()), await pagina.doisCnpjs(nome())]
  await nota(a.grupoId, a.cnpjAId, 'EMITENTE DO A')
  await nota(b.grupoId, b.cnpjAId, 'EMITENTE DA OUTRA CONTA')
  const paginas = []
  for (const cnpj of [b.cnpjAId, randomUUID(), 'lixo']) paginas.push(await abrir(a, { cnpj }))
  for (const html of paginas) {
    assert.equal(html.split(AVISO_CNPJ).length - 1, 1, 'o aviso aparece uma vez')
    assert.deepEqual([html.includes('EMITENTE DO A'), html.includes('EMITENTE DA OUTRA CONTA')], [true, false])
    assert.equal(propsDe<Filtros>(html, 'filtros').cnpjInicial ?? '', '')
  }
})

test('grupo de 1 CNPJ: sem coluna, sem filtro de CNPJ nem painel, e o botão de sempre; ?cnpj= não faz nada', async () => {
  const base = await pagina.conta(nome(), cnpjDeTeste())
  await nota(base.grupoId, await cnpjIdDoGrupo(pagina.db(), base.grupoId), 'EMITENTE UNICO')
  const enderecos: Record<string, string>[] = [{}, { cnpj: randomUUID() }]
  for (const params of enderecos) {
    const html = await abrir(base, params)
    assert.ok(html.includes('EMITENTE UNICO'))
    assert.equal(html.includes('CNPJ que recebeu'), false)
    assert.equal(html.includes('id="painel"'), false)
    assert.equal(propsDe<Filtros>(html, 'filtros').cnpjs, undefined)
    assert.ok(html.includes('id="atualizar"'))
    assert.ok(html.includes('Última sincronização'))
    assert.equal(html.includes(AVISO_CNPJ), false)
    assert.match(html, /Toda NF-e emitida contra o CNPJ do grupo/)
  }
})

// A falha de rede grava a hora dela e deixa o cStat da resposta anterior: a hora guardada só data a resposta da SEFAZ quando não há erro.
test('1 CNPJ, cStat fora do normal: o aviso leva a hora da resposta, e não leva hora quando a última tentativa falhou', async () => {
  const base = await pagina.conta(nome(), cnpjDeTeste())
  const cnpjId = await cnpjIdDoGrupo(pagina.db(), base.grupoId)
  const casos: [string | null, RegExp][] = [
    [null, /A SEFAZ respondeu cStat 589 em 15\/12\/2026, 10:20:00, que não é/],
    ['Falha de rede', /A SEFAZ respondeu cStat 589, que não é/],
  ]
  for (const [erro, frase] of casos) {
    await pagina.db().execute(sql`delete from nfe_dfe_sync where cnpj_grupo_id = ${cnpjId}`)
    await pagina.db().execute(sql`insert into nfe_dfe_sync (grupo_id, cnpj_grupo_id, ultimo_cstat, ultimo_erro, atualizado_em)
      values (${base.grupoId}, ${cnpjId}, 589, ${erro}, '2026-12-15T13:20:00Z')`)
    assert.match(await abrir(base), frase, `erro ${erro}`)
  }
})
