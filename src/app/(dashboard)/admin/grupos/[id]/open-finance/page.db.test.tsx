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
import { cnpjDeTeste, semearGrupo, type Base } from '@/test/semear-conta'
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
// A conversão do grupo (PR4) ainda não existe: a linha que o Salvar confere é semeada à mão.
const converter = (base: Base) => pagina.db().execute(sql`insert into open_finance_conversoes (grupo_id, conferencia) values (${base.grupoId}, '{}'::jsonb)`)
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
    assert.match(linha('Banco Sumida'), /Sim, desde 01\/01\/2026 \(guardado\) Sim, custo 0,80% \(guardado\)/)
    assert.equal(linha('Banco Alheia').split('Não entra').length - 1, 2)
    for (const semControle of ['Banco Poup', 'Banco Cart', 'Banco Sumida', 'Banco Alheia']) assert.doesNotMatch(linha(semControle), /Salvar|Sim Não/, semControle)
    // Só a corrente presente e da própria Rede recebe Salvar (um na tabela e outro no cartão); o selo de "nova" também some depois da resposta.
    assert.equal(html.match(new RegExp(botaoSalvar, 'g'))?.length, 2)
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
