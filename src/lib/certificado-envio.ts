import { validarArquivoCert } from '@/lib/adesao'
import { certificateIsAllowedForCnpj } from '@/lib/certificado-conta'
import { FRASE_A1_NAO_GUARDADO } from '@/lib/certificado-frases'
import { diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { cnpjDoGrupoEscolhido } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { podeGravarCredencialNg } from '@/lib/notagateway/credencial'
import { grupoQueOUsuarioVe } from '@/lib/notagateway/grupo-visivel'
import { FRASE_A1_ESCOLHER_CNPJ, lerDadosDoPfx, salvarCertificado, type DadosCertificado } from '@/lib/sefaz/certificado'
import { ufValida } from '@/lib/sefaz/uf'

/**
 * Envio do certificado A1 do CNPJ aberto no painel de Notas fiscais (#628). O grupo e o CNPJ vêm do pedido, nunca do cookie
 * do grupo ativo; a Conta vem do grupo. Só o admin_geral envia, a mesma regra da credencial (a tela usa `podeEditarCredencial`).
 * Recusa não grava nada e deixa o A1 que o CNPJ já tinha como estava. O envio só guarda no MOVA: a Nota Gateway não recebe o certificado.
 */

export type PedidoA1 = {
  grupoId: string
  /** Sem ele, o grupo tem de ter um CNPJ só. */
  cnpjGrupoId?: string
  nomeDoArquivo: string
  pfx: Buffer
  senha: string
  uf: string
}

export type ResultadoA1 = { ok: true; titular: string } | { ok: false; erro: string }

const recusa = (erro: string): ResultadoA1 => ({ ok: false, erro })

export async function enviarA1(usuario: Parameters<typeof grupoQueOUsuarioVe>[0], pedido: PedidoA1): Promise<ResultadoA1> {
  if (!podeGravarCredencialNg(usuario.papel)) return recusa('Sem permissão')

  const { pfx, senha, uf } = pedido
  if (pfx.length === 0) return recusa('Escolha o arquivo .pfx ou .p12')
  if (!senha) return recusa('Informe a senha do certificado')
  // Validada aqui, e não só no <select>: é o que a SEFAZ recebe como cUFAutor, e UF errada volta como rejeição genérica.
  if (!ufValida(uf)) return recusa('Escolha a UF da empresa')
  const arquivo = validarArquivoCert(pedido.nomeDoArquivo, pfx)
  if (!arquivo.ok) return recusa(arquivo.erro)

  const grupo = await grupoQueOUsuarioVe(usuario, pedido.grupoId)
  if (!grupo) return recusa('Grupo não encontrado')

  // Lê ANTES de gravar: o certificado errado é recusado sem encostar no banco, em vez de aparecer só como rejeição genérica da SEFAZ.
  let dados: DadosCertificado
  try {
    dados = lerDadosDoPfx(pfx, senha)
  } catch (e) {
    // A mensagem do erro já vem sem a senha e sem o conteúdo do arquivo (ver `lerDadosDoPfx`).
    return recusa(e instanceof Error ? e.message : 'Falha ao ler o certificado')
  }
  if (dados.validoAte.getTime() <= Date.now()) return recusa(`Este certificado venceu em ${diaBrt(dados.validoAte)}. Envie o atual.`)

  // O id do pedido só escolhe entre os CNPJs do grupo; o de outro grupo, o de outra Conta e o inexistente levam a mesma frase.
  const escolhido = await cnpjDoGrupoEscolhido(grupo.contaId, grupo.id, pedido.cnpjGrupoId)
  if (!escolhido.ok) return recusa(escolhido.motivo === 'varios' ? FRASE_A1_ESCOLHER_CNPJ : FRASE_CNPJ_NAO_ENCONTRADO)
  const alvo = escolhido.cnpj
  if (!(await certificateIsAllowedForCnpj(dados.cnpj, alvo.cnpj, grupo.contaId))) {
    return recusa(`Este certificado é de ${dados.titular} (CNPJ ${formatarCpfCnpj(dados.cnpj)}) e não serve para o CNPJ ${formatarCpfCnpj(alvo.cnpj)}. Envie o certificado deste CNPJ ou o de outro CNPJ da mesma empresa.`)
  }

  try {
    const gravado = await salvarCertificado(grupo.id, alvo.id, pfx, senha, uf)
    return gravado.ok ? { ok: true, titular: dados.titular } : recusa(gravado.erro)
  } catch (e) {
    // Só o nome do erro: a mensagem do Drizzle traz a consulta com os parâmetros, e eles são o pacote cifrado do A1 e da senha.
    console.error('[certificado-envio] gravação falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return recusa(FRASE_A1_NAO_GUARDADO)
  }
}
