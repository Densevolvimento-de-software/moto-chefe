// Teste de banco da página /admin/grupos/[id]/open-finance (#634, PR3a-2 B), contra o Postgres descartável: quem abre, em que grupo, o que
// aparece em cada linha e o que nunca vai ao navegador. Só a fronteira de fora é simulada (sessão, cookies, redirect e notFound do Next,
// em `paginaPorConta`); a lista, o titular, a chave por grupo e os papéis rodam de verdade. A leitura no mcp.ai não é chamada aqui:
// ela é da rota (PR A) e dispara no navegador.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { NaoEncontrada, paginaPorConta } from '@/test/pagina-por-conta'
import { cnpjDeTeste, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const PREFIXO = 'OFPAG'
const CHAVE = 'open_finance_por_conta'
const pagina = paginaPorConta(PREFIXO)

// A tabela do menu já barra quem não é admin_geral (item `soAdminGeral`). Esta chave deixa o guard dela passar para todos, só dentro do teste
// que prova que a página confere o papel por conta própria; fora dele o guard é o de verdade.
let guardDoMenuAberto = false
let Pagina: typeof import('./page')['default']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let navegacaoDoTeste: ReturnType<typeof mock.module>
before(async () => {
  const navegacao = await import('@/lib/navegacao-servidor')
  navegacaoDoTeste = mock.module('@/lib/navegacao-servidor', {
    namedExports: { ...navegacao, usuarioPodeAcessar: (...args: Parameters<typeof navegacao.usuarioPodeAcessar>) => guardDoMenuAberto || navegacao.usuarioPodeAcessar(...args) },
  })
  ;({ default: Pagina } = await import('./page'))
  ;({ cifrar } = await import('@/lib/cripto'))
})
after(() => navegacaoDoTeste.restore())

const URL_DO_GRUPO = 'https://mcp.invalido.test/mcp/segredo-ficticio-zq9w4k'
const ID_NO_MCPAI = 'conta-mcpai-ficticia-7h3v1p'

const tirarTags = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const abrir = async (id: string) => renderToStaticMarkup(createElement('div', null, await Pagina({ params: Promise.resolve({ id }) })))
const arvore = async (id: string) => JSON.stringify(await Pagina({ params: Promise.resolve({ id }) }))
const entrarComo = (base: Base, papel: string) => pagina.entrar({ ...sessaoDe(base, papel, randomUUID()), papeisExtras: [] })

// A trava segura cada teste e é solta antes do `after` do paginaPorConta: o pool só fecha quando não há cliente emprestado.
async function comChave(grupoIds: string[], corpo: () => Promise<void>) {
  const soltar = await travarChaveDeTeste()
  try {
    await (grupoIds.length ? ligarLiberacao(pagina.db(), CHAVE, 'escolhidos', grupoIds) : desligarLiberacao(pagina.db(), CHAVE))
    await corpo()
  } finally {
    await desligarLiberacao(pagina.db(), CHAVE)
    await soltar()
  }
}

async function grupo(rotulo: string, { comUrl = true }: { comUrl?: boolean } = {}): Promise<Base> {
  const base = await pagina.conta(`${rotulo} ${randomUUID().slice(0, 8)}`, cnpjDeTeste())
  if (comUrl) await pagina.db().execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_DO_GRUPO)} where id = ${base.grupoId}`)
  return base
}

type Semente = { banco?: string; tipo?: string; final?: string | null; titular?: string | null; vistaEm?: Date; ausenteDesde?: Date | null; contaMcpai?: string }
async function conta(base: Base, o: Semente = {}) {
  await pagina.db().execute(sql`insert into open_finance_contas (conta_id, grupo_id, conta_mcpai, banco, tipo, final, titular_documento, vista_em, ausente_desde)
    values (${base.contaId}, ${base.grupoId}, ${o.contaMcpai ?? `conta-${randomUUID()}`}, ${o.banco ?? 'Banco Ficticio'}, ${o.tipo ?? 'corrente'}, ${o.final === undefined ? '2468' : o.final},
      ${o.titular ?? null}, ${(o.vistaEm ?? new Date('2026-12-16T20:19:00Z')).toISOString()}::timestamptz, ${o.ausenteDesde ? o.ausenteDesde.toISOString() : null}::timestamptz)`)
}
// O marcador da conversão semeado à mão: o que a página lê não depende da conversão rodar (ela é da rota, `conversao/route.db.test.ts`).
const converter = (base: Base) => pagina.db().execute(sql`insert into open_finance_conversoes (grupo_id, conferencia) values (${base.grupoId}, '{}'::jsonb)`)
// Com a hora e o autor que o teste quer: `por` é o id de um usuário, ou nenhum.
const converterEm = (base: Base, em: string, por: string | null = null) =>
  pagina.db().execute(sql`insert into open_finance_conversoes (grupo_id, conferencia, convertido_em, conferido_por) values (${base.grupoId}, '{}'::jsonb, ${em}::timestamptz, ${por})`)
const botaoConverter = /<button[^>]*>Converter<\/button>/
// O que a resposta gravada deixa na linha: as quatro respostas e o `respondido_em` que a checagem da tabela exige.
const responder = (base: Base, banco: string, r: { pix: boolean; despesa: boolean; desde?: string; custo?: string }) =>
  pagina.db().execute(sql`update open_finance_contas set pix = ${r.pix}, despesa = ${r.despesa}, despesa_desde = ${r.desde ?? null}, pix_custo_taxa = ${r.custo ?? '0'}, respondido_em = now()
    where grupo_id = ${base.grupoId} and banco = ${banco}`)
const botaoSalvar = /<button[^>]*>Salvar<\/button>/
const FRASE_CONVERTER = 'Converta este grupo antes de responder.'
const cnpjDe = async (base: Base) =>
  ((await pagina.db().execute(sql`select cnpj from cnpjs_grupo where grupo_id = ${base.grupoId}`)) as unknown as { rows: { cnpj: string }[] }).rows[0].cnpj
const nomeDaConta = async (base: Base) =>
  ((await pagina.db().execute(sql`select nome from contas where id = ${base.contaId}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome
const nomeDoGrupo = async (base: Base) =>
  ((await pagina.db().execute(sql`select nome from grupos where id = ${base.grupoId}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome

// Cenário 17: a recusa é uma só, e nada diz se o grupo existe.
test('chave desligada, ligada só para outro grupo, id inexistente e id que nem é id: "não encontrada" nos quatro', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  entrarComo(a, 'admin_geral')

  await comChave([], async () => { await assert.rejects(abrir(a.grupoId), NaoEncontrada, 'chave desligada') })
  await comChave([b.grupoId], async () => { await assert.rejects(abrir(a.grupoId), NaoEncontrada, 'ligada só para o grupo b') })
  await comChave([a.grupoId], async () => {
    await assert.rejects(abrir(randomUUID()), NaoEncontrada, 'id inexistente')
    await assert.rejects(abrir('nao-e-um-uuid'), NaoEncontrada, 'id que nem é id')
    await assert.doesNotReject(abrir(a.grupoId), 'ligada para este grupo, abre')
  })
})

// Cenário 18: volta ao painel, igual para grupo real das Contas A e B, inexistente e id que nem é id.
test('cada papel que não é admin_geral, das Contas A e B, volta ao painel, com grupo real ou inexistente', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await conta(a, { banco: 'Banco Da Conta A' })
  await comChave([a.grupoId, b.grupoId], async () => {
    for (const base of [a, b]) {
      for (const papel of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
        entrarComo(base, papel)
        for (const id of [a.grupoId, b.grupoId, randomUUID(), 'nao-e-um-uuid']) {
          await assert.rejects(abrir(id), /redirect \/dashboard/, `${papel} ${id}`)
        }
      }
    }
  })
})

// A busca do titular cruza Redes (nome de outra Conta): o papel não pode depender só do guard da tabela do menu.
test('com o guard do menu aberto para todos, cada papel que não é admin_geral volta ao painel e só o admin_geral abre', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await conta(a, { banco: 'Banco Da Conta A' })
  await comChave([a.grupoId], async () => {
    guardDoMenuAberto = true
    try {
      for (const base of [a, b]) {
        for (const papel of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
          entrarComo(base, papel)
          await assert.rejects(abrir(a.grupoId), /redirect \/dashboard/, `${papel} da Conta ${base === a ? 'A' : 'B'}`)
        }
      }
      entrarComo(a, 'admin_geral')
      assert.match(tirarTags(await abrir(a.grupoId)), /Banco Da Conta A/)
    } finally {
      guardDoMenuAberto = false
    }
  })
})

// Cenário 1.
test('admin_geral vê o grupo com as 3 contas: banco, tipo, final e titular de cada uma, e as colunas de resposta', async () => {
  const a = await grupo('a')
  await pagina.db().execute(sql`update cnpjs_grupo set razao_social = 'Exemplo Motos Ltda' where grupo_id = ${a.grupoId}`)
  const titular = await cnpjDe(a)
  await conta(a, { banco: 'Banco Alfa', final: '1234', titular })
  await conta(a, { banco: 'Banco Beta', tipo: 'poupanca', final: '7744', titular })
  await conta(a, { banco: 'Banco Gama', tipo: 'cartao', final: '9911', titular })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const texto = tirarTags(html)
    assert.match(texto, new RegExp(`Open Finance: ${await nomeDoGrupo(a)}`))
    assert.match(texto, /Contas do grupo \(3\)/)
    for (const linha of ['Banco Alfa · Corrente · final 1234', 'Banco Beta · Poupança · final 7744', 'Banco Gama · Cartão de crédito · final 9911']) {
      assert.ok(texto.includes(linha), linha)
    }
    assert.equal(texto.split('Exemplo Motos Ltda').length - 1, 6, 'a razão social aparece na tabela e no cartão de cada conta')
    assert.ok(texto.includes(formatarCpfCnpj(titular)))
    assert.match(texto, /Última leitura: 16\/12\/2026 às 17h19/)
    assert.match(texto, /Vira despesa Entra no PIX/)
  })
})

// Cenário 23 (dados da página): o Salvar só existe no grupo convertido, o mesmo fato que o servidor confere.
test('grupo sem conversão: as perguntas aparecem sem Salvar e com a frase que manda converter; convertido, o Salvar aparece e a frase some', async () => {
  const a = await grupo('a')
  await conta(a, { banco: 'Banco Corrente' })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const antes = await abrir(a.grupoId)
    assert.match(tirarTags(antes), /Entra no PIX\?/)
    assert.ok(tirarTags(antes).includes(FRASE_CONVERTER))
    assert.doesNotMatch(antes, botaoSalvar)
    assert.match(await arvore(a.grupoId), /"convertido":false/)

    await converter(a)
    const depois = await abrir(a.grupoId)
    assert.match(depois, botaoSalvar)
    assert.ok(!tirarTags(depois).includes(FRASE_CONVERTER))
    assert.match(await arvore(a.grupoId), /"convertido":true/)
  })
})

test('a conversão de outro grupo não abre o Salvar deste', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await conta(a)
  await converter(b)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId, b.grupoId], async () => {
    assert.doesNotMatch(await abrir(a.grupoId), botaoSalvar)
  })
})

// Cenário 28 (dados da página): o botão só existe com a chave ligada (a página some sem ela), URL e grupo ainda não convertido.
test('o botão Converter aparece no grupo com URL e sem conversão, e some no convertido e no grupo sem URL', async () => {
  const a = await grupo('a')
  const semUrl = await grupo('sem url', { comUrl: false })
  const convertido = await grupo('convertido')
  await conta(a)
  await converter(convertido)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId, semUrl.grupoId, convertido.grupoId], async () => {
    const html = await abrir(a.grupoId)
    assert.match(html, botaoConverter)
    assert.ok(tirarTags(html).includes(FRASE_CONVERTER))
    assert.doesNotMatch(await abrir(convertido.grupoId), botaoConverter, 'convertido não tem botão')
    assert.doesNotMatch(await abrir(semUrl.grupoId), botaoConverter, 'sem URL não há o que converter')
  })
})

// D2 do protótipo do 4c: o grupo já convertido diz quando e por quem, na hora de Brasília.
test('grupo convertido: a marca diz quando e por quem, na hora de Brasília; sem o usuário, só quando; a conversão de outro grupo não entra', async () => {
  const a = await grupo('a')
  const semUsuario = await grupo('sem usuario')
  const outro = await grupo('outro')
  const autor = await semearUsuario(pagina.db(), a, { papel: 'admin_geral', semLoja: true, nomeDoUsuario: 'Admin Exemplo' })
  const apagado = await semearUsuario(pagina.db(), a, { papel: 'admin_geral', rotulo: 'apagado', semLoja: true, nomeDoUsuario: 'Admin Apagado' })
  // 02h30 de 18/12 em UTC são 23h30 de 17/12 em Brasília.
  await converterEm(a, '2026-12-18T02:30:00Z', autor)
  await converterEm(semUsuario, '2026-12-17T19:40:00Z', apagado)
  await converterEm(outro, '2026-12-01T12:00:00Z', autor)
  await pagina.db().execute(sql`delete from usuarios where id = ${apagado}`)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId, semUsuario.grupoId, outro.grupoId], async () => {
    const texto = tirarTags(await abrir(a.grupoId))
    assert.ok(texto.includes('Convertido em 17/12/2026 às 23h30 por Admin Exemplo'), 'a hora é a de Brasília')
    assert.ok(!texto.includes('01/12/2026'), 'a conversão de outro grupo não entra')
    const sem = tirarTags(await abrir(semUsuario.grupoId))
    assert.ok(sem.includes('Convertido em 17/12/2026 às 16h40'), 'sem o usuário fica a data')
    assert.doesNotMatch(sem, /Convertido em [^.]* por /)
    assert.doesNotMatch(sem, /Admin Apagado/)
  })
})

test('grupo ainda não convertido não tem marca de conversão', async () => {
  const a = await grupo('a')
  entrarComo(a, 'admin_geral')
  await comChave([a.grupoId], async () => { assert.doesNotMatch(tirarTags(await abrir(a.grupoId)), /Convertido em/) })
})

// Cenário 24 (dados da página): cada estado vem do banco pela mesma regra do servidor.
test('poupança, cartão, conta que sumiu e titular de outra Rede: texto no lugar das perguntas, sem Salvar; a corrente respondida mostra o que está gravado', async () => {
  const a = await grupo('a')
  const outra = await grupo('outra')
  await conta(a, { banco: 'Banco Poup', tipo: 'poupanca' })
  await conta(a, { banco: 'Banco Cart', tipo: 'cartao' })
  await conta(a, { banco: 'Banco Sumida', ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  await conta(a, { banco: 'Banco Alheia', titular: await cnpjDe(outra) })
  await conta(a, { banco: 'Banco Corrente' })
  await responder(a, 'Banco Sumida', { pix: true, despesa: true, desde: '2026-01-01', custo: '0.008' })
  await responder(a, 'Banco Corrente', { pix: true, despesa: false, custo: '0.0025' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const celulas = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => tirarTags(m[1]))
    const linha = (banco: string) => celulas.find(c => c.startsWith(banco))!
    assert.match(linha('Banco Poup'), /poupança fica fora/)
    assert.match(linha('Banco Cart'), /aparece em Cartões/)
    // A que não veio e tem "Sim" guardado só aceita "Não" (L2): a frase do porquê, a nota do guardado e o Salvar travado até o "Não".
    assert.match(linha('Banco Sumida'), /Esta conta não veio na última leitura\. Por enquanto, só dá para responder Não\./)
    assert.match(linha('Banco Sumida'), /Guardado: desde 01\/01\/2026/)
    assert.match(linha('Banco Sumida'), /Guardado: custo 0,80%/)
    assert.equal(linha('Banco Alheia').split('Não entra').length - 1, 2)
    for (const semControle of ['Banco Poup', 'Banco Cart', 'Banco Alheia']) assert.doesNotMatch(linha(semControle), /Salvar|Sim Não/, semControle)
    // Recebem Salvar a corrente presente e da própria Rede e a que não veio e ainda tem "Sim" (um na tabela e outro no cartão cada uma); o selo de "nova" também some depois da resposta.
    assert.equal(html.match(new RegExp(botaoSalvar, 'g'))?.length, 4)
    assert.doesNotMatch(linha('Banco Corrente'), /nova, sem resposta/)
    assert.match(await arvore(a.grupoId), /"resposta":\{"despesa":false,"desde":null,"pix":true,"custo":"0,25"\}/)
  })
})

// Cenário 20: a regra do texto é da casca pura; aqui o banco decide de quem é o CNPJ.
test('titular: da Rede, de outra Rede (grupo inativo também), fora do MOVA e não informado', async () => {
  const a = await grupo('a')
  const outra = await grupo('outra')
  // O grupo e a Rede nascem com o mesmo nome; o grupo ganha outro para o teste provar que só o nome da Rede sai.
  await pagina.db().execute(sql`update grupos set ativo = false, nome = 'Grupo Interno Da Outra' where id = ${outra.grupoId}`)
  await pagina.db().execute(sql`update cnpjs_grupo set razao_social = 'Razao Da Outra Rede' where grupo_id = ${outra.grupoId}`)
  const daRede = await cnpjDe(a)
  await pagina.db().execute(sql`update cnpjs_grupo set razao_social = 'Razao Da Rede' where grupo_id = ${a.grupoId}`)
  const deOutraRede = await cnpjDe(outra)
  const foraDoMova = cnpjDeTeste()
  await conta(a, { banco: 'Banco Da Rede', titular: daRede })
  await conta(a, { banco: 'Banco De Outra Rede', titular: deOutraRede })
  await conta(a, { banco: 'Banco Fora Do Mova', titular: foraDoMova })
  await conta(a, { banco: 'Banco Sem Titular', titular: null })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const celulas = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(c => tirarTags(c[1])))
    const titularDe = (banco: string) => celulas.find(cs => cs[0]?.startsWith(banco))?.[1]
    assert.equal(titularDe('Banco Da Rede'), `Razao Da Rede ${formatarCpfCnpj(daRede)}`)
    assert.equal(titularDe('Banco De Outra Rede'), `${await nomeDaConta(outra)} titular de outra Rede`)
    assert.equal(titularDe('Banco Fora Do Mova'), formatarCpfCnpj(foraDoMova))
    assert.equal(titularDe('Banco Sem Titular'), 'Não informado')
    // De outra Rede sai só o nome da Rede: nem o grupo, nem a razão social, nem o CNPJ dela.
    for (const proibido of ['Grupo Interno Da Outra', 'Razao Da Outra Rede', formatarCpfCnpj(deOutraRede), deOutraRede]) assert.equal(html.includes(proibido), false, proibido)
  })
})

// Cenário 22: às 23h30 de Brasília o UTC já virou o dia.
test('conta que sumiu às 23h30 de Brasília aparece riscada com o dia de Brasília e não entra na contagem', async () => {
  const a = await grupo('a')
  await conta(a, { banco: 'Banco Presente' })
  await conta(a, { banco: 'Banco Sumido', final: '5678', ausenteDesde: new Date('2026-12-17T02:30:00Z') })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    assert.match(tirarTags(html), /Contas do grupo \(1\)/)
    assert.match(html, /<s[^>]*>Banco Sumido · Corrente · final 5678<\/s>/)
    assert.match(tirarTags(html), /não veio na URL desde 16\/12\/2026/)
    assert.doesNotMatch(html, /<s[^>]*>Banco Presente/)
  })
})

// Cenário 23: o que vai ao navegador é o HTML e os dados do componente de cliente.
test('nem o HTML nem os dados da página levam a URL, o final dela, o id da conta no mcp.ai ou o id da conexão', async () => {
  const a = await grupo('a')
  await conta(a, { contaMcpai: ID_NO_MCPAI })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const saidas = [await abrir(a.grupoId), await arvore(a.grupoId)]
    for (const saida of saidas) {
      assert.match(saida, /Banco Ficticio/, 'a página tem a lista')
      for (const proibido of [URL_DO_GRUPO, 'segredo-ficticio-zq9w4k', 'zq9w4k', 'mcp.invalido.test', ID_NO_MCPAI, 'mcpai_endpoint_url']) {
        assert.equal(saida.includes(proibido), false, proibido)
      }
    }
  })
})

test('a lista de um grupo não mostra as contas de outro, da mesma Conta ou de outra', async () => {
  const a1 = await grupo('a')
  const a2 = { ...a1, grupoId: (await semearGrupo(pagina.db(), a1.contaId, { prefixo: PREFIXO, nome: `A2 ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })).grupoId }
  const b = await grupo('b')
  for (const [base, banco] of [[a1, 'Banco Exclusivo Do A1'], [a2, 'Banco Exclusivo Do A2'], [b, 'Banco Exclusivo Do B']] as const) await conta(base, { banco })
  await pagina.db().execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_DO_GRUPO)} where id = ${a2.grupoId}`)
  entrarComo(a1, 'admin_geral')

  await comChave([a1.grupoId, a2.grupoId, b.grupoId], async () => {
    for (const [base, dele] of [[a1, 'Banco Exclusivo Do A1'], [a2, 'Banco Exclusivo Do A2'], [b, 'Banco Exclusivo Do B']] as const) {
      const html = await abrir(base.grupoId)
      for (const banco of ['Banco Exclusivo Do A1', 'Banco Exclusivo Do A2', 'Banco Exclusivo Do B']) assert.equal(html.includes(banco), banco === dele, `${dele} x ${banco}`)
    }
  })
})

test('grupo sem URL: a frase que manda colar a URL no campo, sem "Ler de novo", e a lista guardada fica escondida', async () => {
  const a = await grupo('a', { comUrl: false })
  await conta(a, { banco: 'Banco Guardado' })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const texto = tirarTags(await abrir(a.grupoId))
    assert.match(texto, /Este grupo ainda não tem URL\. Cole a URL acima para ver as contas\./)
    assert.doesNotMatch(texto, /Ler de novo|Banco Guardado/)
    // O que vai ao componente de cliente também: a lista escondida não pode seguir nos dados da página.
    assert.doesNotMatch(await arvore(a.grupoId), /Banco Guardado/)
  })
})

// O que a confirmação da troca precisa saber: só se há IDs. Os IDs ficam no Editar grupo e nunca vão ao navegador.
test('a página manda ao navegador só se o grupo tem IDs do PIX, nunca os IDs, e o campo da URL aparece sem a URL', async () => {
  const sem = await grupo('sem')
  const com = await grupo('com')
  await pagina.db().execute(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(['id-pix-ficticio-9x2'])}::text[] where id = ${com.grupoId}`)
  entrarComo(sem, 'admin_geral')

  await comChave([sem.grupoId, com.grupoId], async () => {
    const dosDois = await Promise.all([sem, com].map(async g => ({ arvore: await arvore(g.grupoId), html: await abrir(g.grupoId) })))
    assert.match(dosDois[0].arvore, /"temIdsPix":false/)
    assert.match(dosDois[1].arvore, /"temIdsPix":true/)
    for (const { arvore: a, html } of dosDois) {
      assert.ok(!(a + html).includes('id-pix-ficticio-9x2'), 'o ID do PIX não vai ao navegador')
      assert.ok(!(a + html).includes(URL_DO_GRUPO) && !(a + html).includes('segredo-ficticio'), 'a URL não vai ao navegador')
      assert.match(tirarTags(html), /URL do Open Finance do grupo/)
      assert.match(html, /<input[^>]*id="url-do-grupo"[^>]*value=""/)
    }
  })
})

// #634, PR10a: o grupo convertido já não tem os IDs no Editar grupo (a tela os esconde e o servidor recusa), então a troca da URL não manda conferi-los.
test('grupo convertido com IDs do PIX guardados: a página manda temIdsPix falso, e o grupo ainda não convertido segue com verdadeiro', async () => {
  const convertido = await grupo('conv')
  const antes = await grupo('antes')
  for (const g of [convertido, antes]) {
    await pagina.db().execute(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(['id-pix-ficticio-4k8'])}::text[] where id = ${g.grupoId}`)
  }
  await converter(convertido)
  entrarComo(convertido, 'admin_geral')

  await comChave([convertido.grupoId, antes.grupoId], async () => {
    assert.match(await arvore(convertido.grupoId), /"temIdsPix":false/)
    assert.match(await arvore(antes.grupoId), /"temIdsPix":true/)
  })
})

// Cenário 26 (dados da página): a pergunta que outro grupo já tem em "Sim" vira texto no lugar do Sim/Não, só nela. O outro grupo tem nome
// diferente do da sua Rede para o teste provar de quem é cada nome.
async function outroGrupoComSim(banco: string, contaMcpai: string, sim: { pix?: boolean; despesa?: boolean }) {
  const h = await grupo('h')
  await pagina.db().execute(sql`update grupos set nome = ${`Grupo Interno ${randomUUID().slice(0, 6)}`} where id = ${h.grupoId}`)
  await conta(h, { banco, final: '9876', contaMcpai, titular: cnpjDeTeste() })
  await responder(h, banco, { pix: !!sim.pix, despesa: !!sim.despesa, desde: sim.despesa ? '2026-01-01' : undefined })
  return { h, nomeH: await nomeDoGrupo(h), redeH: await nomeDaConta(h) }
}
// As células da linha da tabela: conta, titular, Despesas, PIX e Salvar.
const celulasDe = (html: string, banco: string) =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(c => c[1])).find(cs => tirarTags(cs[0] ?? '').startsWith(banco))!
const temSimNao = (celula: string, pergunta: 'Despesas' | 'PIX') => celula.includes(`aria-label="Entra ${pergunta === 'PIX' ? 'no PIX' : 'em Despesas'}?`)

test('conta com "Sim" no PIX de outro grupo: "No PIX de <grupo> (Rede <nome>)" no lugar do Sim/Não do PIX, só nele, na tabela e no cartão; a despesa segue com Sim/Não e Salvar', async () => {
  const a = await grupo('a')
  const mcpai = `conta-${randomUUID()}`
  const { nomeH, redeH } = await outroGrupoComSim('Banco Do H', mcpai, { pix: true })
  await conta(a, { banco: 'Banco Alfa', contaMcpai: mcpai })
  await conta(a, { banco: 'Banco Livre' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const texto = `No PIX de ${nomeH} (Rede ${redeH})`
    assert.equal(html.split(texto).length - 1, 2, 'um texto na tabela e um no cartão')
    const [, , despesas, pix] = celulasDe(html, 'Banco Alfa')
    assert.ok(tirarTags(pix).includes(texto), 'na coluna do PIX')
    assert.equal(temSimNao(pix, 'PIX'), false)
    assert.ok(temSimNao(despesas, 'Despesas'))
    assert.equal(tirarTags(despesas).includes(nomeH), false, 'e não na de Despesas')
    // A conta sem trava segue igual; a travada só no PIX ainda tem Salvar. Cada uma tem o seu na tabela e no cartão.
    assert.ok(temSimNao(celulasDe(html, 'Banco Livre')[3], 'PIX'))
    assert.equal(html.match(new RegExp(botaoSalvar, 'g'))?.length, 4)
    assert.equal(tirarTags(html).includes('nova, sem resposta'), true, 'a conta livre segue "nova"')
    assert.equal(html.split('nova, sem resposta').length - 1, 2, 'e só ela: a travada não leva o selo (tabela e cartão)')
  })
})

test('conta com "Sim" em Despesas de outro grupo: "Em Despesas de <grupo> (Rede <nome>)" só em Despesas; o PIX segue com Sim/Não', async () => {
  const a = await grupo('a')
  const mcpai = `conta-${randomUUID()}`
  const { nomeH, redeH } = await outroGrupoComSim('Banco Do H', mcpai, { despesa: true })
  await conta(a, { banco: 'Banco Alfa', contaMcpai: mcpai })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const [, , despesas, pix] = celulasDe(html, 'Banco Alfa')
    assert.ok(tirarTags(despesas).includes(`Em Despesas de ${nomeH} (Rede ${redeH})`))
    assert.equal(temSimNao(despesas, 'Despesas'), false)
    assert.ok(temSimNao(pix, 'PIX'))
    assert.equal(tirarTags(pix).includes(nomeH), false)
    assert.equal(html.match(new RegExp(botaoSalvar, 'g'))?.length, 2)
  })
})

test('as duas perguntas travadas, cada uma por um grupo: dois textos, sem Sim/Não e sem Salvar; a mesma conta em outra linha do grupo continua livre', async () => {
  const a = await grupo('a')
  const mcpai = `conta-${randomUUID()}`
  const pixEm = await outroGrupoComSim('Banco Do H1', mcpai, { pix: true })
  const despesaEm = await outroGrupoComSim('Banco Do H2', mcpai, { despesa: true })
  await conta(a, { banco: 'Banco Alfa', contaMcpai: mcpai })
  await conta(a, { banco: 'Banco Livre' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    const [, , despesas, pix, salvar] = celulasDe(html, 'Banco Alfa')
    assert.ok(tirarTags(despesas).includes(`Em Despesas de ${despesaEm.nomeH} (Rede ${despesaEm.redeH})`))
    assert.ok(tirarTags(pix).includes(`No PIX de ${pixEm.nomeH} (Rede ${pixEm.redeH})`))
    assert.deepEqual([temSimNao(despesas, 'Despesas'), temSimNao(pix, 'PIX'), /Salvar/.test(salvar)], [false, false, false])
    assert.equal(html.match(new RegExp(botaoSalvar, 'g'))?.length, 2, 'só o Salvar da conta livre (tabela e cartão)')
  })
})

test('a trava é do "Sim" de verdade: o "Não" de outro grupo, o "Sim" legado e o "Sim" deste próprio grupo não travam nada', async () => {
  const a = await grupo('a')
  const [comNao, comLegado] = [`conta-${randomUUID()}`, `conta-${randomUUID()}`]
  const { h } = await outroGrupoComSim('Banco Nao', comNao, {})
  await conta(h, { banco: 'Banco Legado', contaMcpai: comLegado })
  await pagina.db().execute(sql`update open_finance_contas set pix = true, legado_pix = true, respondido_em = now() where grupo_id = ${h.grupoId} and banco = 'Banco Legado'`)
  await conta(a, { banco: 'Banco Alfa', contaMcpai: comNao })
  await conta(a, { banco: 'Banco Beta', contaMcpai: comLegado })
  await conta(a, { banco: 'Banco Gama' })
  await responder(a, 'Banco Gama', { pix: true, despesa: true, desde: '2026-01-01', custo: '0.002' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    const html = await abrir(a.grupoId)
    for (const banco of ['Banco Alfa', 'Banco Beta', 'Banco Gama']) {
      const [, , despesas, pix] = celulasDe(html, banco)
      assert.deepEqual([temSimNao(despesas, 'Despesas'), temSimNao(pix, 'PIX')], [true, true], banco)
    }
    assert.equal(tirarTags(html).includes('No PIX de'), false)
    assert.equal(tirarTags(html).includes('Em Despesas de'), false)
  })
})

test('da conta de outro grupo a página só leva o nome do grupo e o da Rede: nem banco, final, titular, CNPJ nem o id do mcp.ai dela', async () => {
  const a = await grupo('a')
  const mcpai = `conta-${randomUUID()}`
  const { h, nomeH } = await outroGrupoComSim('Banco Do H', mcpai, { pix: true })
  await conta(a, { banco: 'Banco Alfa', contaMcpai: mcpai, final: '2468' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    for (const saida of [await abrir(a.grupoId), await arvore(a.grupoId)]) {
      assert.ok(saida.includes(nomeH), 'o nome do outro grupo sai')
      for (const proibido of ['Banco Do H', '9876', await cnpjDe(h), mcpai]) assert.equal(saida.includes(proibido), false, proibido)
    }
  })
})

test('conta que sumiu, de titular de outra Rede, poupança e cartão: a página não leva o nome do outro grupo, mesmo com a conta em "Sim" lá', async () => {
  const a = await grupo('a')
  const outra = await grupo('outra')
  const mcpais = [`conta-${randomUUID()}`, `conta-${randomUUID()}`, `conta-${randomUUID()}`, `conta-${randomUUID()}`]
  const h = await outroGrupoComSim('Banco Do H0', mcpais[0], { pix: true, despesa: true })
  for (const [i, banco] of ['Banco Do H1', 'Banco Do H2', 'Banco Do H3'].entries()) {
    await conta(h.h, { banco, contaMcpai: mcpais[i + 1] })
    await responder(h.h, banco, { pix: true, despesa: true, desde: '2026-01-01' })
  }
  await conta(a, { banco: 'Banco Sumida', contaMcpai: mcpais[0], ausenteDesde: new Date('2026-12-10T12:00:00Z') })
  await conta(a, { banco: 'Banco Alheia', contaMcpai: mcpais[1], titular: await cnpjDe(outra) })
  await conta(a, { banco: 'Banco Poup', contaMcpai: mcpais[2], tipo: 'poupanca' })
  await conta(a, { banco: 'Banco Cart', contaMcpai: mcpais[3], tipo: 'cartao' })
  await converter(a)
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    for (const saida of [await abrir(a.grupoId), await arvore(a.grupoId)]) assert.equal(saida.includes(h.nomeH), false)
  })
})

test('grupo sem URL: a lista e as travas ficam escondidas, e o nome de outro grupo não vai à página', async () => {
  const a = await grupo('a', { comUrl: false })
  const mcpai = `conta-${randomUUID()}`
  const { nomeH } = await outroGrupoComSim('Banco Do H', mcpai, { pix: true })
  await conta(a, { banco: 'Banco Guardado', contaMcpai: mcpai })
  entrarComo(a, 'admin_geral')

  await comChave([a.grupoId], async () => {
    assert.equal((await abrir(a.grupoId)).includes(nomeH), false)
    assert.equal((await arvore(a.grupoId)).includes(nomeH), false)
  })
})

// Cenário 27: o nome de outro grupo e da Rede só chega a quem conferiu o papel de admin_geral.
test('cada papel que não é admin_geral, das Redes A e B, volta ao painel mesmo com o guard do menu aberto e uma conta travada por outro grupo; só o admin_geral vê o nome', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  const mcpai = `conta-${randomUUID()}`
  const { nomeH, redeH } = await outroGrupoComSim('Banco Do H', mcpai, { pix: true })
  await conta(a, { banco: 'Banco Alfa', contaMcpai: mcpai })
  await converter(a)
  await comChave([a.grupoId], async () => {
    guardDoMenuAberto = true
    try {
      for (const base of [a, b]) {
        for (const papel of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
          entrarComo(base, papel)
          await assert.rejects(abrir(a.grupoId), /redirect \/dashboard/, `${papel} da Rede ${base === a ? 'A' : 'B'}`)
        }
      }
      entrarComo(a, 'admin_geral')
      assert.ok(tirarTags(await abrir(a.grupoId)).includes(`No PIX de ${nomeH} (Rede ${redeH})`))
    } finally {
      guardDoMenuAberto = false
    }
  })
})
