'use server'

import { getUsuarioLogado } from '@/lib/auth'
import { cnpjDoGrupoEscolhido, getGrupoAtivo } from '@/lib/grupo'
import { salvarCertificado, lerDadosDoPfx, FRASE_A1_ESCOLHER_CNPJ } from '@/lib/sefaz/certificado'
import { ufValida } from '@/lib/sefaz/uf'
import { certificateIsAllowedForCnpj } from '@/lib/certificado-conta'
import { FRASE_CNPJ_NAO_ENCONTRADO, somenteDigitos } from '@/lib/grupo-cnpj'
import { revalidatePath } from 'next/cache'

export async function enviarCertificado(formData: FormData): Promise<{ ok: true; titular: string } | { ok: false; erro: string }> {
  const usuario = await getUsuarioLogado()
  if (usuario.papel !== 'admin_geral') return { ok: false, erro: 'Sem permissão' }

  const arquivo = formData.get('arquivo')
  const senha = String(formData.get('senha') ?? '')
  const uf = String(formData.get('uf') ?? '')
  const cnpjGrupoId = String(formData.get('cnpjGrupoId') ?? '').trim() || undefined
  if (!(arquivo instanceof File) || arquivo.size === 0) return { ok: false, erro: 'Escolha o arquivo .pfx ou .p12' }
  if (!senha) return { ok: false, erro: 'Informe a senha do certificado' }
  // Validado aqui, e não só no <select>: é o que a SEFAZ recebe como cUFAutor,
  // e UF errada volta como rejeição genérica, sem dizer que o problema é a UF.
  if (!ufValida(uf)) return { ok: false, erro: 'Escolha a UF da empresa' }

  const grupo = await getGrupoAtivo(usuario)
  const pfx = Buffer.from(await arquivo.arrayBuffer())

  try {
    // Lê ANTES de gravar. Certificado do grupo errado tem que ser recusado sem
    // encostar no banco — gravar e depois reclamar deixaria o CNPJ errado
    // guardado, e a falha só apareceria na SEFAZ, como rejeição genérica.
    const dados = lerDadosDoPfx(pfx, senha)
    // O id do pedido só escolhe entre os CNPJs do grupo; id de outro grupo, de outra Conta ou inexistente leva a frase de id inexistente.
    const escolhido = await cnpjDoGrupoEscolhido(grupo.contaId, grupo.id, cnpjGrupoId)
    if (!escolhido.ok) {
      return { ok: false, erro: escolhido.motivo === 'varios' ? FRASE_A1_ESCOLHER_CNPJ : FRASE_CNPJ_NAO_ENCONTRADO }
    }
    const alvo = escolhido.cnpj
    if (!(await certificateIsAllowedForCnpj(dados.cnpj, alvo.cnpj, grupo.contaId))) {
      return { ok: false, erro: `Este certificado é de ${dados.titular} (CNPJ ${dados.cnpj}), e o grupo ativo é ${grupo.nome} (CNPJ ${somenteDigitos(alvo.cnpj)}). Troque de grupo no topo da tela ou envie o certificado certo.` }
    }

    const gravado = await salvarCertificado(grupo.id, alvo.id, pfx, senha, uf)
    if (!gravado.ok) return { ok: false, erro: gravado.erro }
    revalidatePath('/admin/certificados')
    return { ok: true, titular: dados.titular }
  } catch (e) {
    // Nunca ecoar `senha` ou `pfx` aqui — só a mensagem do erro, que já vem sem
    // o conteúdo sensível (ver lerDadosDoPfx).
    return { ok: false, erro: e instanceof Error ? e.message : 'Falha ao ler o certificado' }
  }
}
