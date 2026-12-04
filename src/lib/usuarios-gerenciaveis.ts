import { db } from '@/lib/db'
import { usuarios, lojas } from '@/lib/db/schema'
import { asc, eq } from 'drizzle-orm'
import { ehGestorDeUsuarios, podeGerenciar, type CadastroGestao, type Gestor } from '@/lib/gestao-usuarios'
import { rotularLojasDosGrupos } from '@/lib/lojas-dos-grupos-visiveis'
import { lojasAtivasDosGrupos } from '@/lib/queries/lojas-dos-grupos'

type Exec = Pick<typeof db, 'select'>

// Lista de /admin/usuarios recortada pela regra de @/lib/gestao-usuarios (#322). Filtra
// em memória para não ter uma segunda cópia da regra em SQL: são dezenas de usuários.
export async function listarUsuariosGerenciaveis(
  gestor: Pick<Gestor, 'papel' | 'gruposVisiveis'>,
  exec: Exec = db,
) {
  if (!ehGestorDeUsuarios(gestor)) return []
  const todos = await exec
    .select({
      id:       usuarios.id,
      nome:     usuarios.nome,
      email:    usuarios.email,
      papel:    usuarios.papel,
      papeisExtras: usuarios.papeisExtras,
      lojaId:   usuarios.lojaId,
      lojaNome: lojas.nome,
      conecta:  usuarios.conecta,
      gruposAprovacao:         usuarios.gruposAprovacao,
      aprovaPagamentoSensivel: usuarios.aprovaPagamentoSensivel,
      categorizaDespesaBanco:  usuarios.categorizaDespesaBanco,
      gruposAcesso:            usuarios.gruposAcesso,
      ativo:                   usuarios.ativo,
      modulosExtras:           usuarios.modulosExtras,
      modulosBloqueados:       usuarios.modulosBloqueados,
      cargoId:                 usuarios.cargoId,
      contaId:                 usuarios.contaId,
      // Grupo da loja fixa: já aprova nele por padrão, então o formulário
      // mostra esse grupo como fixo em vez de oferecê-lo como opção.
      grupoDaLojaId:           lojas.grupoId,
    })
    .from(usuarios)
    .leftJoin(lojas, eq(usuarios.lojaId, lojas.id))
    .orderBy(asc(usuarios.nome))
  return todos.filter(u => podeGerenciar(gestor, {
    papel: u.papel, grupoDaLoja: u.grupoDaLojaId, gruposAcesso: u.gruposAcesso ?? [], gruposAprovacao: u.gruposAprovacao ?? [],
  }))
}

// Estado gravado do alvo, lido no servidor: a tela não decide quem está no alcance.
export async function cadastroAtual(id: string, exec: Exec = db): Promise<(CadastroGestao & { id: string }) | null> {
  const [u] = await exec
    .select({
      id: usuarios.id, papel: usuarios.papel, grupoDaLoja: lojas.grupoId, ativo: usuarios.ativo,
      gruposAcesso: usuarios.gruposAcesso, gruposAprovacao: usuarios.gruposAprovacao, modulosExtras: usuarios.modulosExtras, modulosBloqueados: usuarios.modulosBloqueados,
      aprovaPagamentoSensivel: usuarios.aprovaPagamentoSensivel, cargoId: usuarios.cargoId,
    })
    .from(usuarios).leftJoin(lojas, eq(usuarios.lojaId, lojas.id)).where(eq(usuarios.id, id)).limit(1)
  if (!u) return null
  return { ...u, gruposAcesso: u.gruposAcesso ?? [], gruposAprovacao: u.gruposAprovacao ?? [], modulosExtras: u.modulosExtras ?? [], modulosBloqueados: u.modulosBloqueados ?? [] }
}

// O que o formulário pede, com o grupo da loja escolhida resolvido no banco.
export async function cadastroPedido(
  dados: { papel: string; cargoId?: string | null; lojaId: string | null; gruposAcesso: string[]; gruposAprovacao: string[]; modulosExtras: string[]; modulosBloqueados: string[]; aprovaPagamentoSensivel: boolean },
  ativo: boolean,
  exec: Exec = db,
): Promise<CadastroGestao> {
  const [loja] = dados.lojaId
    ? await exec.select({ grupoId: lojas.grupoId }).from(lojas).where(eq(lojas.id, dados.lojaId)).limit(1)
    : []
  return {
    papel: dados.papel, cargoId: dados.cargoId ?? null, grupoDaLoja: loja?.grupoId ?? null, lojaPedida: !!dados.lojaId, ativo,
    gruposAcesso: dados.gruposAcesso, gruposAprovacao: dados.gruposAprovacao, modulosExtras: dados.modulosExtras, modulosBloqueados: dados.modulosBloqueados,
    aprovaPagamentoSensivel: dados.aprovaPagamentoSensivel,
  }
}

// Lojas que o sócio pode escolher: as ativas de todos os grupos que ele vê, não só do grupo
// ativo. Com mais de um grupo, o nome leva o grupo, porque lojas de grupos diferentes podem
// ter nomes parecidos.
export async function lojasDosGruposVisiveis(gruposVisiveis: string[], exec: Exec = db) {
  return rotularLojasDosGrupos(await lojasAtivasDosGrupos(gruposVisiveis, exec))
}
