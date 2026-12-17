import forge from 'node-forge'
import { db } from '@/lib/db'
import { certificadosDigitais } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { cifrar, decifrar } from '@/lib/cripto'
import type { SiglaUf } from './uf'

export type DadosCertificado = { cnpj: string; titular: string; validoAte: Date }

export const FRASE_A1_ESCOLHER_CNPJ = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ do certificado A1.'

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
 * `cnpjGrupoId` é o CNPJ para o qual o A1 serve: o grupo guarda um A1 por CNPJ, e gravar o de um não toca o do outro.
 */
export async function salvarCertificado(
  grupoId: string, cnpjGrupoId: string, pfx: Buffer, senha: string, uf: SiglaUf,
  exec: Pick<typeof db, 'insert' | 'update'> = db,
): Promise<DadosCertificado> {
  const dados = lerDadosDoPfx(pfx, senha)
  // Cifra uma vez só: o mesmo pacote serve ao update e ao insert.
  const valores = { arquivo: cifrar(pfx), senha: cifrar(senha), cnpj: dados.cnpj, titular: dados.titular, uf, validoAte: dados.validoAte }
  // Sem alvo de ON CONFLICT: não depende de a 0239 já estar no banco (o preview usa o staging, que só a recebe no push na
  // `dev`). Atualiza a linha deste CNPJ; sem linha, insere; se o insert não pôs nada, um pedido do mesmo CNPJ gravou agora
  // e o 2º update a pega. Só toca a linha deste CNPJ, nunca a de outro.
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
  // Sem recusa a mostrar: só chega aqui se a linha do CNPJ sumir no meio da gravação, ou no 2º CNPJ do grupo em banco ainda sem
  // a 0239 (a chave antiga, por grupo, barra o insert). Erro do servidor, sem texto de tela.
  if (!gravada.length) throw new Error('Certificado não gravado: a linha do CNPJ sumiu durante a gravação ou falta a migração 0239')
  return dados
}

/**
 * null = o CNPJ do grupo não tem certificado cadastrado. Quem chama decide o que fazer.
 * Carrega só o A1 do CNPJ pedido: o CNPJ tem no máximo uma linha (unique por CNPJ), então não há escolha a fazer entre dois.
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
