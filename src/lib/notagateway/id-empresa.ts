/**
 * O id da empresa na NG é um GUID que a NG devolve em minúsculas, e a credencial pode ter sido colada em maiúsculas (#940).
 * Por isso comparação e gravação usam sempre esta forma.
 */
export const idDaEmpresaNg = (id: string): string => id.trim().toLowerCase()

export const mesmoIdDaEmpresaNg = (recebido: unknown, gravado: string): boolean =>
  typeof recebido === 'string' && idDaEmpresaNg(recebido) === idDaEmpresaNg(gravado)
