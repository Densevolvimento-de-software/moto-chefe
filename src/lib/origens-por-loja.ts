// Catálogo de origens de cada loja da lista (#473). A gravação confere a origem contra o grupo da loja
// da moto (validarOrigemVenda), então cada linha da tela recebe só o catálogo do grupo da sua loja.
// Pura: quem lê o banco é a consulta em @/lib/queries/origens-venda.

export function origensPorLoja<O extends { grupoId: string }>(
  origens: O[],
  lojas: { id: string; grupoId: string }[],
): Record<string, O[]> {
  return Object.fromEntries(lojas.map(l => [l.id, origens.filter(o => o.grupoId === l.grupoId)]))
}
