import forge from 'node-forge'
import { db } from '@/lib/db'
import { certificadosDigitais } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { cifrar, decifrar } from '@/lib/cripto'
import type { SiglaUf } from './uf'

export type DadosCertificado = { cnpj: string; titular: string; validoAte: Date }

export const FRASE_A1_ESCOLHER_CNPJ = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ do certificado A1.'
const FRASE_A1_JA_TEM_OUTRO_CNPJ = 'Este grupo já tem o certificado A1 de outro CNPJ. Por enquanto, cada grupo guarda só um.'

/**
 * Abre o PKCS#12 e lê o que interessa do certificado do titular.
 *
 * O CNPJ vem do CN do subject, no formato "RAZAO SOCIAL:CNPJ" que a ICP-Brasil
 * usa. Ler isso na hora do upload é o que permite recusar na tela o certificado
 * do grupo errado, em vez de descobrir na primeira consulta à SEFAZ — quando o
 * erro chega como rejeição genérica.
 */
export function lerDadosDoPfx(pfx: Buffer, senha: string): DadosCertificado {
  let p12: forge.pkcs12.Pkcs12Pfx
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString('binary')))
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, senha)
  } catch {
    // node-forge dá o mesmo erro para senha errada e para arquivo corrompido.
    // Senha errada é o caso de longe mais comum no upload, e é o que a pessoa
    // consegue corrigir sozinha.
    throw new Error('Não foi possível abrir o certificado — senha incorreta ou arquivo inválido')
  }

  const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []
  const cert = bags.map(b => b.cert).find((c): c is forge.pki.Certificate => !!c)
  if (!cert) throw new Error('Certificado não encontrado dentro do arquivo')

  const cn = cert.subject.getField('CN')?.value ?? ''
  const cnpj = (cn.split(':')[1] ?? '').replace(/\D/g, '')
  if (cnpj.length !== 14) throw new Error(`Não achei o CNPJ no certificado (CN: "${cn}")`)

  return { cnpj, titular: cn.split(':')[0].trim(), validoAte: cert.validity.notAfter }
}

/**
 * `uf` é a sigla da UF do autor da consulta (cUFAutor), escolhida na tela — o
 * certificado não a traz de forma confiável: o A1 emitido pela RFB tem ST/L no
 * subject, mas o de AC privada (o do Vale, por exemplo) não tem nenhum dos
 * dois. Por isso é parâmetro obrigatório, e não algo lido do .pfx.
 *
 * `cnpjGrupoId` é o CNPJ para o qual o A1 serve. A linha do grupo guarda um CNPJ só:
 * se ela já é de outro CNPJ, não troca, e o retorno é a recusa.
 */
export async function salvarCertificado(
  grupoId: string, cnpjGrupoId: string, pfx: Buffer, senha: string, uf: SiglaUf,
  exec: Pick<typeof db, 'insert' | 'update'> = db,
): Promise<{ ok: true; dados: DadosCertificado } | { ok: false; erro: string }> {
  const dados = lerDadosDoPfx(pfx, senha)
  // Cifra uma vez só: o mesmo pacote serve ao update e ao insert.
  const valores = { arquivo: cifrar(pfx), senha: cifrar(senha), cnpj: dados.cnpj, titular: dados.titular, uf, validoAte: dados.validoAte }
  // Sem alvo de ON CONFLICT: não depende de qual chave única a tabela tem (por grupo até a etapa B do #628, por CNPJ
  // depois). Só toca a linha deste CNPJ, nunca a de outro. Atualiza; sem linha, insere; se o insert não pôs nada, ou um
  // pedido do mesmo CNPJ gravou agora (o 2º update pega) ou o grupo já tem o A1 de outro CNPJ (segue vazio: recusa).
  const atualizar = () => exec.update(certificadosDigitais)
    .set({ ...valores, criadoEm: new Date() })
    .where(and(eq(certificadosDigitais.grupoId, grupoId), eq(certificadosDigitais.cnpjGrupoId, cnpjGrupoId)))
    .returning({ grupoId: certificadosDigitais.grupoId })
  let gravada = await atualizar()
  if (!gravada.length) {
    gravada = await exec.insert(certificadosDigitais)
      .values({ grupoId, cnpjGrupoId, ...valores })
      .onConflictDoNothing()
      .returning({ grupoId: certificadosDigitais.grupoId })
  }
  if (!gravada.length) gravada = await atualizar()
  return gravada.length ? { ok: true, dados } : { ok: false, erro: FRASE_A1_JA_TEM_OUTRO_CNPJ }
}

/**
 * null = o CNPJ do grupo não tem certificado cadastrado. Quem chama decide o que fazer.
 * Carrega só o A1 do CNPJ pedido: o par (grupo, CNPJ) tem no máximo uma linha, tanto com o unique por
 * grupo quanto com o unique por CNPJ, então não há escolha a fazer entre dois.
 *
 * `cnpj` vai junto no retorno (além de dentro do banco cifrado como parte dos
 * metadados em claro) porque as tasks seguintes que falam com a SEFAZ e casam
 * NF-e com o grupo certo precisam dele sem decifrar mais nada.
 */
export async function carregarCertificado(grupoId: string, cnpjGrupoId: string) {
  const [linha] = await db.select().from(certificadosDigitais)
    .where(and(eq(certificadosDigitais.grupoId, grupoId), eq(certificadosDigitais.cnpjGrupoId, cnpjGrupoId)))
  if (!linha) return null
  return {
    pfx: decifrar(linha.arquivo),
    senha: decifrar(linha.senha).toString('utf8'),
    validoAte: linha.validoAte,
    cnpj: linha.cnpj,
    uf: linha.uf,
  }
}
