import { addDias } from '@/lib/calendario'

// Dias sem expediente bancário (Resolução CMN 4.880/2020): sábado, domingo, feriado nacional, segunda e
// terça de Carnaval, Corpus Christi e o último dia útil do ano, sem atendimento. Os feriados são os da
// lista da Febraban (inclui a Sexta-feira Santa). Estadual ou municipal não adia o vencimento, por decisão.
const FERIADOS_FIXOS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']
// Em dias a partir da Páscoa: Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi.
const FERIADOS_MOVEIS = [-48, -47, -2, 60]

/** Domingo de Páscoa do ano (algoritmo gregoriano de Meeus, Jones e Butcher). */
function pascoa(ano: number): string {
  const a = ano % 19
  const b = Math.floor(ano / 100)
  const c = ano % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  return addDias(`${ano}-03-22`, h + l - 7 * m)
}

const diaDaSemana = (dia: string) => new Date(`${dia}T00:00:00Z`).getUTCDay()

/** 31/12, ou a sexta anterior quando ele cai no fim de semana. */
function ultimoDiaUtilDoAno(ano: number): string {
  const dia31 = `${ano}-12-31`
  const semana = diaDaSemana(dia31)
  return addDias(dia31, semana === 6 ? -1 : semana === 0 ? -2 : 0)
}

function ehDiaUtil(dia: string): boolean {
  const ano = Number(dia.slice(0, 4))
  return diaDaSemana(dia) !== 0 && diaDaSemana(dia) !== 6
    && !FERIADOS_FIXOS.includes(dia.slice(5))
    && !FERIADOS_MOVEIS.some(n => addDias(pascoa(ano), n) === dia)
    && dia !== ultimoDiaUtilDoAno(ano)
}

/** O próprio `dia` ('AAAA-MM-DD'), se os bancos abrem nele; senão, o primeiro dia útil seguinte. */
export function proximoDiaUtilBancario(dia: string): string {
  return ehDiaUtil(dia) ? dia : proximoDiaUtilBancario(addDias(dia, 1))
}
