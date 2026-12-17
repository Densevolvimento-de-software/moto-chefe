// Diálogo da devolução: a tela manda à action o que o formulário tem, e trava enquanto a Nota Gateway responde.
import { after, afterEach, beforeEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, dialogoAberto, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { CamposFiscaisTela } from '@/lib/notagateway/devolucao'
import { seloDoStatus } from '@/lib/notagateway/status'
import type { NotaResumo } from '../nfe-propria-actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Previa = { ok: true; original: object; campos: CamposFiscaisTela; interestadual: boolean; ciclomotor: boolean; devolucoes: object[]; podeEmitir: string | null } | { ok: false; error: string }
type Resultado = { ok: boolean; error?: string; devolucao?: Record<string, unknown> }
const chamadas = { transmitir: [] as unknown[][], consultar: [] as unknown[][], descartar: [] as unknown[][] }
let previa: Previa
let resposta: () => Promise<Resultado>
let consulta: () => Promise<Resultado>
let descarte: () => Promise<Resultado>
mock.module('../devolucao-actions', { namedExports: {
  previsualizarDevolucaoAction: async () => previa,
  transmitirDevolucaoAction: (...args: unknown[]) => { chamadas.transmitir.push(args); return resposta() },
  consultarDevolucaoAction: (...args: unknown[]) => { chamadas.consultar.push(args); return consulta() },
  descartarDevolucaoAction: (...args: unknown[]) => { chamadas.descartar.push(args); return descarte() },
} })

type Tela = typeof import('./devolucao-nf-dialog')
let DevolucaoNfDialog: Tela['DevolucaoNfDialog']
before(async () => { ({ DevolucaoNfDialog } = await import('./devolucao-nf-dialog')) })

const agora = new Date().toISOString()
const nota: NotaResumo = {
  id: 'nota-1', ambiente: 'Producao', status: 'Autorizada', motivoStatus: null, numero: '1234', serie: '1', linkDanfe: null, linkXml: null,
  criadoEm: agora, dataAutorizacao: agora, chave: '3'.repeat(44), cancelamento: null, devolucaoViva: false, temDadosDaVenda: true,
}
const campos: CamposFiscaisTela = {
  natureza: 'Devolução de venda', cfop: '', cstIcms: '60', aliquotaIcms: '0', baseIcms: '', cstPis: '98', aliquotaPis: '0',
  cstCofins: '98', aliquotaCofins: '0', cstIpi: '', aliquotaIpi: '', cstIbsCbs: '000', classTribIbsCbs: '000001', difal: {}, levarVeiculo: false,
}
const original = { numero: '1234', serie: '1', data: '10/12/2026', cliente: 'Comprador Sintético', chassi: 'CHASSI-SINTETICO-0001', valor: 9990, emitente: 'Grupo Exemplo' }
const previaDaNota = (extra: Partial<Extract<Previa, { ok: true }>> = {}): Previa => ({ ok: true, original, campos, interestadual: false, ciclomotor: false, devolucoes: [], podeEmitir: null, ...extra })
const devolucao = (extra: Record<string, unknown>) => ({
  id: 'dev-1', ambiente: 'Producao', status: 'Negada', motivoStatus: null, numero: null, serie: null, linkDanfe: null, linkXml: null,
  criadoEm: agora, enviandoDesde: agora, dataAutorizacao: null, podeDescartar: false, ...extra,
})

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })
beforeEach(() => { chamadas.transmitir.length = 0; chamadas.consultar.length = 0; chamadas.descartar.length = 0 })

/** Espera a tela chegar ao estado pedido, sem tempo fixo: repete uma passada do act até a condição valer, com limite. */
async function esperarQue(act: (f: () => Promise<void>) => Promise<void>, condicao: () => boolean) {
  for (let i = 0; i < 100 && !condicao(); i++) await act(() => new Promise(r => setImmediate(r)))
  assert.ok(condicao(), 'a tela não chegou ao estado esperado')
}

/** Abre o diálogo com a previa dada, e espera a tela carregar a NF. O cliente da descrição marca a carga: o bloco "NF original" só existe no formulário. */
async function abrir(p: Previa, onFechar = () => {}) {
  previa = p
  const { desmontar, preencher, clique, act } = await montarDialogo(DevolucaoNfDialog, { nota, onFechar })
  montados.push(desmontar)
  await esperarQue(act, () => textoDaTela().includes(original.cliente))
  return { preencher, clique, act }
}

test('transmitir manda à action o id da nota, o motivo e cada campo fiscal como está no formulário', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  assert.deepEqual(chamadas.transmitir, [['nota-1', 'Cliente desistiu', { ...campos, cfop: '1411' }]])
})

test('CFOP vazio: o erro aparece na tela e a action não é chamada', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await clique('Transmitir devolução')
  assert.match(textoDaTela(), /Informe o CFOP da devolução, com 4 números/)
  assert.equal(chamadas.transmitir.length, 0)
})

test('CFOP vazio: o campo fica inválido e a mensagem é o elemento logo abaixo dele, apontada por aria-describedby', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await clique('Transmitir devolução')
  const cfop = document.getElementById('devolucao-cfop')!
  const mensagem = document.getElementById(cfop.getAttribute('aria-describedby') ?? '')
  assert.equal(cfop.getAttribute('aria-invalid'), 'true')
  assert.equal(cfop.nextElementSibling, mensagem)
  assert.equal(mensagem?.textContent, 'Informe o CFOP da devolução, com 4 números')
})

test('motivo vazio: o campo fica inválido e a mensagem está no mesmo bloco, apontada por aria-describedby', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const motivo = document.getElementById('devolucao-motivo')!
  const mensagem = document.getElementById(motivo.getAttribute('aria-describedby')?.split(' ').find(id => id.endsWith('-erro')) ?? '')
  assert.equal(motivo.getAttribute('aria-invalid'), 'true')
  assert.equal(mensagem?.textContent, 'Informe o motivo da devolução')
  assert.equal(mensagem?.parentElement, motivo.parentElement)
  assert.equal(chamadas.transmitir.length, 0)
})

test('motivo e CFOP vazios: cada campo fica inválido com a própria mensagem ao mesmo tempo, e a action não é chamada', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { clique } = await abrir(previaDaNota())
  await clique('Transmitir devolução')
  const mensagemDe = (campo: HTMLElement) => document.getElementById(campo.getAttribute('aria-describedby')?.split(' ').find(id => id.endsWith('-erro')) ?? '')
  const motivo = document.getElementById('devolucao-motivo')!
  const cfop = document.getElementById('devolucao-cfop')!
  assert.equal(motivo.getAttribute('aria-invalid'), 'true')
  assert.equal(mensagemDe(motivo)?.textContent, 'Informe o motivo da devolução')
  assert.equal(cfop.getAttribute('aria-invalid'), 'true')
  assert.equal(mensagemDe(cfop)?.textContent, 'Informe o CFOP da devolução, com 4 números')
  assert.equal(chamadas.transmitir.length, 0)
})

test('editar o motivo apaga o erro do motivo e mantém o do CFOP; editar o CFOP apaga o erro do CFOP', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await clique('Transmitir devolução')
  await preencher('devolucao-motivo', 'Cliente desistiu')
  assert.equal(document.getElementById('devolucao-motivo')!.getAttribute('aria-invalid'), null)
  assert.doesNotMatch(textoDaTela(), /Informe o motivo da devolução/)
  assert.equal(document.getElementById('devolucao-cfop')!.getAttribute('aria-invalid'), 'true')
  assert.match(textoDaTela(), /Informe o CFOP da devolução, com 4 números/)
  await preencher('devolucao-cfop', '1411')
  assert.equal(document.getElementById('devolucao-cfop')!.getAttribute('aria-invalid'), null)
  assert.doesNotMatch(textoDaTela(), /Informe o CFOP da devolução/)
  assert.equal(chamadas.transmitir.length, 0)
})

test('enquanto a Nota Gateway responde, Transmitir e Voltar ficam travados e Escape não fecha o diálogo', async () => {
  let liberar!: (r: Resultado) => void
  resposta = () => new Promise(r => { liberar = r })
  const fechou: boolean[] = []
  const { preencher, clique, act } = await abrir(previaDaNota(), () => fechou.push(true))
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const enviando = botao('Transmitindo…')
  assert.ok(enviando, 'o botão de transmitir mostra o andamento')
  assert.equal(enviando.disabled, true)
  assert.equal(botao('Voltar')?.disabled, true)
  apertarEscape()
  await act(async () => {})
  assert.equal(dialogoAberto(), true)
  assert.equal(fechou.length, 0, 'Escape não chama o fechamento')
  await act(async () => { liberar({ ok: true, devolucao: devolucao({ status: 'Processando' }) }) })
})

test('recusa: mostra o motivo, oferece corrigir e transmitir de novo, e não oferece descartar', async () => {
  resposta = async () => ({ ok: false, error: 'A devolução não foi autorizada: 539: Duplicidade', devolucao: devolucao({ motivoStatus: '539: Duplicidade' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const texto = textoDaTela()
  assert.match(texto, /A devolução não foi autorizada\./)
  assert.match(texto, /539: Duplicidade/)
  assert.ok(botao('Corrigir e transmitir de novo'))
  assert.equal(botao('Descartar tentativa'), undefined)
})

test('recusa pela Nota Gateway (POST 4xx): o título não diz que foi a SEFAZ, e o motivo da NG aparece', async () => {
  const motivo = 'Nota Gateway recusou a nota: Campo obrigatório ausente'
  resposta = async () => ({ ok: false, error: motivo, devolucao: devolucao({ motivoStatus: motivo }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const texto = textoDaTela()
  assert.match(texto, /A devolução não foi autorizada\./)
  assert.doesNotMatch(texto, /SEFAZ/)
  assert.match(texto, /Campo obrigatório ausente/)
})

test('autorizada: mostra o número e a série da devolução e não oferece transmitir de novo', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Autorizada', numero: '9001', serie: '1' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  assert.match(textoDaTela(), /Devolução NF 9001 · série 1/)
  assert.equal(botao('Transmitir devolução'), undefined)
})

test('devolução já autorizada na NF: abre no resultado, sem formulário', async () => {
  const autorizada = devolucao({ status: 'Autorizada', numero: '9001', serie: '1' })
  await abrir(previaDaNota({ devolucoes: [autorizada] }))
  assert.match(textoDaTela(), /Devolução NF 9001 · série 1/)
  assert.equal(botao('Transmitir devolução'), undefined)
})

test('andamento na Nota Gateway: diz que ainda não respondeu e não oferece transmitir de novo', async () => {
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  assert.match(textoDaTela(), /A Nota Gateway ainda não respondeu/)
  assert.equal(botao('Transmitir devolução'), undefined)
  assert.equal(botao('Corrigir e transmitir de novo'), undefined)
})

test('5xx ou rede no servidor com a devolução já Enviando: diz que a NG ainda não respondeu, sem "Tente de novo"', async () => {
  resposta = async () => ({ ok: false, error: 'Não foi possível concluir. Tente de novo.', devolucao: devolucao({ status: 'Enviando' }) })
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const texto = textoDaTela()
  assert.match(texto, /A Nota Gateway ainda não respondeu/)
  assert.doesNotMatch(texto, /Tente de novo/)
  assert.equal(botao('Transmitir devolução'), undefined)
})

test('a action não responde (o envio pode ter ido): não mostra "Tente de novo" nem oferece transmitir', async () => {
  resposta = async () => { throw new Error('conexão caiu') }
  const { preencher, clique } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  const texto = textoDaTela()
  assert.match(texto, /Não foi possível confirmar o envio\. Feche e abra de novo para ver a situação da devolução\./)
  assert.doesNotMatch(texto, /Tente de novo/)
  assert.equal(botao('Transmitir devolução'), undefined)
  assert.equal(botao('Corrigir e transmitir de novo'), undefined)
})

test('o servidor recusa a devolução agora (frase dele): o botão de transmitir fica desabilitado e nada é enviado', async () => {
  const frase = 'Esta NF foi cancelada ou recusada: não há o que devolver'
  const { preencher, clique } = await abrir(previaDaNota({ podeEmitir: frase }))
  assert.match(textoDaTela(), new RegExp(frase))
  assert.equal(botao('Transmitir devolução')?.disabled, true)
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  assert.equal(chamadas.transmitir.length, 0)
})

test('andamento: Consultar mostra o que a Nota Gateway respondeu agora (autorizada, com número e série)', async () => {
  consulta = async () => ({ ok: true, devolucao: devolucao({ status: 'Autorizada', numero: '9001', serie: '1' }) })
  const { clique } = await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Processando' })] }))
  assert.match(textoDaTela(), /A Nota Gateway ainda não respondeu/)
  await clique('Consultar')
  assert.deepEqual(chamadas.consultar, [['dev-1']])
  assert.match(textoDaTela(), /Devolução NF 9001 · série 1/)
  assert.equal(botao('Consultar'), undefined)
})

test('andamento: Consultar que volta recusada mostra a recusa, oferece corrigir e não oferece descartar', async () => {
  consulta = async () => ({ ok: true, devolucao: devolucao({ status: 'Negada', motivoStatus: '539: Duplicidade' }) })
  const { clique } = await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Processando' })] }))
  await clique('Consultar')
  assert.match(textoDaTela(), /A devolução não foi autorizada\./)
  assert.ok(botao('Corrigir e transmitir de novo'))
  assert.equal(botao('Descartar tentativa'), undefined)
})

test('NF bloqueada por outro motivo, com devolução em andamento: Consultar que volta recusada mantém o bloqueio e Transmitir segue desabilitado', async () => {
  consulta = async () => ({ ok: true, devolucao: devolucao({ status: 'Negada', motivoStatus: '539: Duplicidade' }) })
  const frase = 'Esta NF está em cancelamento: não dá para devolver agora'
  const { clique } = await abrir(previaDaNota({ podeEmitir: frase, devolucoes: [devolucao({ status: 'Processando' })] }))
  await clique('Consultar')
  assert.match(textoDaTela(), /A devolução não foi autorizada\./)
  assert.match(textoDaTela(), new RegExp(frase))
  assert.equal(botao('Corrigir e transmitir de novo')?.disabled, true)
})

test('enquanto a consulta confere com a Nota Gateway, os botões ficam travados, Escape não fecha e um segundo clique não manda outra consulta', async () => {
  let liberar!: (r: Resultado) => void
  consulta = () => new Promise(r => { liberar = r })
  const fechou: boolean[] = []
  const { clique, act } = await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Processando' })] }), () => fechou.push(true))
  await clique('Consultar')
  await clique('Consultar')
  assert.equal(botao('Consultar')?.disabled, true)
  assert.equal(botao('Fechar')?.disabled, true)
  apertarEscape()
  await act(async () => {})
  assert.equal(dialogoAberto(), true)
  assert.equal(fechou.length, 0, 'Escape não chama o fechamento')
  assert.equal(chamadas.consultar.length, 1, 'o segundo clique não chega à action')
  await act(async () => { liberar({ ok: true, devolucao: devolucao({ status: 'Processando' }) }) })
})

const ha20Minutos = new Date(Date.now() - 20 * 60 * 1000).toISOString()
const haUmMinuto = new Date(Date.now() - 60 * 1000).toISOString()

test('Enviando há mais de 15 min: descartar pede confirmação, e só a confirmação manda o id à action', async () => {
  descarte = async () => ({ ok: true, devolucao: devolucao({ status: 'Descartada' }) })
  const { clique } = await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: ha20Minutos, podeDescartar: true })] }))
  await clique('Descartar tentativa')
  assert.deepEqual(chamadas.descartar, [], 'antes da confirmação, nada é descartado')
  await clique('Descartar tentativa')
  assert.deepEqual(chamadas.descartar, [['dev-1']])
})

test('Enviando há menos de 15 min: sem descartar, só Consultar', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: haUmMinuto })] }))
  assert.equal(botao('Descartar tentativa'), undefined)
  assert.ok(botao('Consultar'))
})

test('o botão de descartar segue o podeDescartar do servidor: com ele verdadeiro, o botão aparece mesmo com envio recém-feito', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: agora, podeDescartar: true })] }))
  assert.ok(botao('Descartar tentativa'))
})

test('o botão de descartar segue o podeDescartar do servidor: com ele falso, some mesmo com envio de 20 minutos', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: ha20Minutos, podeDescartar: false })] }))
  // assert.ok e não equal: a falha de equal tenta imprimir o elemento do jsdom e trava por minutos.
  assert.ok(!botao('Descartar tentativa'), 'com podeDescartar falso o botão não aparece')
  assert.ok(botao('Consultar'))
})

test('enquanto o descarte confere com a Nota Gateway, os botões ficam travados e Escape não fecha o diálogo', async () => {
  let liberar!: (r: Resultado) => void
  descarte = () => new Promise(r => { liberar = r })
  const fechou: boolean[] = []
  const { clique, act } = await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: ha20Minutos, podeDescartar: true })] }), () => fechou.push(true))
  await clique('Descartar tentativa')
  await clique('Descartar tentativa')
  assert.equal(botao('Descartar tentativa')?.disabled, true)
  assert.equal(botao('Fechar')?.disabled, true)
  apertarEscape()
  await act(async () => {})
  assert.equal(dialogoAberto(), true)
  assert.equal(fechou.length, 0, 'Escape não chama o fechamento')
  await act(async () => { liberar({ ok: true, devolucao: devolucao({ status: 'Descartada' }) }) })
})

test('descartada: a tela diz que a tentativa foi descartada, sem o aviso de devolução existente, e Transmitir volta a valer', async () => {
  descarte = async () => ({ ok: true, devolucao: devolucao({ status: 'Descartada', motivoStatus: 'Tentativa descartada: não chegou à Nota Gateway' }) })
  resposta = async () => ({ ok: true, devolucao: devolucao({ status: 'Processando' }) })
  const { clique, preencher } = await abrir(previaDaNota({
    podeEmitir: 'Já existe uma devolução desta nota', devolucoes: [devolucao({ status: 'Enviando', enviandoDesde: ha20Minutos, podeDescartar: true })],
  }))
  await clique('Descartar tentativa')
  await clique('Descartar tentativa')
  assert.match(textoDaTela(), /A tentativa foi descartada/)
  assert.doesNotMatch(textoDaTela(), /Já existe uma devolução desta nota/)
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  assert.equal(botao('Transmitir devolução')?.disabled, false)
  await clique('Transmitir devolução')
  assert.equal(chamadas.transmitir.length, 1)
})

const linkDeBaixar = (texto: string) => [...document.querySelectorAll('a')].find(a => (a.textContent ?? '').trim() === texto)

test('autorizada com os links do servidor: Baixar PDF (DANFE) e Baixar XML apontam para eles', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({
    status: 'Autorizada', numero: '9001', serie: '1', linkDanfe: 'https://nf.exemplo/danfe.pdf', linkXml: 'https://nf.exemplo/nota.xml',
  })] }))
  assert.equal(linkDeBaixar('Baixar PDF (DANFE)')?.getAttribute('href'), 'https://nf.exemplo/danfe.pdf')
  assert.equal(linkDeBaixar('Baixar XML')?.getAttribute('href'), 'https://nf.exemplo/nota.xml')
})

test('autorizada sem link (devolução antiga): mostra o número e a série, sem botão de baixar', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Autorizada', numero: '9001', serie: '1' })] }))
  assert.match(textoDaTela(), /Devolução NF 9001 · série 1/)
  assert.equal(linkDeBaixar('Baixar PDF (DANFE)'), undefined)
  assert.equal(linkDeBaixar('Baixar XML'), undefined)
})

test('formulário da primeira devolução: mostra o bloco NF original e o título Devolver NF', async () => {
  await abrir(previaDaNota())
  assert.match(textoDaTela(), /NF original/)
  assert.match(textoDaTela(), /Devolver NF 1234/)
})

test('recusada: título Devolução da NF, com o bloco NF original e a correção no formulário', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Negada', motivoStatus: '539: Duplicidade' })] }))
  assert.match(textoDaTela(), /Devolução da NF 1234/)
  assert.match(textoDaTela(), /NF original/)
  assert.ok(botao('Corrigir e transmitir de novo'), 'a correção abre com o formulário')
})

test('recusada com 539 (número já usado): manda pedir a um Admin Geral para acertar a numeração, sem mandar corrigir campos; outra recusa continua mandando corrigir', async () => {
  const CORRIJA = 'Corrija os campos e transmita de novo.'
  const FRASE_539 = 'O número desta nota já foi usado em outra. Peça a um Admin Geral para acertar a numeração da NF-e em Admin › Notas fiscais e transmita de novo. Se voltar a mesma recusa, é preciso pedir à Nota Gateway.'
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Negada', motivoStatus: '539 - Rejeição: Duplicidade de NF-e' })] }))
  assert.ok(textoDaTela().includes(FRASE_539) && !textoDaTela().includes(CORRIJA))
  assert.ok(textoDaTela().includes('539 - Rejeição: Duplicidade de NF-e'), 'o motivo da SEFAZ continua na tela')
  await montados.pop()!()

  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Negada', motivoStatus: '225 - Falha no Schema' })] }))
  assert.ok(textoDaTela().includes(CORRIJA) && !textoDaTela().includes('acertar a numeração'))
})

test('recusada: selo Não autorizada e a linha Nota Gateway com o status que a NG devolveu', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Denegada', motivoStatus: '301: Uso denegado' })] }))
  assert.match(textoDaTela(), /Não autorizada/)
  assert.match(textoDaTela(), /Nota Gateway: Denegada/)
})

/** A linha "Nota Gateway: <status>" da tela; o status vai dentro do próprio elemento, como no cartão. */
const linhaDaNotaGateway = (texto: string) => [...document.querySelectorAll('span')].find(s => s.textContent === texto)

test('recusada: o status da Nota Gateway sai em font-mono, como no cartão', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Denegada', motivoStatus: '301: Uso denegado' })] }))
  assert.equal(linhaDaNotaGateway('Nota Gateway: Denegada')?.querySelector('.font-mono')?.textContent, 'Denegada')
})

test('autorizada: o status da Nota Gateway sai em font-mono, como no cartão', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Autorizada', numero: '9001', serie: '1' })] }))
  assert.equal(linhaDaNotaGateway('Nota Gateway: Autorizada')?.querySelector('.font-mono')?.textContent, 'Autorizada')
})

test('recusada: Recusada em com enviandoDesde no dia e hora de Brasília (23:30 de 11/12 é 02:30 de 12/12 em UTC)', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Negada', motivoStatus: '539: Duplicidade', enviandoDesde: '2026-12-12T02:30:00.000Z' })] }))
  assert.match(textoDaTela(), /Recusada em 11\/12 às 23:30/)
  assert.doesNotMatch(textoDaTela(), /Tentativa de/)
})

test('autorizada: título Devolução da NF e sem o bloco NF original', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Autorizada', numero: '9001', serie: '1' })] }))
  assert.match(textoDaTela(), /Devolução da NF 1234/)
  assert.doesNotMatch(textoDaTela(), /NF original/)
})

test('autorizada: selo Autorizada, Autorizada em no dia e hora de Brasília (23:30 de 11/12) e a linha Nota Gateway', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Autorizada', numero: '9001', serie: '1', dataAutorizacao: '2026-12-12T02:30:00.000Z' })] }))
  // A linha "Nota Gateway" também tem um span "Autorizada"; o selo é o que leva as classes do selo.
  const selo = [...document.querySelectorAll('span')]
    .find(s => s.textContent === 'Autorizada' && s.className.includes(seloDoStatus('Autorizada').classes))
  assert.ok(selo, 'o selo Autorizada aparece')
  assert.match(textoDaTela(), /Autorizada em 11\/12 às 23:30/)
  assert.match(textoDaTela(), /Nota Gateway: Autorizada/)
})

test('autorizada sem data gravada: nenhuma linha Autorizada em vazia, e a linha Nota Gateway segue', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Autorizada', numero: '9001', serie: '1', dataAutorizacao: null })] }))
  assert.doesNotMatch(textoDaTela(), /Autorizada em/)
  assert.match(textoDaTela(), /Nota Gateway: Autorizada/)
})

test('andamento: sem o bloco NF original e com a frase de que a Nota Gateway ainda não respondeu', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Processando' })] }))
  assert.match(textoDaTela(), /A Nota Gateway ainda não respondeu/)
  assert.doesNotMatch(textoDaTela(), /NF original/)
})

test('transmitindo: sem o bloco NF original enquanto a Nota Gateway responde', async () => {
  let liberar!: (r: Resultado) => void
  resposta = () => new Promise(r => { liberar = r })
  const { preencher, clique, act } = await abrir(previaDaNota())
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  assert.ok(botao('Transmitindo…'), 'o botão mostra o envio em andamento')
  assert.doesNotMatch(textoDaTela(), /NF original/)
  await act(async () => { liberar({ ok: true, devolucao: devolucao({ status: 'Processando' }) }) })
})

test('descartada com novo formulário: o bloco NF original volta junto com o formulário', async () => {
  await abrir(previaDaNota({ devolucoes: [devolucao({ status: 'Descartada', motivoStatus: 'Tentativa descartada: não chegou à Nota Gateway' })] }))
  assert.match(textoDaTela(), /NF original/)
  assert.ok(botao('Transmitir devolução'), 'o formulário para nova tentativa está na tela')
})
