// Leitura e gravação da opção "metas individuais" do grupo (#441). Quem grava confere o papel antes
// (exigirAdminGeral, na action). Gravação e log saem na mesma transação; o `ne` na condição faz um
// clique duplo gravar e registrar uma vez só.
import { and, eq, isNull, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { contas, grupos } from '@/lib/db/schema'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import type { ResultadoAction } from '@/lib/resultado-action'
import { MENSAGEM_GRUPO_NAO_ENCONTRADO, type PedidoDeOpcao } from '@/lib/metas-individuais-opcao'

type Leitor = Pick<typeof db, 'select'>
type Escritor = Pick<typeof db, 'select' | 'update' | 'transaction'>

// A opção de um grupo. Quem chama passa o grupo da sessão ou do registro, nunca um id do navegador sem conferir.
export async function grupoTemMetasIndividuais(grupoId: string, exec: Leitor = db): Promise<boolean> {
  const [linha] = await exec.select({ ligada: grupos.metasIndividuaisLigadas }).from(grupos)
    .where(eq(grupos.id, grupoId)).limit(1)
  return linha?.ligada ?? false
}

// Só grupo ativo de Conta ativa: fora disso a frase é a de grupo inexistente.
export async function gravarOpcaoMetasIndividuais(adminId: string, pedido: PedidoDeOpcao, exec: Escritor = db): Promise<ResultadoAction> {
  return exec.transaction(async tx => {
    const [alvo] = await tx.select({ nome: grupos.nome, atual: grupos.metasIndividuaisLigadas }).from(grupos)
      .innerJoin(contas, eq(contas.id, grupos.contaId))
      .where(and(eq(grupos.id, pedido.grupoId), eq(grupos.ativo, true), isNull(contas.desativadaEm)))
      .limit(1)
    if (!alvo) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
    const [trocado] = await tx.update(grupos).set({ metasIndividuaisLigadas: pedido.ligada })
      .where(and(eq(grupos.id, pedido.grupoId), ne(grupos.metasIndividuaisLigadas, pedido.ligada)))
      .returning({ id: grupos.id })
    if (!trocado) return { ok: true, dados: undefined }
    await registrarAcaoSensivel({
      tipo: 'opcao_grupo_alterada', usuarioId: adminId, grupoId: pedido.grupoId,
      detalhe: { opcao: 'metas_individuais', grupoId: pedido.grupoId, grupoNome: alvo.nome, de: alvo.atual, para: pedido.ligada },
    }, tx)
    return { ok: true, dados: undefined }
  })
}
