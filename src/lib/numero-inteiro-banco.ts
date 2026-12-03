import { MAIOR_NUMERO_DO_CURSOR } from '@/lib/api-leitura-pagina'

/** Cabe na coluna `integer` do banco. Fora disso o Postgres recusa a consulta inteira, não só a linha. */
export const cabeNoIntegerDoBanco = (n: number): boolean => Number.isSafeInteger(n) && n <= MAIOR_NUMERO_DO_CURSOR
