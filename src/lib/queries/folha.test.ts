import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agregarFolha, type DadosFolha } from './folha'

const VAZIO: DadosFolha = {
  mes: '2026-09',
  funcionarios: [], configs: [], faixas: [], regras: [],
  vendasPorVendedor: [], pecasPorVendedor: [], osPorMecanico: [], osPecasPorAbertaPor: [],
  motosPorLoja: [], pecasPorLoja: [], osPecasPorLoja: [], servicosPorLoja: [],
  ajustes: [], adiantamentos: [], valoresReais: [], lojas: [], funcionariosGrupo: [], formaLinhas: [],
}

const adiantamento = (over: Partial<DadosFolha['adiantamentos'][0]> = {}) => ({
  id: 'ad1', lojaId: 'L1', lojaNome: 'Pouso Alegre', usuarioId: 'u1', usuarioNome: 'Fulano',
  valor: '800', data: null, observacao: null, ...over,
})

const func = (over: Partial<DadosFolha['funcionarios'][0]> = {}) => ({
  id: 'u1', nome: 'Fulano', papel: 'vendedor', papeisExtras: [], lojaId: 'L1', lojaNome: 'Pouso Alegre', ...over,
})
const config = (over: Partial<DadosFolha['configs'][0]> = {}): DadosFolha['configs'][0] => ({
  usuarioId: 'u1', salario: '2000', ajudaCusto: null,
  adiantamentoFixo: null, ativo: true, ...over,
})

// Desde a migração 0076 a comissão vem de regras, não de uma coluna. `padrao`
// continua sendo a base das regras migradas, e é o que estes testes usam quando
// não estão exercitando uma base específica.
const regra = (over: Partial<DadosFolha['regras'][0]> = {}): DadosFolha['regras'][0] => ({
  id: 'r1', usuarioId: 'u1', tipo: 'comissao', base: 'padrao', percentual: '1',
  vigenciaInicio: null, vigenciaFim: null, descricao: null, ...over,
})

test('vendedor comissiona sobre as próprias motos', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    regras: [regra()],
    vendasPorVendedor: [{ vendedorId: 'u1', total: '100000', bruto: '100000' }],
    motosPorLoja: [{ lojaId: 'L1', total: '500000', bruto: '500000' }],
  })
  assert.equal(r.ativos[0].regras[0].valorBase, 100000)  // as dele, não as da loja
  assert.equal(r.ativos[0].comissao, 1000)               // 1%
  assert.equal(r.ativos[0].totalPagar, 3000)             // salário + comissão
})

test('aux_adm com base de loja comissiona sobre o total da loja', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func({ papel: 'aux_adm' })],
    configs: [config()],
    regras: [regra({ base: 'loja_motos', percentual: '0.5' })],
    vendasPorVendedor: [{ vendedorId: 'u1', total: '0', bruto: '0' }],
    motosPorLoja: [{ lojaId: 'L1', total: '500000', bruto: '500000' }],
  })
  assert.equal(r.ativos[0].regras[0].valorBase, 500000)
  assert.equal(r.ativos[0].comissao, 2500)
})

test('mecânico comissiona só sobre mão de obra, não sobre peça da OS', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func({ papel: 'mecanico' })],
    configs: [config()],
    regras: [regra({ percentual: '10' })],
    osPorMecanico: [{ mecanicoId: 'u1', total: '3000' }],
    osPecasPorAbertaPor: [{ abertaPor: 'u1', total: '9999' }],
  })
  assert.equal(r.ativos[0].regras[0].valorBase, 3000)
  assert.equal(r.ativos[0].comissao, 300)
})

test('mês sem venda nenhuma zera tudo, sem NaN', () => {
  const r = agregarFolha({ ...VAZIO, funcionarios: [func()], configs: [config()], regras: [regra()] })
  const f = r.ativos[0]
  for (const v of [f.regras[0].valorBase, f.comissao, f.premiacao]) {
    assert.equal(Number.isNaN(v), false)
    assert.equal(v, 0)
  }
  assert.equal(f.totalPagar, 2000)                 // só o salário
  assert.equal(r.totais.geral, 2000)
})

test('funcionário sem regra nenhuma recebe só o salário, sem quebrar', () => {
  const r = agregarFolha({ ...VAZIO, funcionarios: [func()], configs: [config()] })
  assert.equal(r.ativos[0].regras.length, 0)
  assert.equal(r.ativos[0].comissao, 0)
  assert.equal(r.ativos[0].totalPagar, 2000)
})

test('funcionário inativo sai dos ativos e dos totais, mas fica em todos', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Inativo' })],
    configs: [config(), config({ usuarioId: 'u2', ativo: false, salario: '9999' })],
  })
  assert.equal(r.todos.length, 2)
  assert.equal(r.ativos.length, 1)
  assert.equal(r.totais.salarios, 2000)            // não soma o inativo
})

test('ajuste de venda soma na base da loja E na do funcionário apontado', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Colega' })],
    configs: [config(), config({ usuarioId: 'u2' })],
    regras: [regra({ base: 'loja_motos' }), regra({ id: 'r2', usuarioId: 'u2' })],
    motosPorLoja: [{ lojaId: 'L1', total: '1000', bruto: '1000' }],
    vendasPorVendedor: [{ vendedorId: 'u2', total: '1000', bruto: '1000' }],
    ajustes: [{ id: 'a1', lojaId: 'L1', lojaNome: 'Pouso Alegre', tipo: 'motos', usuarioId: 'u2', usuarioNome: 'Colega', valor: '500', observacao: null }],
  })
  const comBaseDeLoja = r.ativos.find(f => f.id === 'u1')!
  const apontado = r.ativos.find(f => f.id === 'u2')!
  assert.equal(comBaseDeLoja.regras[0].valorBase, 1500)   // loja recebeu o ajuste
  assert.equal(apontado.regras[0].valorBase, 1500)        // e o funcionário também
})

test('ajuste de serviço soma na mão de obra da loja e na do mecânico', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func({ papel: 'mecanico' })],
    configs: [config()],
    regras: [regra({ base: 'loja_servicos', percentual: '10' })],
    servicosPorLoja: [{ lojaId: 'L1', total: '1000' }],
    ajustes: [{ id: 'a1', lojaId: 'L1', lojaNome: 'Pouso Alegre', tipo: 'servicos', usuarioId: 'u1', usuarioNome: 'Fulano', valor: '500', observacao: null }],
  })
  assert.equal(r.ativos[0].regras[0].valorBase, 1500)
  assert.equal(r.ativos[0].comissao, 150)
})

test('totais são a soma dos ativos', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Outro' })],
    configs: [config({ ajudaCusto: '300' }), config({ usuarioId: 'u2', salario: '1500' })],
  })
  assert.equal(r.totais.salarios, 3500)
  assert.equal(r.totais.ajudaCusto, 300)
  assert.equal(r.totais.geral, 3800)
})

// ── Várias regras por pessoa ─────────────────────────────────────────────────

test('Julia: 5% das peças dela (comissão) + 0,2% das motos da loja (premiação)', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func({ id: 'julia', nome: 'Julia Sampaio', papel: 'aux_adm' })],
    configs: [config({ usuarioId: 'julia', salario: '2000' })],
    regras: [
      regra({ id: 'c', usuarioId: 'julia', tipo: 'comissao',  base: 'proprias_pecas', percentual: '5' }),
      regra({ id: 'p', usuarioId: 'julia', tipo: 'premiacao', base: 'loja_motos',     percentual: '0.2' }),
    ],
    pecasPorVendedor: [{ vendedorId: 'julia', total: '18400' }],
    motosPorLoja: [{ lojaId: 'L1', total: '512000', bruto: '512000' }],
  })
  const f = r.ativos[0]
  assert.equal(f.comissao, 920)          // 5% de 18.400
  assert.equal(f.premiacao, 1024)        // 0,2% de 512.000
  assert.equal(f.premiacaoFaixa, 0)      // não é vendedora: faixa OTE não entra
  assert.equal(f.regras.length, 2)
  assert.equal(f.totalPagar, 2000 + 920 + 1024)
})

test('regra fora da vigência não entra no mês', () => {
  const dados: DadosFolha = {
    ...VAZIO,
    funcionarios: [func({ papel: 'aux_adm' })],
    configs: [config()],
    regras: [regra({ tipo: 'premiacao', base: 'loja_motos', percentual: '0.2', vigenciaInicio: '2026-09' })],
    motosPorLoja: [{ lojaId: 'L1', total: '500000', bruto: '500000' }],
  }
  assert.equal(agregarFolha({ ...dados, mes: '2026-08' }).ativos[0].premiacao, 0)
  assert.equal(agregarFolha({ ...dados, mes: '2026-09' }).ativos[0].premiacao, 1000)
})

test('premiação por regra soma com a faixa OTE do vendedor', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],                                        // vendedor
    configs: [config()],
    faixas: [{ id: 'f1', valorMinimoVendas: '100000', premiacao: '1500' }],
    regras: [regra({ tipo: 'premiacao', base: 'loja_motos', percentual: '0.2' })],
    vendasPorVendedor: [{ vendedorId: 'u1', total: '150000', bruto: '150000' }],
    motosPorLoja: [{ lojaId: 'L1', total: '512000', bruto: '512000' }],
  })
  assert.equal(r.ativos[0].premiacaoFaixa, 1500)
  assert.equal(r.ativos[0].premiacao, 1500 + 1024)
})

test('regra de uma pessoa não vaza para outra', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Colega' })],
    configs: [config(), config({ usuarioId: 'u2' })],
    regras: [regra({ usuarioId: 'u2', percentual: '10' })],
    vendasPorVendedor: [{ vendedorId: 'u1', total: '100000', bruto: '100000' }, { vendedorId: 'u2', total: '100000', bruto: '100000' }],
  })
  assert.equal(r.ativos[0].comissao, 0)
  assert.equal(r.ativos[1].comissao, 10000)
})

// ── Adiantamento salarial ────────────────────────────────────────────────────

test('adiantamento desconta do total a pagar', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    adiantamentos: [adiantamento({ valor: '800' })],
  })
  assert.equal(r.ativos[0].adiantamento, 800)
  assert.equal(r.ativos[0].totalPagar, 1200)   // salário 2000 - 800
  assert.equal(r.totais.adiantamentos, 800)
  assert.equal(r.totais.geral, 1200)
})

test('dois adiantamentos no mesmo mês somam para a mesma pessoa', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    adiantamentos: [
      adiantamento({ id: 'ad1', valor: '300' }),
      adiantamento({ id: 'ad2', valor: '500' }),
    ],
  })
  assert.equal(r.ativos[0].adiantamento, 800)
  assert.equal(r.ativos[0].totalPagar, 1200)
})

test('adiantamento de outra pessoa não desconta de quem não pegou', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Colega' })],
    configs: [config(), config({ usuarioId: 'u2' })],
    adiantamentos: [adiantamento({ usuarioId: 'u2', valor: '900' })],
  })
  assert.equal(r.ativos[0].adiantamento, 0)
  assert.equal(r.ativos[1].adiantamento, 900)
})

test('adiantamento maior que a folha deixa o total negativo, sem esconder', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config({ salario: '500' })],
    adiantamentos: [adiantamento({ valor: '800' })],
  })
  assert.equal(r.ativos[0].totalPagar, -300)
})

test('adiantamento de funcionário inativo não entra no total geral', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config({ ativo: false })],
    adiantamentos: [adiantamento({ valor: '800' })],
  })
  assert.equal(r.totais.adiantamentos, 0)
  assert.equal(r.totais.geral, 0)
})

// ── Adiantamento fixo (vale que se repete todo mês) ──────────────────────────

test('adiantamento fixo desconta sem precisar de lançamento no mês', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config({ adiantamentoFixo: '500' })],
  })
  assert.equal(r.ativos[0].adiantamentoFixo, 500)
  assert.equal(r.ativos[0].adiantamentoEventual, 0)
  assert.equal(r.ativos[0].totalPagar, 1500)   // salário 2000 - 500
})

test('fixo e eventual se somam no mesmo mês', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config({ adiantamentoFixo: '500' })],
    adiantamentos: [adiantamento({ valor: '300' })],
  })
  assert.equal(r.ativos[0].adiantamentoFixo, 500)
  assert.equal(r.ativos[0].adiantamentoEventual, 300)
  assert.equal(r.ativos[0].adiantamento, 800)
  assert.equal(r.ativos[0].totalPagar, 1200)
  assert.equal(r.totais.adiantamentos, 800)
})

test('sem vale fixo cadastrado o desconto é só o do mês', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    adiantamentos: [adiantamento({ valor: '300' })],
  })
  assert.equal(r.ativos[0].adiantamentoFixo, 0)
  assert.equal(r.ativos[0].adiantamento, 300)
})

// ─── Valor real pago (migração 0086) ──────────────────────────────────────────
// O que a contabilidade efetivamente pagou, digitado na última coluna da folha.
// Enquanto ninguém informa, o efetivo é o calculado — é isso que segura o
// compromisso de Contas a Pagar não zerar no dia 1º do mês.

const valorReal = (over: Partial<DadosFolha['valoresReais'][0]> = {}): DadosFolha['valoresReais'][0] => ({
  usuarioId: 'u1', valor: '1418.90', ...over,
})

test('sem valor real informado, o efetivo é o total a pagar', () => {
  const r = agregarFolha({ ...VAZIO, funcionarios: [func()], configs: [config()] })
  assert.equal(r.ativos[0].valorReal, null)
  assert.equal(r.ativos[0].valorEfetivo, 2000)
  assert.equal(r.totais.efetivo, 2000)
  assert.equal(r.totais.reaisInformados, 0)
})

test('valor real informado substitui o total a pagar no efetivo', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    valoresReais: [valorReal({ valor: '1750.55' })],
  })
  assert.equal(r.ativos[0].totalPagar, 2000)   // o cálculo não muda
  assert.equal(r.ativos[0].valorReal, 1750.55)
  assert.equal(r.ativos[0].valorEfetivo, 1750.55)
  assert.equal(r.totais.efetivo, 1750.55)
  assert.equal(r.totais.reaisInformados, 1)
})

test('total efetivo mistura quem tem valor real e quem não tem', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Beltrano' })],
    configs: [config(), config({ usuarioId: 'u2', salario: '3000' })],
    valoresReais: [valorReal({ usuarioId: 'u2', valor: '2800' })],
  })
  assert.equal(r.totais.geral, 5000)     // 2000 + 3000 calculados
  assert.equal(r.totais.efetivo, 4800)   // 2000 calculado + 2800 real
  assert.equal(r.totais.reaisInformados, 1)
})

test('valor real zero é um valor informado, não um campo em branco', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func()],
    configs: [config()],
    valoresReais: [valorReal({ valor: '0' })],
  })
  assert.equal(r.ativos[0].valorReal, 0)
  assert.equal(r.ativos[0].valorEfetivo, 0)
  assert.equal(r.totais.efetivo, 0)
  assert.equal(r.totais.reaisInformados, 1)
})

test('valor real de quem está inativo não entra no total efetivo', () => {
  const r = agregarFolha({
    ...VAZIO,
    funcionarios: [func(), func({ id: 'u2', nome: 'Beltrano' })],
    configs: [config(), config({ usuarioId: 'u2', salario: '3000', ativo: false })],
    valoresReais: [valorReal({ usuarioId: 'u2', valor: '2800' })],
  })
  assert.equal(r.totais.efetivo, 2000)
  assert.equal(r.totais.reaisInformados, 0)
})

// ── Forma da comissão (#514, ADR-0025) ───────────────────────────────────────
// Grupo: vendedor u1 (venda líquida 80 mil, cheia 100 mil, ajuste de 1 mil de moto), gerente u2 (aux_adm,
// base da loja com as motos, peças e OS da loja), mecânico u3 (10% da mão de obra). Faixa OTE de 90 mil:
// o líquido de u1 (81 mil) fica abaixo, o cheio (101 mil) passa. Assim o teste pega OTE calculado sobre o cheio.
// Os números são contas à mão, e foram fixados antes de qualquer mudança de código.

const formaDo = (forma: 'sem_forma' | 'forma_1' | 'forma_2', mes = '2026-09') =>
  forma === 'sem_forma' ? [] : [{ vigenciaInicio: '2026-01', forma }]

const GRUPO: DadosFolha = {
  ...VAZIO,
  funcionarios: [
    func({ id: 'u1', nome: 'Vendedor', papel: 'vendedor' }),
    func({ id: 'u2', nome: 'Gerente', papel: 'aux_adm' }),
    func({ id: 'u3', nome: 'Mecanico', papel: 'mecanico' }),
  ],
  configs: [config({ usuarioId: 'u1' }), config({ usuarioId: 'u2' }), config({ usuarioId: 'u3' })],
  faixas: [{ id: 'f1', valorMinimoVendas: '90000', premiacao: '1500' }],
  regras: [
    regra({ id: 'r1', usuarioId: 'u1', tipo: 'comissao', base: 'padrao', percentual: '1' }),
    regra({ id: 'r2', usuarioId: 'u2', tipo: 'comissao', base: 'loja_total', percentual: '0.5' }),
    regra({ id: 'r3', usuarioId: 'u2', tipo: 'premiacao', base: 'loja_motos', percentual: '0.2' }),
    regra({ id: 'r4', usuarioId: 'u3', tipo: 'comissao', base: 'padrao', percentual: '10' }),
  ],
  vendasPorVendedor: [{ vendedorId: 'u1', total: '80000', bruto: '100000' }],
  motosPorLoja: [{ lojaId: 'L1', total: '400000', bruto: '450000' }],
  pecasPorLoja: [{ lojaId: 'L1', total: '10000' }],
  servicosPorLoja: [{ lojaId: 'L1', total: '5000' }],
  osPorMecanico: [{ mecanicoId: 'u3', total: '3000' }],
  ajustes: [{ id: 'a1', lojaId: 'L1', lojaNome: 'Pouso Alegre', tipo: 'motos', usuarioId: 'u1', usuarioNome: 'Vendedor', valor: '1000', observacao: null }],
}

const apurar = (formaLinhas: DadosFolha['formaLinhas'], mes = '2026-09') => agregarFolha({ ...GRUPO, formaLinhas, mes })
const porId = (r: ReturnType<typeof agregarFolha>, id: string) => r.ativos.find(f => f.id === id)!

test('regressão (#514): sem forma e forma 2 saem como antes, centavo por centavo', () => {
  for (const forma of ['sem_forma', 'forma_2'] as const) {
    const r = apurar(formaDo(forma))
    const u1 = porId(r, 'u1'), u2 = porId(r, 'u2'), u3 = porId(r, 'u3')
    assert.equal(u1.regras[0].valorBase, 81000, forma)     // líquido 80 mil + ajuste de 1 mil
    assert.equal(u1.comissao, 810, forma)
    assert.equal(u1.premiacaoFaixa, 0, forma)               // OTE sobre o líquido: 81 mil < 90 mil
    assert.equal(u2.regras[0].valorBase, 416000, forma)     // motos 401 mil + peças 10 mil + OS 5 mil
    assert.equal(u2.comissao, 2080, forma)
    assert.equal(u2.premiacao, 802, forma)                  // 0,2% de 401 mil
    assert.equal(u3.comissao, 300, forma)
    assert.equal(r.totais.comissoes, 3190, forma)
    assert.equal(r.totais.premiacoes, 802, forma)
    assert.equal(r.totais.geral, 9992, forma)
  }
})

test('forma 1: comissão de motos do vendedor sobre o valor cheio, com o ajuste de moto', () => {
  const r = apurar(formaDo('forma_1'))
  const u1 = porId(r, 'u1')
  assert.equal(u1.regras[0].valorBase, 101000)            // cheio 100 mil + ajuste de 1 mil
  assert.equal(u1.comissao, 1010)
  assert.equal(r.formaDoMes, 'forma_1')
})

test('forma 1: loja_total troca só a parte de motos pelo cheio; peças e OS seguem como hoje', () => {
  const u2 = porId(apurar(formaDo('forma_1')), 'u2')
  assert.equal(u2.regras.find(x => x.id === 'r2')!.valorBase, 466000)   // motos 451 mil + peças 10 mil + OS 5 mil
  assert.equal(u2.regras.find(x => x.id === 'r2')!.valor, 2330)
})

test('forma 1: regra de premiação com base de motos também usa o valor cheio', () => {
  const u2 = porId(apurar(formaDo('forma_1')), 'u2')
  assert.equal(u2.regras.find(x => x.id === 'r3')!.valorBase, 451000)
  assert.equal(u2.premiacao, 902)                          // 0,2% de 451 mil
})

test('forma 1: OTE continua sobre o líquido (81 mil fica abaixo de 90 mil, o cheio passaria)', () => {
  const u1 = porId(apurar(formaDo('forma_1')), 'u1')
  assert.equal(u1.premiacaoFaixa, 0)
  assert.equal(u1.premiacao, 0)
})

test('forma 1: a linha de regra marca a base cheia só nas regras de motos', () => {
  const r = apurar(formaDo('forma_1'))
  assert.equal(porId(r, 'u1').regras[0].baseCheia, true)   // padrão do vendedor = motos
  assert.equal(porId(r, 'u2').regras.find(x => x.id === 'r2')!.baseCheia, true)
  assert.equal(porId(r, 'u3').regras[0].baseCheia, false)  // mão de obra do mecânico
})

test('troca de forma vale a partir do mês de vigência, e o mês anterior não muda', () => {
  const linhas = [
    { vigenciaInicio: '2026-01', forma: 'forma_2' as const },
    { vigenciaInicio: '2026-10', forma: 'forma_1' as const },
  ]
  const antes = apurar(linhas, '2026-09')
  const depois = apurar(linhas, '2026-10')
  assert.equal(antes.formaDoMes, 'forma_2')
  assert.equal(porId(antes, 'u1').comissao, 810)
  assert.equal(depois.formaDoMes, 'forma_1')
  assert.equal(porId(depois, 'u1').comissao, 1010)
})
