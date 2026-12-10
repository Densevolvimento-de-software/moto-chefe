import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataBrParaIso, dataPuraBr, dataEAsHoraBrt, dataEHoraBrt, dataEHoraComSegundosBrt, diaPorExtensoBrt, diaBrt, diaMesBr, diaCurtoBrt, anoBrt, diaEHoraBrt, fimDoDiaBrt, hojeBrt, inicioDoDiaBrt, mesBrt, parseDataInput, parseDateTimeInputBrt, periodoDoMesBrt, primeiroDiaDoMesBrt, rotuloMesCurto, rotuloMesCurtoAA, toDateTimeInputBrt } from './data-venda'

test('mesBrt: virada de mês à noite NÃO pula pro mês seguinte', () => {
  // 01/08 02:00Z = 31/07 23:00 em Brasília — ainda é julho.
  assert.equal(mesBrt(new Date('2026-08-01T02:00:00.000Z')), '2026-07')
  assert.equal(new Date('2026-08-01T02:00:00.000Z').toISOString().slice(0, 7), '2026-08')
})

test('hojeBrt: noite de Brasília NÃO vira o dia seguinte (o bug do lançamento de venda)', () => {
  // 01/08 02:00Z = 31/07 23:00 em Brasília — a venda é do dia 31.
  const instante = new Date('2026-08-01T02:00:00.000Z')
  assert.equal(hojeBrt(instante), '2026-07-31')
  // Prova do bug antigo: toISOString daria o dia 01 (UTC), que escondia a venda do filtro de julho.
  assert.equal(instante.toISOString().slice(0, 10), '2026-08-01')
})

test('hojeBrt: durante o dia bate com o dia UTC', () => {
  assert.equal(hojeBrt(new Date('2026-07-31T15:00:00.000Z')), '2026-07-31')
})

test('ancora no meio-dia UTC, não na meia-noite', () => {
  assert.equal(parseDataInput('2026-07-31').toISOString(), '2026-07-31T12:00:00.000Z')
})

test('mesmo dia do calendário em Brasília e em UTC', () => {
  const d = parseDataInput('2026-07-31')
  assert.equal(d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }), '31/07/2026')
  assert.equal(d.toLocaleDateString('pt-BR', { timeZone: 'UTC' }), '31/07/2026')
})

test('não vira o dia dentro da faixa UTC-11..UTC+11', () => {
  const d = parseDataInput('2026-07-31')
  // Havaí (UTC-10) e Tóquio (UTC+9) — extremos bem além de qualquer fuso do Brasil
  assert.equal(d.toLocaleDateString('pt-BR', { timeZone: 'Pacific/Honolulu' }), '31/07/2026')
  assert.equal(d.toLocaleDateString('pt-BR', { timeZone: 'Asia/Tokyo' }), '31/07/2026')
})

test('rejeita formato fora de YYYY-MM-DD', () => {
  assert.throws(() => parseDataInput('31/07/2026'))
  assert.throws(() => parseDataInput(''))
})

// ─── limites do dia em Brasília ───────────────────────────────────────────────
// Filtrar "até 31/07" com `new Date('2026-07-31')` compara contra a MEIA-NOITE
// UTC do dia 31. Como as vendas são gravadas às 12:00Z (parseDataInput), toda
// venda do próprio dia 31 ficava de fora: 12 vendas e R$ 159.494,46 sumiram do
// filtro de julho/2026 por causa disso.

test('o fim do dia cobre a venda gravada ao meio-dia UTC', () => {
  const venda = parseDataInput('2026-07-31')
  assert.ok(venda <= fimDoDiaBrt('2026-07-31'), 'venda do dia 31 tem que caber no filtro até 31')
})

test('o início do dia cobre a venda gravada ao meio-dia UTC', () => {
  const venda = parseDataInput('2026-07-01')
  assert.ok(venda >= inicioDoDiaBrt('2026-07-01'), 'venda do dia 1 tem que caber no filtro desde 1')
})

test('os limites são as bordas do dia em Brasília, não em UTC', () => {
  assert.equal(inicioDoDiaBrt('2026-07-01').toISOString(), '2026-07-01T03:00:00.000Z')
  assert.equal(fimDoDiaBrt('2026-07-31').toISOString(), '2026-08-01T02:59:59.999Z')
})

test('o dia seguinte fica de fora', () => {
  const venda = parseDataInput('2026-08-01')
  assert.ok(venda > fimDoDiaBrt('2026-07-31'), 'venda de agosto não pode entrar no filtro de julho')
})

test('evento noturno do último dia continua no mês certo', () => {
  // OS concluída às 22h de 31/07 em Brasília = 01/08 01:00Z.
  const osNoturna = new Date('2026-08-01T01:00:00.000Z')
  assert.ok(osNoturna <= fimDoDiaBrt('2026-07-31'), 'evento das 22h do dia 31 é de julho')
})

test('rejeita formato fora de YYYY-MM-DD', () => {
  assert.throws(() => inicioDoDiaBrt('31/07/2026'))
  assert.throws(() => fimDoDiaBrt(''))
})

test('dia e hora em Brasília: 12:20 UTC vira 09:20', () => {
  assert.equal(diaEHoraBrt('2026-10-09T12:20:16.000Z'), '09/10 às 09:20')
})

test('data completa e hora em Brasília: 01:30 UTC de 13/11 ainda é 22:30 de 12/11', () => {
  assert.equal(dataEHoraBrt('2026-11-13T01:30:00.000Z'), '12/11/2026 22:30')
})

test('diaBrt e diaCurtoBrt usam o dia de Brasília: 22h30 de 31/10 em UTC-3 é 01h30 de 01/11 em UTC', () => {
  assert.equal(diaBrt('2026-11-01T01:30:00.000Z'), '31/10/2026')
  assert.equal(diaCurtoBrt('2026-11-01T01:30:00.000Z'), '31/10')
})

test('rotuloMesCurto: "AAAA-MM" vira "out/2026"', () => {
  assert.equal(rotuloMesCurto('2026-10'), 'out/2026')
  assert.equal(rotuloMesCurto('2026-01'), 'jan/2026')
  assert.equal(rotuloMesCurto('2026-12'), 'dez/2026')
})

test('rotuloMesCurtoAA: ano e mês viram "out/26", aceitando número ou texto', () => {
  assert.equal(rotuloMesCurtoAA(2026, 10), 'out/26')
  assert.equal(rotuloMesCurtoAA('2026', '01'), 'jan/26')
  assert.equal(rotuloMesCurtoAA(2027, 12), 'dez/27')
})

test('dataBrParaIso: dd/mm/aaaa vira aaaa-mm-dd; data que não existe ou fora do formato vira null', () => {
  assert.equal(dataBrParaIso('03/11/2026'), '2026-11-03')
  assert.equal(dataBrParaIso(' 29/02/2028 '), '2028-02-29')
  for (const ruim of ['31/02/2026', '29/02/2027', '3/11/2026', '2026-11-03', 'xx/yy/zzzz', '']) {
    assert.equal(dataBrParaIso(ruim), null, ruim)
  }
})

test('dataPuraBr: data pura sai no mesmo dia, onde o diaBrt daria o dia anterior', () => {
  assert.equal(dataPuraBr('2026-10-09'), '09/10/2026')
  assert.equal(diaBrt('2026-10-09'), '08/10/2026')
})

test('dataPuraBr: 1º de janeiro sai com o ano do próprio texto', () => {
  assert.equal(dataPuraBr('2026-01-01'), '01/01/2026')
})

test('dataPuraBr: competência AAAA-MM vira MM/AAAA', () => {
  assert.equal(dataPuraBr('2026-10'), '10/2026')
})

test('dataPuraBr: texto sem hífen (o "—" das telas) sai igual', () => {
  assert.equal(dataPuraBr('—'), '—')
})

test('primeiroDiaDoMesBrt: 22h do último dia do mês ainda é o mês de Brasília', () => {
  // 2026-11-01T01:00Z = 31/10 às 22h em Brasília
  assert.equal(primeiroDiaDoMesBrt(new Date('2026-11-01T01:00:00.000Z')), '2026-10-01')
  assert.equal(primeiroDiaDoMesBrt(new Date('2026-11-14T15:00:00.000Z')), '2026-11-01')
})

// Período padrão das telas (#915): 22h de Brasília no último dia do mês já é o dia 1º seguinte em UTC.
test('periodoDoMesBrt: no último dia do mês às 22h, o padrão fica no mês de Brasília', () => {
  assert.deepEqual(periodoDoMesBrt({}, new Date('2026-11-01T01:00:00.000Z')), { de: '2026-10-01', ate: '2026-10-31' })
})

test('periodoDoMesBrt: na virada exata das 21h00, ainda é o último dia do mês', () => {
  assert.deepEqual(periodoDoMesBrt({}, new Date('2026-11-01T00:00:00.000Z')), { de: '2026-10-01', ate: '2026-10-31' })
})

test('periodoDoMesBrt: em 31/12 às 23h não pula para janeiro do ano seguinte', () => {
  assert.deepEqual(periodoDoMesBrt({}, new Date('2027-01-01T02:00:00.000Z')), { de: '2026-12-01', ate: '2026-12-31' })
})

test('periodoDoMesBrt: durante o dia vai do dia 1º até hoje', () => {
  assert.deepEqual(periodoDoMesBrt({}, new Date('2026-11-14T15:00:00.000Z')), { de: '2026-11-01', ate: '2026-11-14' })
})

test('periodoDoMesBrt: período válido da URL é mantido', () => {
  assert.deepEqual(
    periodoDoMesBrt({ de: '2026-09-05', ate: '2026-09-20' }, new Date('2026-11-01T01:00:00.000Z')),
    { de: '2026-09-05', ate: '2026-09-20' },
  )
})

test('periodoDoMesBrt: só o início na URL, às 22h do último dia, completa o fim com o dia de Brasília', () => {
  assert.deepEqual(periodoDoMesBrt({ de: '2026-10-10' }, new Date('2026-11-01T01:00:00.000Z')), { de: '2026-10-10', ate: '2026-10-31' })
})

test('periodoDoMesBrt: dia que não existe ou formato torto cai no padrão', () => {
  const agora = new Date('2026-11-14T15:00:00.000Z')
  const padrao = { de: '2026-11-01', ate: '2026-11-14' }
  assert.deepEqual(periodoDoMesBrt({ de: '2026-02-30', ate: '2026-04-31' }, agora), padrao)
  assert.deepEqual(periodoDoMesBrt({ de: '2026-1-5', ate: 'lixo' }, agora), padrao)
})

test('periodoDoMesBrt: mês 13 na URL cai no padrão, sem quebrar a página', () => {
  assert.deepEqual(
    periodoDoMesBrt({ de: '2026-13-01', ate: '2026-00-10' }, new Date('2026-11-14T15:00:00.000Z')),
    { de: '2026-11-01', ate: '2026-11-14' },
  )
})

test('periodoDoMesBrt: 29/02 de ano bissexto é dia válido; só o fim na URL completa o início com o dia 1º', () => {
  const agora = new Date('2026-11-14T15:00:00.000Z')
  assert.deepEqual(periodoDoMesBrt({ de: '2024-02-29', ate: '2024-03-10' }, agora), { de: '2024-02-29', ate: '2024-03-10' })
  assert.deepEqual(periodoDoMesBrt({ ate: '2026-11-10' }, agora), { de: '2026-11-01', ate: '2026-11-10' })
})

test('diaMesBr: dia e mês da data pura, sem passar pelo fuso', () => {
  assert.equal(diaMesBr('2026-10-09'), '09/10')
  assert.equal(diaMesBr('2026-01-31'), '31/01')
})

test('dataEHoraComSegundosBrt mostra os segundos, em Brasília, e a meia-noite como 00', () => {
  assert.equal(dataEHoraComSegundosBrt('2026-11-30T19:09:53.000Z'), '30/11/2026 16:09:53')
  assert.equal(dataEHoraComSegundosBrt('2026-11-30T03:00:05.000Z'), '30/11/2026 00:00:05')
})

test('anoBrt: 31/12 à noite em Brasília ainda é o ano de 31/12, mesmo com UTC já no ano seguinte', () => {
  assert.equal(anoBrt(new Date('2027-01-01T02:30:00Z')), 2026)
  assert.equal(anoBrt(new Date('2026-07-01T12:00:00Z')), 2026)
})

test('dataEAsHoraBrt: instante em UTC sai no horário de Brasília', () => {
  // 16:12Z é 13:12 em Brasília (caso da Maria Eduarda, histórico da moto)
  assert.equal(dataEAsHoraBrt('2026-12-10T16:12:00.000Z'), '10/12/2026 às 13:12')
  assert.equal(dataEAsHoraBrt(new Date('2026-12-10T16:12:00.000Z')), '10/12/2026 às 13:12')
})

test('diaPorExtensoBrt: depois das 21h de Brasília o dia não pula pro seguinte', () => {
  // 02:00Z de 11/12 ainda é 10/12 às 23:00 em Brasília
  assert.equal(diaPorExtensoBrt('2026-12-11T02:00:00.000Z'), '10 de dezembro de 2026')
})

// ─── campo datetime-local: horário de Brasília ────────────────────────────────
// O input manda "AAAA-MM-DDTHH:mm" sem fuso, no horário que o usuário digitou em Brasília. Lido com
// `new Date(texto)`, o texto cai no fuso do processo: na Vercel (UTC), 14:00 virava 14:00Z, que é 11:00 (#684).

test('campo datetime-local: 14:00 digitado em Brasília é 17:00Z', () => {
  assert.equal(parseDateTimeInputBrt('2026-12-10T14:00').toISOString(), '2026-12-10T17:00:00.000Z')
})

test('campo datetime-local: o mesmo instante com o processo em UTC, em Brasília e em Tóquio', () => {
  const tzOriginal = process.env.TZ
  try {
    for (const tz of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
      process.env.TZ = tz
      assert.equal(parseDateTimeInputBrt('2026-12-10T14:00').toISOString(), '2026-12-10T17:00:00.000Z', tz)
    }
  } finally {
    if (tzOriginal === undefined) delete process.env.TZ
    else process.env.TZ = tzOriginal
  }
})

test('campo datetime-local: 23:30 de Brasília é 02:30Z do dia seguinte', () => {
  assert.equal(parseDateTimeInputBrt('2026-12-10T23:30').toISOString(), '2026-12-11T02:30:00.000Z')
})

test('campo datetime-local: o instante volta para o texto de Brasília, inclusive na virada do dia', () => {
  assert.equal(toDateTimeInputBrt(new Date('2026-12-11T02:30:00.000Z')), '2026-12-10T23:30')
  assert.equal(toDateTimeInputBrt(new Date('2026-12-10T17:00:00.000Z')), '2026-12-10T14:00')
})

test('campo datetime-local: ida e volta devolvem o mesmo texto', () => {
  for (const texto of ['2026-12-10T14:00', '2026-12-10T23:30', '2026-01-01T00:00', '2026-12-31T23:59', '2028-02-29T08:15']) {
    assert.equal(toDateTimeInputBrt(parseDateTimeInputBrt(texto)), texto)
  }
})

test('campo datetime-local: rejeita formato fora de AAAA-MM-DDTHH:mm e data ou hora que não existe', () => {
  for (const ruim of ['', '2026-12-10', '10/12/2026 14:00', '2026-12-10 14:00', '2026-12-10T14', '2026-02-30T10:00', '2026-12-10T24:00', '2026-12-10T14:60']) {
    assert.throws(() => parseDateTimeInputBrt(ruim), Error, ruim)
  }
})
