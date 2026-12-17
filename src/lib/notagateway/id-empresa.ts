/**
 * Id da empresa no formato GUID é gravado e comparado em minúsculas: a credencial pode ter sido colada em maiúsculas (#940).
 * Outro formato fica como digitado, porque a NG não garante que ignore a caixa dele.
 */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const idDaEmpresaNg = (id: string): string => {
  const limpo = id.trim()
  return GUID.test(limpo) ? limpo.toLowerCase() : limpo
}

export const mesmoIdDaEmpresaNg = (recebido: unknown, gravado: string): boolean =>
  typeof recebido === 'string' && idDaEmpresaNg(recebido) === idDaEmpresaNg(gravado)
