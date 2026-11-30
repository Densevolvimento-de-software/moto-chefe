import { and, eq, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { avaliacoesAtendimento, lojas, usuarios, vendas } from '@/lib/db/schema'
import { codigoAvaliacaoValido } from '@/lib/token-publico'
import { primeiroNome, validarResposta } from './regras'

// Lado do cliente: quem abre o link não tem login, a credencial é o código. Não olha se o grupo
// está ligado: o link já foi enviado e continua valendo (spec, "Quem tem a funcionalidade").

type Exec = Pick<typeof db, 'select' | 'update'>

export type AvaliacaoPublica =
  | { estado: 'invalido' }
  | { estado: 'respondida' }
  | { estado: 'aberta'; loja: string; vendedor: string }

export async function avaliacaoPublica(codigo: string, exec: Exec = db): Promise<AvaliacaoPublica> {
  if (!codigoAvaliacaoValido(codigo)) return { estado: 'invalido' }
  // Só loja e primeiro nome do vendedor atual da venda: nada de cliente, valor ou modelo.
  const [a] = await exec.select({ respondidaEm: avaliacoesAtendimento.respondidaEm, loja: lojas.nome, vendedor: usuarios.nome })
    .from(avaliacoesAtendimento)
    .innerJoin(vendas, eq(vendas.id, avaliacoesAtendimento.vendaId))
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .innerJoin(usuarios, eq(usuarios.id, vendas.vendedorId))
    .where(eq(avaliacoesAtendimento.codigo, codigo))
    .limit(1)
  if (!a) return { estado: 'invalido' }
  if (a.respondidaEm) return { estado: 'respondida' }
  return { estado: 'aberta', loja: a.loja, vendedor: primeiroNome(a.vendedor) }
}

export type ResultadoResposta = 'gravada' | 'ja_respondida' | 'invalido' | { erro: string }

export async function responderAvaliacao(codigo: string, entrada: unknown, exec: Exec = db): Promise<ResultadoResposta> {
  if (!codigoAvaliacaoValido(codigo)) return 'invalido'
  const r = validarResposta(entrada)
  if (!r.ok) return { erro: r.erro }
  const [n1, n2, n3, n4, n5, n6, n7, n8, n9, n10] = r.notas
  // Uma resposta por link: o "respondida_em is null" no where é a trava, inclusive contra dois envios juntos.
  const gravadas = await exec.update(avaliacoesAtendimento)
    .set({
      nota1: n1, nota2: n2, nota3: n3, nota4: n4, nota5: n5,
      nota6: n6, nota7: n7, nota8: n8, nota9: n9, nota10: n10,
      comentario: r.comentario,
      respondidaEm: sql`now()`,
    })
    .where(and(eq(avaliacoesAtendimento.codigo, codigo), isNull(avaliacoesAtendimento.respondidaEm)))
    .returning({ id: avaliacoesAtendimento.id })
  if (gravadas.length) return 'gravada'
  const [existe] = await exec.select({ id: avaliacoesAtendimento.id }).from(avaliacoesAtendimento)
    .where(eq(avaliacoesAtendimento.codigo, codigo)).limit(1)
  return existe ? 'ja_respondida' : 'invalido'
}
