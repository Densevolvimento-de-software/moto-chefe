// Escopo de lojas das telas de Vendas (#505, #473). A regra pura está em vendas-relatorio.ts; o banco é
// lido por quem chama (listarLojasDaVisao, uma vez por tela). Lista e impressão usam esta função: o papel
// impresso sai com o mesmo escopo que a tela mostra.
import { ehAdminDeLojas, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = { papel: string; lojaId: string | null }

export function escopoDeLojasVisiveis(usuario: Usuario, lojasDaVisao: { id: string }[]): { lojaIdsVisiveis: string[]; permitidas: string[] } {
  const lojaIdsVisiveis = ehAdminDeLojas(usuario.papel) ? lojasDaVisao.map(l => l.id) : []
  return { lojaIdsVisiveis, permitidas: lojasPermitidas(usuario, lojaIdsVisiveis) }
}

// Grupos das lojas que saem na impressão (não o grupo ativo): o cabeçalho diz o que está no papel.
// Um nome por grupo (pelo id): dois grupos com o mesmo nome aparecem os dois.
export function gruposDasLojasImpressas(lojas: { id: string; grupoId: string; grupoNome: string }[], lojaIds: string[]): string {
  const porGrupo = new Map(lojas.filter(l => lojaIds.includes(l.id)).map(l => [l.grupoId, l.grupoNome]))
  return [...porGrupo.values()].join(', ')
}
