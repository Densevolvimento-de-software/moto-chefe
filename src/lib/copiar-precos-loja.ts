// Copiar os preços de uma loja para outras do grupo (#932). A prévia e a gravação passam pelo mesmo `planejar`: o que a tela mostra
// é o que grava. Só os modelos que as duas lojas já têm; nenhum modelo nasce no destino. Lojas, grupo e Conta saem do servidor.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { precificacaoLoja } from '@/lib/db/schema'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { chaveNome } from '@/lib/precificacao-modelos'
import { RecusaUsuario } from '@/lib/resultado-action'
import { travarPrecificacaoDaLoja } from '@/lib/tabela-preco-padrao'
import { exigirLojasEditaveis, type GrupoDaConta as Grupo } from '@/lib/taxas-da-loja'

type Leitor = Pick<typeof db, 'select'>
type Loja = { id: string; nome: string }
type Linha = typeof precificacaoLoja.$inferSelect

// O que a cópia leva da linha de preço; o resto dela é chave, nome e data. Taxas não entram: são de outra tabela.
const CAMPOS = ['valorMinimo', 'custo', 'valor12x', 'ativo', 'imagemUrl'] as const satisfies readonly (keyof Linha)[]
type Campo = (typeof CAMPOS)[number]

export type PreviaDaLoja = {
  lojaId: string
  nome: string
  mudam: number
  iguais: number
  /** Dos que mudam, quantos passam de ativo a inativo (a venda deixa de conferir o mínimo deles). */
  ficamInativos: number
  /** Modelos que só a origem tem: não nascem no destino. */
  fora: string[]
}
export type PreviaDaCopia = { origem: string; lojas: PreviaDaLoja[]; repetidosNaOrigem: string[] }

async function conferirLojas(exec: Leitor, grupo: Grupo, origemId: unknown, pedidas: unknown) {
  const [origem] = await exigirLojasEditaveis(exec, grupo, [origemId])
  const destinos = await exigirLojasEditaveis(exec, grupo, pedidas)
  if (destinos.length === 0) throw new RecusaUsuario('Marque ao menos uma loja')
  if (destinos.some(d => d.id === origem.id)) throw new RecusaUsuario('A loja de origem não entra entre as de destino')
  return { origem, destinos }
}

/** Lê origem e destinos e decide o que muda. Modelo com nome repetido na origem não se copia (qual das linhas valeria?). */
async function planejar(exec: Leitor, origem: Loja, destinos: Loja[]) {
  const linhas = await exec.select().from(precificacaoLoja).where(inArray(precificacaoLoja.lojaId, [origem.id, ...destinos.map(d => d.id)]))
  const daLoja = (lojaId: string) => Map.groupBy(linhas.filter(l => l.lojaId === lojaId), l => chaveNome(l.nome))
  const naOrigem = [...daLoja(origem.id)].sort(([a], [b]) => a.localeCompare(b))
  const copiaveis = naOrigem.flatMap(([chave, ls]) => (ls.length === 1 ? [[chave, ls[0]] as const] : []))

  // Pares (linha do destino, linha da origem) decididos aqui; a gravação segue estes ids e não casa os nomes de novo.
  const trocar: { destinoId: string; origemId: string }[] = []
  const lojas = destinos.map(d => {
    const noDestino = daLoja(d.id)
    const previa: PreviaDaLoja = { lojaId: d.id, nome: d.nome, mudam: 0, iguais: 0, ficamInativos: 0, fora: [] }
    for (const [chave, modelo] of copiaveis) {
      const nele = noDestino.get(chave)
      if (!nele) { previa.fora.push(chave); continue }
      const diferentes = nele.filter(l => CAMPOS.some(c => l[c] !== modelo[c]))
      if (diferentes.length === 0) { previa.iguais++; continue }
      previa.mudam++
      if (!modelo.ativo && diferentes.some(l => l.ativo)) previa.ficamInativos++
      trocar.push(...diferentes.map(l => ({ destinoId: l.id, origemId: modelo.id })))
    }
    return previa
  })
  const repetidosNaOrigem = naOrigem.filter(([, ls]) => ls.length > 1).map(([chave]) => chave)
  return { previa: { origem: origem.nome, lojas, repetidosNaOrigem } satisfies PreviaDaCopia, trocar }
}

/** O que a cópia faria, sem gravar nada. */
export async function previaDaCopia(exec: Leitor, grupo: Grupo, origemId: unknown, pedidas: unknown): Promise<PreviaDaCopia> {
  const { origem, destinos } = await conferirLojas(exec, grupo, origemId, pedidas)
  return (await planejar(exec, origem, destinos)).previa
}

/** Copia para todas as lojas pedidas ou para nenhuma, em uma transação, e devolve o que gravou (recalculado aqui, com as lojas travadas). */
export async function copiarPrecos(
  dados: { usuarioId: string; grupo: Grupo; origemId: unknown; pedidas: unknown },
  exec: Pick<typeof db, 'transaction'> = db,
): Promise<PreviaDaCopia> {
  return exec.transaction(async tx => {
    const { origem, destinos } = await conferirLojas(tx, dados.grupo, dados.origemId, dados.pedidas)
    // A origem também: quem salva ou importa preço dela segura a mesma trava, então o plano e o `update` leem a mesma origem.
    // Em ordem de id: duas cópias que se cruzam esperam uma pela outra em vez de travar juntas.
    for (const id of [origem.id, ...destinos.map(d => d.id)].sort()) await travarPrecificacaoDaLoja(tx, id)
    const { previa, trocar } = await planejar(tx, origem, destinos)

    if (trocar.length > 0) {
      const daOrigem = alias(precificacaoLoja, 'origem')
      const valores = Object.fromEntries(CAMPOS.map(c => [c, daOrigem[c]])) as { [C in Campo]: (typeof daOrigem)[C] }
      const pares = sql`select p.destino, p.origem from unnest(${sql.param(trocar.map(t => t.destinoId))}::uuid[], ${sql.param(trocar.map(t => t.origemId))}::uuid[]) as p(destino, origem)`
      await tx.update(precificacaoLoja).set(valores).from(daOrigem).where(and(
        inArray(precificacaoLoja.lojaId, destinos.map(d => d.id)),
        eq(daOrigem.lojaId, origem.id),
        sql`(${precificacaoLoja.id}, ${daOrigem.id}) in (${pares})`,
      ))
    }

    // Só nomes de loja e contagens: o log não guarda preço.
    await registrarAcaoSensivel({
      tipo: 'opcao_grupo_alterada', usuarioId: dados.usuarioId, grupoId: dados.grupo.id,
      detalhe: {
        opcao: 'precos_copiados', origemId: origem.id, origem: origem.nome,
        lojas: previa.lojas.map(l => ({ lojaId: l.lojaId, nome: l.nome, mudam: l.mudam, iguais: l.iguais, fora: l.fora.length })),
      },
    }, tx)
    return previa
  })
}
