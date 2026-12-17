/**
 * Cadastro de maquininhas do grupo (#471). O grupo vem sempre do servidor (grupo ativo do
 * sócio); toda leitura e gravação leva o grupo no where, então a de outra Conta e a inexistente
 * recebem a mesma frase. O CNPJ de uma maquininha nova (#633) sai de escolherCnpjDoGrupo, sobre os CNPJs
 * lidos com a Conta no where: o pedido só escolhe entre os CNPJs do grupo da sessão. A operadora é única
 * por CNPJ, não por grupo (0247).
 */
import { and, asc, eq, ne } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { maquininhas } from '@/lib/db/schema'
import { RecusaUsuario } from '@/lib/resultado-action'
import { codigoOperadora } from '@/lib/operadoras'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO, grupoTemVariosCnpjs } from '@/lib/grupo-cnpj'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

const FRASE_VARIOS_CNPJS = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da maquininha.'
const FRASE_OPERADORA_NO_GRUPO = 'Essa operadora já está cadastrada no grupo'
const FRASE_OPERADORA_NO_CNPJ = 'Essa operadora já está cadastrada neste CNPJ.'

export type MaquininhaDoCadastro = { id: string; nome: string; operadora: string; ativo: boolean; cnpjGrupoId: string | null }
export type DadosMaquininha = { escolha: string; nome: string; cnpjGrupoId?: string }
export type GrupoDoCadastro = { id: string; contaId: string }

export async function listarMaquininhasDoCadastro(exec: Executor, grupoId: string): Promise<MaquininhaDoCadastro[]> {
  return exec.select({ id: maquininhas.id, nome: maquininhas.nome, operadora: maquininhas.operadora, ativo: maquininhas.ativo, cnpjGrupoId: maquininhas.cnpjGrupoId })
    .from(maquininhas).where(eq(maquininhas.grupoId, grupoId)).orderBy(asc(maquininhas.nome))
}

// A operadora é única no CNPJ. Com 1 CNPJ no grupo a frase segue a de sempre ("no grupo"); só com 2 ou mais ela fala do CNPJ.
type EscopoDaOperadora = { grupoId: string; cnpjGrupoId: string; variosCnpjs: boolean }

async function validar(exec: Executor, escopo: EscopoDaOperadora, dados: DadosMaquininha, idAtual?: string) {
  const nome = dados.nome.trim()
  if (!nome) throw new RecusaUsuario('Informe o nome da maquininha')
  const operadora = codigoOperadora(dados.escolha, nome)
  if (!operadora) throw new RecusaUsuario('Escolha a operadora')
  const repetida = await exec.select({ id: maquininhas.id }).from(maquininhas).where(and(
    eq(maquininhas.grupoId, escopo.grupoId), eq(maquininhas.cnpjGrupoId, escopo.cnpjGrupoId), eq(maquininhas.operadora, operadora),
    ...(idAtual ? [ne(maquininhas.id, idAtual)] : []),
  )).limit(1)
  if (repetida.length > 0) throw new RecusaUsuario(escopo.variosCnpjs ? FRASE_OPERADORA_NO_CNPJ : FRASE_OPERADORA_NO_GRUPO)
  return { nome, operadora }
}

async function exigirDoGrupo(exec: Executor, grupoId: string, id: string) {
  const [m] = await exec.select({ cnpjGrupoId: maquininhas.cnpjGrupoId }).from(maquininhas)
    .where(and(eq(maquininhas.id, id), eq(maquininhas.grupoId, grupoId))).limit(1)
  if (!m) throw new RecusaUsuario('Maquininha não encontrada')
  return m
}

export async function criarMaquininha(exec: Executor, grupo: GrupoDoCadastro, dados: DadosMaquininha): Promise<void> {
  const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id, exec)
  const escolhido = escolherCnpjDoGrupo(cnpjs, dados.cnpjGrupoId)
  if (!escolhido.ok) throw new RecusaUsuario(escolhido.motivo === 'varios' ? FRASE_VARIOS_CNPJS : FRASE_CNPJ_NAO_ENCONTRADO)
  const valores = await validar(exec, { grupoId: grupo.id, cnpjGrupoId: escolhido.cnpj.id, variosCnpjs: grupoTemVariosCnpjs(cnpjs) }, dados)
  await exec.insert(maquininhas).values({
    grupoId: grupo.id, cnpjGrupoId: escolhido.cnpj.id, nome: valores.nome, operadora: valores.operadora,
  })
}

// O CNPJ da maquininha não muda na edição: a operadora nova é conferida no CNPJ que ela já tem.
export async function editarMaquininha(exec: Executor, grupo: GrupoDoCadastro, id: string, dados: DadosMaquininha): Promise<void> {
  const atual = await exigirDoGrupo(exec, grupo.id, id)
  const variosCnpjs = grupoTemVariosCnpjs(await cnpjsDoGrupo(grupo.contaId, grupo.id, exec))
  const valores = await validar(exec, { grupoId: grupo.id, cnpjGrupoId: atual.cnpjGrupoId, variosCnpjs }, dados, id)
  await exec.update(maquininhas).set(valores).where(and(eq(maquininhas.id, id), eq(maquininhas.grupoId, grupo.id)))
}

export async function definirMaquininhaAtiva(exec: Executor, grupoId: string, id: string, ativo: boolean): Promise<void> {
  await exigirDoGrupo(exec, grupoId, id)
  await exec.update(maquininhas).set({ ativo }).where(and(eq(maquininhas.id, id), eq(maquininhas.grupoId, grupoId)))
}
