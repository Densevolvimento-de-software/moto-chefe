// Ordena valores (ids, nomes) para comparar com deepEqual: o banco não garante a ordem em que devolve as linhas.
export const ordenado = (xs: readonly string[]): string[] => [...xs].sort()
