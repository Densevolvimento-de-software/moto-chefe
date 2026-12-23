// Textos e tons da lista de CNPJs de Notas fiscais (#628): o que cada linha escreve a partir do que o leitor entrega.
import test from 'node:test'
import assert from 'node:assert/strict'
import { SEM_CERTIFICADO_A1, SEM_CLASSIFICACAO_IBSCBS, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL } from '@/lib/notagateway/grupo-emissor'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import { avisoDeVencimento, detalheDasFaltas, lojasDoCnpj, razaoDoCnpj, resumoDaLogo, resumoDaNg, resumoDaRegra, resumoDoA1, resumoDoGrupo, seloDaLinha, textoDasFaltas } from './resumo-cnpj'

const linha = (o: Partial<LinhaCnpj> = {}): LinhaCnpj => ({
  cnpjGrupoId: 'c', cnpj: '11111111000111', razaoSocial: null, lojas: [], a1: null, ng: null, ambienteGravado: o.ng?.ambiente ?? null, regra: false, classificacaoIbsCbs: false, tributacaoEditavel: false, valoresDaRegra: null, siteDanfe: null, logoEnviadaEm: null, logoEnviadaPor: null, caminhosDaLogo: [], fichas: { total: 0, comFicha: 0 }, faltas: [], ...o,
})

test('selo: sem falta é "Pronto para emitir"; com falta conta os itens no singular e no plural', () => {
  assert.deepEqual(seloDaLinha([]), { pronto: true, texto: 'Pronto para emitir' })
  assert.deepEqual(seloDaLinha([SEM_REGRA_FISCAL]), { pronto: false, texto: 'Falta 1 item' })
  assert.deepEqual(seloDaLinha([SEM_CERTIFICADO_A1, SEM_REGRA_FISCAL]), { pronto: false, texto: 'Faltam 2 itens' })
  assert.deepEqual(seloDaLinha([SEM_CERTIFICADO_A1, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL]), { pronto: false, texto: 'Faltam 3 itens' })
})

test('o que falta, depois de "Falta:", sai sem o "sem" das frases da emissão e em lista', () => {
  assert.equal(textoDasFaltas([SEM_REGRA_FISCAL]), 'regra fiscal')
  assert.equal(textoDasFaltas([SEM_CERTIFICADO_A1, SEM_REGRA_FISCAL]), 'certificado A1 válido e regra fiscal')
  assert.equal(textoDasFaltas([SEM_CERTIFICADO_A1, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL]), 'certificado A1 válido, empresa na Nota Gateway e regra fiscal')
})

test('o detalhe do painel diz o que acontece sem a regra só com a chave da tributação editável, e só quando a regra é a que falta (#848)', () => {
  const PREENCHE = 'a tributação é preenchida a cada nota e o vendedor não emite.'
  const semRegra = linha({ regra: false, tributacaoEditavel: true })
  assert.equal(detalheDasFaltas(semRegra, [SEM_REGRA_FISCAL]), `Falta: regra fiscal. Sem ela, ${PREENCHE}`)
  assert.equal(detalheDasFaltas(semRegra, [SEM_CERTIFICADO_A1, SEM_REGRA_FISCAL]), `Falta: certificado A1 válido e regra fiscal. Sem a regra fiscal, ${PREENCHE}`)
  assert.equal(detalheDasFaltas({ ...semRegra, tributacaoEditavel: false }, [SEM_REGRA_FISCAL]), 'Falta: regra fiscal.')
  assert.equal(detalheDasFaltas(linha({ regra: true, tributacaoEditavel: true }), [SEM_CERTIFICADO_A1]), 'Falta: certificado A1 válido.')
  assert.equal(detalheDasFaltas(linha({ regra: true, classificacaoIbsCbs: false, tributacaoEditavel: true }), [SEM_CLASSIFICACAO_IBSCBS]), 'Falta: classificação tributária do IBS/CBS na regra fiscal.')
})

test('A1: sem A1 é "Não cadastrado"; valendo mostra o mês e o ano; vencido diz que venceu', () => {
  assert.deepEqual(resumoDoA1(null), { tom: 'ambar', texto: 'Não cadastrado' })
  assert.deepEqual(resumoDoA1({ titular: 'Vale Motos Ltda', cnpj: '11111111000111', uf: 'MG', validoAte: '2027-10-14', valido: true }), { tom: 'verde', texto: 'Até 10/2027' })
  assert.deepEqual(resumoDoA1({ titular: 'Vale Motos Ltda', cnpj: '11111111000111', uf: 'MG', validoAte: '2026-11-02', valido: false }), { tom: 'ambar', texto: 'Vencido em 11/2026' })
})

test('Nota Gateway: sem empresa é "Não configurada"; com empresa mostra o ambiente', () => {
  assert.deepEqual(resumoDaNg(null), { tom: 'ambar', texto: 'Não configurada' })
  assert.deepEqual(resumoDaNg({ ambiente: 'Producao' }), { tom: 'verde', texto: 'Produção' })
  assert.deepEqual(resumoDaNg({ ambiente: 'Homologacao' }), { tom: 'cinza', texto: 'Homologação' })
})

test('regra fiscal: cadastrada, incompleta (sem a classificação do IBS/CBS) ou falta', () => {
  assert.deepEqual(resumoDaRegra({ regra: true, classificacaoIbsCbs: true }), { tom: 'verde', texto: 'Cadastrada' })
  assert.deepEqual(resumoDaRegra({ regra: true, classificacaoIbsCbs: false }), { tom: 'ambar', texto: 'Incompleta' })
  assert.deepEqual(resumoDaRegra({ regra: false, classificacaoIbsCbs: false }), { tom: 'ambar', texto: 'Falta' })
})

test('logo: sem logo é "Nenhuma"; com logo mostra o dia de Brasília, não o dia em UTC', () => {
  assert.deepEqual(resumoDaLogo(null), { tom: 'cinza', texto: 'Nenhuma' })
  assert.deepEqual(resumoDaLogo('2026-12-02T15:00:00.000Z'), { tom: 'verde', texto: '02/12/2026' })
  assert.equal(resumoDaLogo('2026-12-03T02:30:00.000Z').texto, '02/12/2026', '23h30 de 02/12 em Brasília já é 03/12 em UTC')
})

test('resumo do grupo: sem CNPJ, e quantos dos CNPJs já estão prontos, no singular e no plural', () => {
  const pronto = linha()
  const faltando = linha({ faltas: [SEM_REGRA_FISCAL] })
  assert.equal(resumoDoGrupo([]), 'Sem CNPJ cadastrado')
  assert.equal(resumoDoGrupo([pronto]), '1 CNPJ · 1 de 1 pronto para emitir')
  assert.equal(resumoDoGrupo([pronto, faltando, faltando]), '3 CNPJs · 1 de 3 prontos para emitir')
  assert.equal(resumoDoGrupo([faltando, faltando]), '2 CNPJs · 0 de 2 prontos para emitir')
})

test('lojas do CNPJ em lista, ou "nenhuma"', () => {
  assert.equal(lojasDoCnpj(linha({ lojas: [] })), 'Lojas: nenhuma')
  assert.equal(lojasDoCnpj(linha({ lojas: ['Centro', 'Norte'] })), 'Lojas: Centro e Norte')
  assert.equal(lojasDoCnpj(linha({ lojas: ['A', 'B', 'C'] })), 'Lojas: A, B e C')
})

test('razão social sem espaço sobrando; vazia ou em branco some', () => {
  assert.equal(razaoDoCnpj(linha({ razaoSocial: ' Vale Motos Ltda ' })), 'Vale Motos Ltda')
  assert.equal(razaoDoCnpj(linha({ razaoSocial: '   ' })), null)
  assert.equal(razaoDoCnpj(linha({ razaoSocial: null })), null)
})

test('aviso de vencimento do A1: a partir de 30 dias e em 0 e 1 dia, no singular quando for 1; 31 dias, vencido e sem A1 não têm aviso', () => {
  const a1 = (validoAte: string, valido = true) => ({ titular: 'Vale Motos Ltda', cnpj: '11111111000111', uf: 'MG', validoAte, valido })
  const hoje = '2026-12-15'
  const FIM = 'Sem certificado válido, a emissão e o Radar param.'
  assert.equal(avisoDeVencimento(a1('2027-01-14'), hoje), `Vence em 30 dias. ${FIM}`)
  assert.equal(avisoDeVencimento(a1('2027-01-15'), hoje), null, '31 dias')
  assert.equal(avisoDeVencimento(a1('2026-12-16'), hoje), `Vence em 1 dia. ${FIM}`)
  assert.equal(avisoDeVencimento(a1('2026-12-15'), hoje), `Vence hoje. ${FIM}`)
  assert.equal(avisoDeVencimento(a1('2026-12-10', false), hoje), null, 'vencido: a linha do A1 já diz "venceu em"')
  assert.equal(avisoDeVencimento(a1('2026-12-14'), hoje), null, 'lido como válido ontem, página ainda aberta hoje')
  assert.equal(avisoDeVencimento(null, hoje), null)
})
