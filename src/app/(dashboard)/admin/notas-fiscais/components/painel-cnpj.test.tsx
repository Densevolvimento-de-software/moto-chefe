// Painel do CNPJ de Notas fiscais (#628, PR21): o que ele mostra e o que cada gravação, a leitura da Nota Gateway e o envio da logo levam ao
// servidor. As ações do servidor e o aviso são a fronteira de fora; o painel abre pela lista, como no uso.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, apertarEscape, botao, clicar, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { FRASE_CADASTRO_NAO_LIDO } from '@/lib/notagateway/avisos-cadastro'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Pedido = Record<string, unknown>
const credencial = mock.fn(async (_d: Pedido): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> => ({ ok: true }))
const regra = mock.fn(async (_d: Pedido): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> => ({ ok: true }))
const previa = mock.fn(async (_fd: FormData) => ({ ok: true as const, dataUrl: 'data:image/png;base64,AAAA', kb: 7 }))
const envio = mock.fn(async (_fd: FormData): Promise<{ ok: true; kb: number } | { ok: false; erro: string }> => ({ ok: true, kb: 7 }))
const SEM_NOVIDADE: SituacaoNaNg = { ok: true, aviso: null, simples: null }
const situacao = mock.fn(async (_grupoId: string, _cnpjGrupoId: string): Promise<SituacaoNaNg> => SEM_NOVIDADE)
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', {
    namedExports: {
      salvarCredencialAction: (d: Pedido) => credencial(d), salvarRegraAction: (d: Pedido) => regra(d), situacaoNaNgAction: (g: string, c: string) => situacao(g, c),
      previaLogoDanfeAction: (fd: FormData) => previa(fd), enviarLogoDanfeAction: (fd: FormData) => envio(fd),
    },
  }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [credencial, regra, situacao, previa, envio, ...Object.values(toast)]) { m.mock.resetCalls(); m.mock.restore() }
  for (const d of montados.splice(0)) await d()
})

const linha = (o: Partial<LinhaCnpj>): LinhaCnpj => ({
  cnpjGrupoId: 'c', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: null, ambienteGravado: o.ng?.ambiente ?? null, regra: false, valoresDaRegra: null,
  siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [], ...o,
})

const REGRA_A: NonNullable<LinhaCnpj['valoresDaRegra']> = {
  naturezaOperacao: 'Venda A', cfopInterno: '5405', cstIcmsInterno: '60', cfopInterestadual: '6404', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12.00',
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000', cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '', origemFixa: '0', ibptFederal: '31.60', ibptEstadual: '',
}
const REGRA_EM_BRANCO = Object.fromEntries(Object.keys(REGRA_A).map(k => [k, ''])) as typeof REGRA_A

// O grupo g1 tem 2 CNPJs: o A já configurado (A1 válido, produção, com regra) e o B sem nada. O grupo g2 tem o C, com A1 vencido, em homologação e sem regra;
// o certificado do C é de outro CNPJ da mesma raiz (a regra do A1 aceita), não do CNPJ da linha.
const A = linha({
  cnpjGrupoId: 'cnpj-a', cnpj: '11111111000111', a1: { titular: 'Vale Motos Ltda', cnpj: '11111111000111', uf: 'MG', validoAte: '2027-10-14', valido: true },
  ng: { ambiente: 'Producao' }, regra: true, valoresDaRegra: REGRA_A, siteDanfe: 'www.a.com.br', logoEnviadaEm: '2026-12-02T15:00:00.000Z', logoEnviadaPor: 'Ana',
  fichas: { total: 5, comFicha: 3 },
})
const B = linha({ cnpjGrupoId: 'cnpj-b', cnpj: '11111111000292' })
const C = linha({
  cnpjGrupoId: 'cnpj-c', cnpj: '33333333000133', a1: { titular: 'Exemplo Comércio Ltda', cnpj: '33333333000214', uf: 'SP', validoAte: '2026-11-30', valido: false }, ng: { ambiente: 'Homologacao' },
  fichas: { total: 2, comFicha: 2 },
})
const GRUPOS: GrupoDaTela[] = [
  { grupoId: 'g1', grupoNome: 'Grupo Um', contaNome: 'Rede', cnpjs: [A, B] },
  { grupoId: 'g2', grupoNome: 'Grupo Dois', contaNome: 'Rede', cnpjs: [C] },
]

const LINKS = { 'cnpj-a': 'https://storage.teste.invalid/a.png' }
const props = (o: { grupos?: GrupoDaTela[]; links?: Record<string, string>; podeEditarCredencial?: boolean } = {}) => ({ grupos: GRUPOS, links: LINKS, mostrarRede: false, podeEditarCredencial: true, ...o })

async function montar(grupos = GRUPOS, podeEditarCredencial = true) {
  const { ListaCnpjs } = await import('./lista-cnpjs')
  const t = await montarDialogo(ListaCnpjs, props({ grupos, podeEditarCredencial }))
  montados.push(t.desmontar)
  return t
}
type Tela = Awaited<ReturnType<typeof montar>>

const abrir = (t: Tela, cnpjFormatado: string) =>
  t.act(async () => { clicar(document.querySelector(`button[aria-label="Configurar ${cnpjFormatado}"]`)); await esperar(50) })

/** O campo do rótulo dado: o rótulo e o campo ficam no mesmo bloco. */
const campo = (rotulo: string) =>
  [...document.querySelectorAll('label')].find(l => l.textContent === rotulo)?.parentElement?.querySelector('input, select') as HTMLInputElement | HTMLSelectElement | undefined

const digitar = (t: Tela, rotulo: string, valor: string) => t.act(async () => {
  const el = campo(rotulo)
  assert.ok(el, `campo ${rotulo}`)
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, valor)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
})

const pedidos = (m: typeof credencial) => m.mock.calls.map(c => c.arguments[0])

test('P7: o painel do 2º CNPJ do grupo manda o grupo e o CNPJ dele ao gravar a credencial e a regra, e a regra sem o CRT', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0002-92')
  await t.clique('Cadastrar')
  await digitar(t, 'Id da empresa na Nota Gateway', 'EMPRESA-B')
  await t.clique('Salvar credencial')
  assert.deepEqual(pedidos(credencial), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-b', empresaId: 'EMPRESA-B', ambiente: 'Homologacao' }])

  await digitar(t, 'Natureza da operação', 'Venda B')
  await t.clique('Salvar tributação')
  assert.deepEqual(pedidos(regra), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-b', ...REGRA_EM_BRANCO, naturezaOperacao: 'Venda B' }])
})

test('P7: o painel do CNPJ de outro grupo manda o grupo dele; o ambiente e a regra que o servidor mandou aparecem no formulário', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  assert.equal((campo('Ambiente') as HTMLSelectElement).value, 'Producao')
  assert.equal((campo('Natureza da operação') as HTMLInputElement).value, 'Venda A')
  await t.clique('Salvar tributação')
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

  await abrir(t, '33.333.333/0001-33')
  assert.equal((campo('Ambiente') as HTMLSelectElement).value, 'Homologacao')
  await t.clique('Salvar tributação')
  assert.deepEqual(pedidos(regra).map(p => [p.grupoId, p.cnpjGrupoId, p.naturezaOperacao]), [['g1', 'cnpj-a', 'Venda A'], ['g2', 'cnpj-c', '']])
})

test('TC: o sócio vê a credencial só para leitura e tem o botão da regra; o admin_geral tem os dois botões; nenhum dos dois tem o envio do certificado', async () => {
  const socio = await montar(GRUPOS, false)
  await abrir(socio, '11.111.111/0001-11')
  const doSocio = textoDaTela()
  for (const texto of ['Empresa na Nota Gateway: cadastrada', 'Ambiente: Produção (nota valendo)', 'Só o Admin Geral altera a credencial da Nota Gateway.']) assert.ok(doSocio.includes(texto), texto)
  assert.equal(botao('Salvar credencial'), undefined)
  assert.equal(campo('Ambiente'), undefined)
  assert.ok(botao('Salvar tributação'), 'o sócio tem o botão da regra')
  assert.equal(document.querySelector('input[type="file"]'), null)
  await socio.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)
  await socio.desmontar()

  const geral = await montar(GRUPOS, true)
  await abrir(geral, '11.111.111/0001-11')
  assert.ok(botao('Salvar credencial') && botao('Trocar') && botao('Salvar tributação'))
  assert.ok(campo('Ambiente'))
  assert.ok(!textoDaTela().includes('Só o Admin Geral altera'))
  assert.equal(document.querySelector('input[type="file"]'), null)
})

test('R1: CNPJ sem regra abre em branco e diz que o MOVA não copia a de outro; com regra mostra os valores dela; o painel não tem o seletor de CRT', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0002-92')
  assert.ok(textoDaTela().includes('Sem regra cadastrada. Preencha do zero: o MOVA não copia a regra de outro CNPJ.'))
  assert.equal((campo('Natureza da operação') as HTMLInputElement).value, '')
  assert.equal(campo('CRT do emitente'), undefined)
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

  await abrir(t, '11.111.111/0001-11')
  assert.ok(!textoDaTela().includes('Sem regra cadastrada'))
  assert.deepEqual(['Natureza da operação', 'CFOP', 'Alíquota COFINS (%)'].map(r => (campo(r) as HTMLInputElement).value), ['Venda A', '5405', '3.0000'])
})

test('a recusa do servidor ao gravar a regra vira aviso de erro, e o que foi digitado fica', async () => {
  regra.mock.mockImplementation(async () => ({ ok: false, erro: 'Recusa do servidor' }))
  const t = await montar()
  await abrir(t, '11.111.111/0002-92')
  await digitar(t, 'Natureza da operação', 'Venda B')
  await t.clique('Salvar tributação')
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['Recusa do servidor'])
  assert.equal(toast.success.mock.callCount(), 0)
  assert.equal((campo('Natureza da operação') as HTMLInputElement).value, 'Venda B')
})

test('quando o servidor manda a linha do CNPJ com a empresa e a regra gravadas, o painel aberto e a lista passam a mostrá-las', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0002-92')
  assert.ok(textoDaTela().includes('ainda não cadastrada') && textoDaTela().includes('Sem regra cadastrada'))
  const gravado = { ...B, ng: { ambiente: 'Producao' as const }, regra: true, valoresDaRegra: { ...REGRA_A, naturezaOperacao: 'Venda B' } }
  await t.redesenhar(props({ grupos: [{ ...GRUPOS[0], cnpjs: [A, gravado] }, GRUPOS[1]] }))
  assert.ok(botao('Trocar'), 'a empresa passou a estar cadastrada')
  assert.ok(!textoDaTela().includes('Sem regra cadastrada'))
  const linhaB = [...document.querySelectorAll('tbody tr')].find(tr => (tr.textContent ?? '').includes('11.111.111/0002-92'))!
  assert.deepEqual([...linhaB.querySelectorAll('td')].slice(2, 4).map(td => td.textContent), ['Produção', 'Cadastrada'])
})

test('o painel diz o titular, o CNPJ do certificado, a UF e a validade do A1 do próprio CNPJ; sem A1 diz onde enviar, e o A1 do outro CNPJ do grupo não vale', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  assert.ok(textoDaTela().includes('Certificado A1Vale Motos Ltda · CNPJ 11.111.111/0001-11 · MG · válido até 14/10/2027'))
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

  await abrir(t, '33.333.333/0001-33')
  assert.ok(textoDaTela().includes('Exemplo Comércio Ltda · CNPJ 33.333.333/0002-14 · SP · venceu em 30/11/2026'))
  assert.ok(!textoDaTela().includes('CNPJ 33.333.333/0001-33'), 'o CNPJ do certificado, não o da linha')
  await t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

  await abrir(t, '11.111.111/0002-92')
  assert.ok(textoDaTela().includes('Certificado A1Nenhum certificado cadastrado para este CNPJ. Envie em Configuração > Certificados.'))
  assert.ok(!textoDaTela().includes('Vale Motos Ltda'))
  assert.equal(botao('Enviar certificado'), undefined)
  assert.equal(document.querySelector('input[type="file"]'), null)
})

const fecharEEsperar = (t: Tela) => t.clique('Fechar', DEPOIS_DA_ANIMACAO_MS)

test('N13: montar a lista não lê a Nota Gateway; o painel do CNPJ com empresa lê uma vez, com o grupo e o CNPJ dele; o do CNPJ sem empresa não lê', async () => {
  const t = await montar()
  assert.equal(situacao.mock.callCount(), 0)
  await abrir(t, '11.111.111/0002-92')
  assert.equal(situacao.mock.callCount(), 0, 'B não tem empresa')
  await fecharEEsperar(t)

  await abrir(t, '33.333.333/0001-33')
  assert.deepEqual(situacao.mock.calls.map(c => c.arguments), [['g2', 'cnpj-c']])
  await t.redesenhar(props())
  assert.equal(situacao.mock.callCount(), 1, 'desenhar de novo não lê de novo')
})

test('a situação lida na Nota Gateway aparece no painel: o aviso e o Simples Nacional (Sim, Não ou nada); NG fora mostra a frase e o resto do painel segue', async () => {
  const t = await montar()
  const abrirEVer = async (cnpjFormatado: string, resposta: () => Promise<SituacaoNaNg>) => {
    situacao.mock.mockImplementationOnce(resposta)
    await abrir(t, cnpjFormatado)
    const tela = textoDaTela()
    await fecharEEsperar(t)
    return tela
  }
  const com = await abrirEVer('33.333.333/0001-33', async () => ({ ok: true, aviso: 'AVISO DA NG', simples: true }))
  assert.ok(com.includes('AVISO DA NG') && com.includes('Simples Nacional na NG: Sim'))
  const nao = await abrirEVer('11.111.111/0001-11', async () => ({ ok: true, aviso: null, simples: false }))
  assert.ok(nao.includes('Simples Nacional na NG: Não') && !nao.includes('AVISO'))
  const nada = await abrirEVer('33.333.333/0001-33', async () => SEM_NOVIDADE)
  assert.ok(!nada.includes('Simples Nacional na NG'))
  const recusa = await abrirEVer('11.111.111/0001-11', async () => ({ ok: false, erro: 'Frase do servidor' }))
  assert.ok(recusa.includes('Frase do servidor') && recusa.includes('Salvar tributação'))
  const caiu = await abrirEVer('33.333.333/0001-33', async () => { throw new Error('ERRO-BRUTO-DO-FETCH') })
  assert.ok(caiu.includes(FRASE_CADASTRO_NAO_LIDO) && !caiu.includes('ERRO-BRUTO-DO-FETCH') && caiu.includes('Salvar tributação'))
})

test('trocar de CNPJ com o painel aberto não leva o rascunho nem a situação da Nota Gateway do anterior', async () => {
  situacao.mock.mockImplementationOnce(async () => ({ ok: true, aviso: 'AVISO DO A', simples: true }), 0)
  situacao.mock.mockImplementationOnce(() => new Promise<SituacaoNaNg>(() => {}), 1)
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  await t.clique('Trocar')
  await digitar(t, 'Id da empresa na Nota Gateway', 'EMPRESA-DO-A')
  await digitar(t, 'Natureza da operação', 'RASCUNHO DO A')
  assert.ok(textoDaTela().includes('AVISO DO A'))

  await abrir(t, '33.333.333/0001-33')
  assert.equal((campo('Natureza da operação') as HTMLInputElement).value, '')
  assert.equal(campo('Id da empresa na Nota Gateway'), undefined, 'o campo da empresa recomeça fechado')
  assert.ok(!textoDaTela().includes('AVISO DO A') && !textoDaTela().includes('Simples Nacional na NG'))
})

test('a resposta atrasada da Nota Gateway de um CNPJ não aparece no painel do outro', async () => {
  const respostas = new Map<string, (r: SituacaoNaNg) => void>()
  situacao.mock.mockImplementation((_g, cnpjGrupoId) => new Promise<SituacaoNaNg>(resolver => { respostas.set(cnpjGrupoId, resolver) }))
  const { PainelCnpj } = await import('./painel-cnpj')
  // O mesmo painel recebe outro CNPJ, sem o `key` da lista: só a guarda da leitura separa as duas respostas.
  const t = await montarDialogo(PainelCnpj, { grupoId: 'g1', c: A, logoUrl: null, podeEditarCredencial: true })
  montados.push(t.desmontar)
  await t.redesenhar({ grupoId: 'g2', c: C, logoUrl: null, podeEditarCredencial: true })
  await t.act(async () => { respostas.get('cnpj-c')!({ ok: true, aviso: 'AVISO DO C', simples: null }) })
  await t.act(async () => { respostas.get('cnpj-a')!({ ok: true, aviso: 'AVISO DO A', simples: true }) })
  assert.ok(textoDaTela().includes('AVISO DO C'))
  assert.ok(!textoDaTela().includes('AVISO DO A') && !textoDaTela().includes('Simples Nacional na NG'))
})

const escolherOpcao = (t: Tela, rotulo: string, valor: string) => t.act(async () => {
  const el = campo(rotulo) as HTMLSelectElement
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(el, valor)
  el.dispatchEvent(new window.Event('change', { bubbles: true }))
})

test('trocar a empresa do CNPJ com o painel aberto lê a Nota Gateway de novo, uma vez, e mostra só a situação da empresa nova', async () => {
  situacao.mock.mockImplementationOnce(async () => ({ ok: true, aviso: 'AVISO DA EMPRESA ANTIGA', simples: true }), 0)
  situacao.mock.mockImplementationOnce(async () => ({ ok: true, aviso: 'AVISO DA EMPRESA NOVA', simples: false }), 1)
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  assert.ok(textoDaTela().includes('AVISO DA EMPRESA ANTIGA') && textoDaTela().includes('Simples Nacional na NG: Sim'))
  await t.clique('Trocar')
  await digitar(t, 'Id da empresa na Nota Gateway', 'EMPRESA-NOVA')
  await t.clique('Salvar credencial')
  assert.deepEqual(situacao.mock.calls.map(c => c.arguments), [['g1', 'cnpj-a'], ['g1', 'cnpj-a']])
  const tela = textoDaTela()
  assert.ok(tela.includes('AVISO DA EMPRESA NOVA') && tela.includes('Simples Nacional na NG: Não'))
  assert.ok(!tela.includes('AVISO DA EMPRESA ANTIGA') && !tela.includes('Simples Nacional na NG: Sim'))
})

test('salvar só o ambiente da credencial não lê a Nota Gateway de novo', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  await escolherOpcao(t, 'Ambiente', 'Homologacao')
  await t.clique('Salvar credencial')
  assert.deepEqual(pedidos(credencial), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-a', empresaId: '', ambiente: 'Homologacao' }])
  assert.equal(situacao.mock.callCount(), 1)
})

test('credencial antiga sem empresa: o formulário abre no ambiente gravado, e cadastrar a empresa manda esse ambiente', async () => {
  const t = await montar([{ ...GRUPOS[0], cnpjs: [A, { ...B, ambienteGravado: 'Producao' }] }, GRUPOS[1]])
  await abrir(t, '11.111.111/0002-92')
  assert.equal((campo('Ambiente') as HTMLSelectElement).value, 'Producao')
  await t.clique('Cadastrar')
  await digitar(t, 'Id da empresa na Nota Gateway', 'EMPRESA-B')
  await t.clique('Salvar credencial')
  assert.deepEqual(pedidos(credencial), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-b', empresaId: 'EMPRESA-B', ambiente: 'Producao' }])
})

test('o primeiro cadastro da empresa do CNPJ lê a Nota Gateway uma vez só, também quando a lista nova chega antes de a gravação voltar', async () => {
  let gravacaoVolta!: () => void
  credencial.mock.mockImplementationOnce(() => new Promise<{ ok: true }>(resolver => { gravacaoVolta = () => resolver({ ok: true }) }))
  const t = await montar()
  await abrir(t, '11.111.111/0002-92')
  await t.clique('Cadastrar')
  await digitar(t, 'Id da empresa na Nota Gateway', 'EMPRESA-B')
  await t.clique('Salvar credencial')
  assert.equal(situacao.mock.callCount(), 0, 'sem empresa, nada a ler')
  const comEmpresa = { ...B, ng: { ambiente: 'Homologacao' as const } }
  await t.redesenhar(props({ grupos: [{ ...GRUPOS[0], cnpjs: [A, comEmpresa] }, GRUPOS[1]] }))
  await t.act(async () => { gravacaoVolta(); await esperar(50) })
  assert.deepEqual(situacao.mock.calls.map(c => c.arguments), [['g1', 'cnpj-b']])
})

/** Escolhe o arquivo no diálogo aberto: a prévia sai ao escolher. O foco passa antes ao campo do arquivo, como no clique do usuário (o do site refaz a prévia ao perder o foco). */
const escolherArquivo = (t: Tela) => t.act(async () => {
  // Só o campo do diálogo: o painel pode ter o campo do certificado A1 fora dele.
  const campoArquivo = document.querySelector('[data-slot="dialog-content"] input[type="file"]') as HTMLInputElement
  campoArquivo.focus()
  Object.defineProperty(campoArquivo, 'files', { value: [new File(['x'], 'logo.png', { type: 'image/png' })], configurable: true })
  campoArquivo.dispatchEvent(new window.Event('change', { bubbles: true }))
  await esperar(50)
})
const doForm = (fd: FormData) => ({ grupoId: fd.get('grupoId'), cnpjGrupoId: fd.get('cnpjGrupoId'), site: fd.get('site') })

test('a logo do CNPJ: miniatura, quando e quem enviou (hora de Brasília), ou "Nenhuma"; sem Nota Gateway no CNPJ, o aviso no lugar do botão', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  assert.equal(document.querySelector('img[alt="Logo de 11.111.111/0001-11"]')?.getAttribute('src'), LINKS['cnpj-a'])
  assert.ok(textoDaTela().includes('Enviada em 02/12/2026 12:00 por Ana'))
  assert.ok(botao('Trocar logo') && !botao('Enviar logo'))
  await fecharEEsperar(t)

  await abrir(t, '33.333.333/0001-33')
  assert.equal(document.querySelector('img'), null)
  assert.ok(textoDaTela().includes('Logo atual:Nenhuma') && botao('Enviar logo') && !textoDaTela().includes('Enviada em'))
  await fecharEEsperar(t)

  await abrir(t, '11.111.111/0002-92')
  assert.ok(textoDaTela().includes('Configure a Nota Gateway antes. Depois disso, o envio do logo fica disponível.'))
  assert.equal(botao('Enviar logo'), undefined)
  assert.equal(botao('Trocar logo'), undefined)
})

test('P7: o diálogo da logo manda o grupo e o CNPJ do painel na prévia e no envio, e o aviso de sucesso diz o CNPJ', async () => {
  const t = await montar()
  await abrir(t, '33.333.333/0001-33')
  await t.clique('Enviar logo')
  assert.ok(textoDaTela().includes('Enviar logo do DANFE · 33.333.333/0001-33'))
  await escolherArquivo(t)
  assert.deepEqual(previa.mock.calls.map(c => doForm(c.arguments[0])), [{ grupoId: 'g2', cnpjGrupoId: 'cnpj-c', site: '' }])
  await t.clique('Enviar para a nota fiscal')
  assert.deepEqual(envio.mock.calls.map(c => doForm(c.arguments[0])), [{ grupoId: 'g2', cnpjGrupoId: 'cnpj-c', site: '' }])
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Logo de 33.333.333/0001-33 enviada. Vale para as próximas notas.'])
})

test('enquanto o envio da logo está pendente, Escape, o X e Cancelar não fecham o diálogo, e a recusa chega a quem está olhando', async () => {
  let recusar!: () => void
  envio.mock.mockImplementationOnce(() => new Promise<{ ok: false; erro: string }>(resolver => { recusar = () => resolver({ ok: false, erro: 'Recusa do envio' }) }))
  const t = await montar()
  await abrir(t, '33.333.333/0001-33')
  await t.clique('Enviar logo')
  await escolherArquivo(t)
  await t.clique('Enviar para a nota fiscal')
  assert.equal(botao('Cancelar')?.disabled, true)
  for (const fechar of [apertarEscape, () => clicar(botao('Close')), () => clicar(botao('Cancelar'))]) {
    await t.act(async () => { fechar(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
    assert.ok(dialogoAberto(), 'o envio ainda não voltou')
  }
  await t.act(async () => { recusar(); await esperar(50) })
  assert.ok(textoDaTela().includes('Recusa do envio'))
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(!dialogoAberto(), 'com o envio terminado, Escape fecha')
})

test('com a prévia da logo ainda sem resposta, Escape fecha o diálogo', async () => {
  let responder!: () => void
  previa.mock.mockImplementationOnce(() => new Promise(resolver => { responder = () => resolver({ ok: true, dataUrl: 'data:image/png;base64,AAAA', kb: 7 }) }))
  const t = await montar()
  await abrir(t, '33.333.333/0001-33')
  await t.clique('Enviar logo')
  await escolherArquivo(t)
  assert.ok(textoDaTela().includes('Ajustando a imagem...'))
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(!dialogoAberto())
  await t.act(async () => { responder(); await esperar(50) })
  assert.equal(envio.mock.callCount(), 0)
})

test('P7: trocar a logo de um CNPJ do grupo com 2 CNPJs manda o CNPJ dele e o site gravado nele', async () => {
  const t = await montar()
  await abrir(t, '11.111.111/0001-11')
  await t.clique('Trocar logo')
  await escolherArquivo(t)
  assert.deepEqual(previa.mock.calls.map(c => doForm(c.arguments[0])), [{ grupoId: 'g1', cnpjGrupoId: 'cnpj-a', site: 'www.a.com.br' }])
})

test('quando o servidor manda a linha com a logo enviada e o link da miniatura, o painel aberto mostra a miniatura e a data', async () => {
  const t = await montar()
  await abrir(t, '33.333.333/0001-33')
  const enviada = { ...C, logoEnviadaEm: '2026-12-15T21:30:00.000Z', logoEnviadaPor: 'Bia' }
  await t.redesenhar(props({ grupos: [GRUPOS[0], { ...GRUPOS[1], cnpjs: [enviada] }], links: { ...LINKS, 'cnpj-c': 'https://storage.teste.invalid/c.png' } }))
  assert.equal(document.querySelector('img[alt="Logo de 33.333.333/0001-33"]')?.getAttribute('src'), 'https://storage.teste.invalid/c.png')
  assert.ok(textoDaTela().includes('Enviada em 15/12/2026 18:30 por Bia') && botao('Trocar logo'))
})

test('as fichas fiscais do estoque são as do CNPJ do painel: quantas motos têm ficha e, se faltam, quantas', async () => {
  const t = await montar()
  const fichas = async (cnpjFormatado: string) => {
    await abrir(t, cnpjFormatado)
    const tela = textoDaTela()
    await fecharEEsperar(t)
    return tela
  }
  const doA = await fichas('11.111.111/0001-11')
  assert.ok(doA.includes('Fichas fiscais do estoque3 de 5 motos2 sem ficha. Confira na emissão.'))
  const doC = await fichas('33.333.333/0001-33')
  assert.ok(doC.includes('Fichas fiscais do estoque2 de 2 motos') && !doC.includes('sem ficha'))
  const doB = await fichas('11.111.111/0002-92')
  assert.ok(doB.includes('Fichas fiscais do estoque0 de 0 motos') && !doB.includes('sem ficha'))
})
