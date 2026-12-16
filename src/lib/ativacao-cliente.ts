import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { adesoesMova, grupos, lojas, motos } from '@/lib/db/schema'
import { decifrar } from '@/lib/cripto'
import { cifrarSenhaFabrica } from '@/lib/fabrica-senha'
import { loginFabrica } from '@/lib/fabrica-scraper'
import { lerDadosDoPfx, salvarCertificado } from '@/lib/sefaz/certificado'
import { ufDoEndereco, ufValida } from '@/lib/sefaz/uf'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { geoDaLoja } from '@/lib/frete'
import { lojaSugerida } from '@/lib/adesao-endereco'
import { colunasSede } from '@/lib/sede-colunas'
import { acharCnpjNaLista, FRASE_LOJA_INCOMPLETA, somenteDigitos } from '@/lib/grupo-cnpj'
import { emailsComAcesso } from '@/lib/ativacao-usuarios'
import { certificateIsAllowedForCnpj } from '@/lib/certificado-conta'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { estadoDoCnpjParaEmitir, type EstadoDoCnpjParaEmitir } from '@/lib/notagateway/grupo-emissor'

// "Ativar cliente" a partir da adesão (#292): leva o certificado A1 para a linha do CNPJ do contrato
// e o login do portal da fábrica para a loja, sem passar pelo navegador.
// O segredo sai da adesão assim que é aplicado (decisão do Luis, 21/10).
// Sem next/headers direto, para ser testado contra o banco.

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'transaction' | 'execute'>
type Resultado<T = object> = ({ ok: true } & T) | { ok: false; erro: string }

// Frases da recusa: o contrato não tem CNPJ, ou tem um que não está nos CNPJs do grupo (de outro grupo ou de outra Conta).
// A mesma frase para os dois casos de fora: não diz onde o CNPJ está.
const FRASE_DO_CONTRATO = {
  sem_cnpj: 'A adesão está sem o CNPJ do contrato. Preencha o CNPJ nos dados do contrato antes de ativar.',
  fora_do_grupo: 'O CNPJ do contrato desta adesão não é um dos CNPJs do grupo. Vincule a adesão ao grupo certo ou corrija o CNPJ do grupo.',
} as const

async function adesaoComGrupo(adesaoId: string, exec: Executor) {
  const [a] = await exec.select({
    grupoId: adesoesMova.grupoId, cnpj: adesoesMova.cnpj, certArquivo: adesoesMova.certArquivo, certSenha: adesoesMova.certSenha,
    storeLogin: adesoesMova.storeLogin, storeSenha: adesoesMova.storeSenha,
  }).from(adesoesMova).where(eq(adesoesMova.id, adesaoId)).limit(1)
  if (!a) return null
  if (!a.grupoId) return { ...a, grupoId: null }
  const [g] = await exec.select({ id: grupos.id, nome: grupos.nome, contaId: grupos.contaId })
    .from(grupos).where(eq(grupos.id, a.grupoId)).limit(1)
  return { ...a, grupo: g }
}

// A linha de `cnpjs_grupo` que é o CNPJ do contrato. A lista sai da Conta do grupo da adesão, nunca da sessão.
async function cnpjDoContratoNoGrupo(cnpj: string | null, grupo: { id: string; contaId: string }, exec: Executor) {
  if (!cnpj) return { ok: false as const, motivo: 'sem_cnpj' as const }
  const achado = acharCnpjNaLista(await cnpjsDoGrupo(grupo.contaId, grupo.id, exec), cnpj)
  return achado ? { ok: true as const, cnpj: achado } : { ok: false as const, motivo: 'fora_do_grupo' as const }
}

export async function aplicarCertificadoDaAdesao(
  p: { adesaoId: string; uf: string; usuarioId: string },
  exec: Executor = db,
): Promise<Resultado<{ titular: string }>> {
  if (!ufValida(p.uf)) return { ok: false, erro: 'Escolha a UF da empresa' }
  const a = await adesaoComGrupo(p.adesaoId, exec)
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }
  if (!('grupo' in a) || !a.grupo) return { ok: false, erro: 'Vincule a adesão a um grupo antes' }
  if (!a.certArquivo || !a.certSenha) return { ok: false, erro: 'O certificado desta adesão já foi aplicado' }

  let pfx: Buffer, senha: string, dados
  try {
    pfx = decifrar(a.certArquivo)
    senha = decifrar(a.certSenha).toString('utf8')
    dados = lerDadosDoPfx(pfx, senha)
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : 'Falha ao ler o certificado' }
  }
  const contrato = await cnpjDoContratoNoGrupo(a.cnpj, a.grupo, exec)
  if (!contrato.ok) return { ok: false, erro: FRASE_DO_CONTRATO[contrato.motivo] }
  const alvo = contrato.cnpj
  if (!(await certificateIsAllowedForCnpj(dados.cnpj, alvo.cnpj, a.grupo.contaId, exec))) {
    return { ok: false, erro: `O certificado da adesão é de ${dados.titular} (CNPJ ${dados.cnpj}), e o contrato é do CNPJ ${somenteDigitos(alvo.cnpj)}.` }
  }

  const grupoId = a.grupo.id, uf = p.uf
  // Tudo ou nada: certificado no grupo, segredo fora da adesão e linha no log. Recusa do certificado sai antes desses passos.
  const gravado = await exec.transaction(async tx => {
    const r = await salvarCertificado(grupoId, alvo.id, pfx, senha, uf, tx)
    if (!r.ok) return r
    await tx.update(adesoesMova)
      .set({ certArquivo: null, certSenha: null, certificadoAplicadoEm: new Date() })
      .where(eq(adesoesMova.id, p.adesaoId))
    await registrarAcaoSensivel({
      tipo: 'certificado_aplicado', usuarioId: p.usuarioId, grupoId,
      detalhe: { adesaoId: p.adesaoId, titular: dados.titular, validoAte: dados.validoAte.toISOString().slice(0, 10), uf },
    }, tx)
    return r
  })
  if (!gravado.ok) return { ok: false, erro: gravado.erro }
  return { ok: true, titular: dados.titular }
}

/**
 * Testa o login no portal antes de gravar: credencial que a fábrica recusa não
 * vai para a loja. Senha em branco usa a que veio na adesão.
 */
export async function aplicarPortalDaAdesao(
  p: { adesaoId: string; lojaId: string; email: string; senha?: string; usuarioId: string },
  exec: Executor = db,
  login: (c: { email: string; senha: string }) => Promise<unknown> = loginFabrica,
): Promise<Resultado> {
  const a = await adesaoComGrupo(p.adesaoId, exec)
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }
  if (!('grupo' in a) || !a.grupo) return { ok: false, erro: 'Vincule a adesão a um grupo antes' }
  const [loja] = await exec.select({ id: lojas.id, nome: lojas.nome }).from(lojas)
    .where(and(eq(lojas.id, p.lojaId), eq(lojas.grupoId, a.grupo.id))).limit(1)
  if (!loja) return { ok: false, erro: 'Escolha uma loja do grupo desta adesão' }

  const email = p.email.trim()
  const senha = p.senha?.trim() || (a.storeSenha ? decifrar(a.storeSenha).toString('utf8') : '')
  if (!email || !senha) return { ok: false, erro: 'Informe o e-mail e a senha do portal' }

  try {
    await login({ email, senha })
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : 'A fábrica recusou o login' }
  }

  const grupoId = a.grupo.id
  // O login na fábrica fica fora: é rede, e a transação só segura as gravações.
  await exec.transaction(async tx => {
    await tx.update(lojas).set({ fabricaEmail: email, fabricaSenha: cifrarSenhaFabrica(senha) }).where(eq(lojas.id, loja.id))
    await tx.update(adesoesMova)
      .set({ storeLogin: email, storeSenha: null, portalAplicadoEm: new Date() })
      .where(eq(adesoesMova.id, p.adesaoId))
    await registrarAcaoSensivel({
      tipo: 'portal_aplicado', usuarioId: p.usuarioId, grupoId,
      detalhe: { adesaoId: p.adesaoId, loja: loja.nome, email },
    }, tx)
  })
  return { ok: true }
}

/** Cria a loja do grupo da adesão, no CNPJ do contrato; CEP informado é geocodificado para o frete, como em /admin/lojas. */
export async function criarLojaDaAdesao(
  p: { adesaoId: string; nome: string; cidade: string; endereco: string; cep: string },
  exec: Executor = db,
  geocodificar: typeof geoDaLoja = geoDaLoja,
): Promise<Resultado<{ lojaId: string; geocodificado: boolean }>> {
  const nome = p.nome.trim(), cidade = p.cidade.trim(), endereco = p.endereco.trim(), cep = p.cep.trim()
  if (!nome || !cidade || !endereco) return { ok: false, erro: FRASE_LOJA_INCOMPLETA }
  const a = await adesaoComGrupo(p.adesaoId, exec)
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }
  if (!('grupo' in a) || !a.grupo) return { ok: false, erro: 'Vincule a adesão a um grupo antes' }
  const contrato = await cnpjDoContratoNoGrupo(a.cnpj, a.grupo, exec)
  if (!contrato.ok) return { ok: false, erro: FRASE_DO_CONTRATO[contrato.motivo] }
  // O passo cria "a" loja do grupo: segunda loja (outra aba, reenvio) é em /admin/lojas.
  const [existente] = await exec.select({ nome: lojas.nome }).from(lojas).where(eq(lojas.grupoId, a.grupo.id)).limit(1)
  if (existente) return { ok: false, erro: `O grupo já tem a loja ${existente.nome}. Outras lojas: /admin/lojas.` }

  const geo = await geocodificar(cep)
  // A ficha passa a cobrar a loja (#704), na mesma transação: sem a ligação a loja não paga. É a 1ª loja do grupo, então não há
  // data de ligação e a cobrança conta do 1º acesso.
  const loja = await exec.transaction(async tx => {
    const [nova] = await tx.insert(lojas).values({ nome, cidade, endereco, grupoId: a.grupo.id, cnpjGrupoId: contrato.cnpj.id, ...geo }).returning({ id: lojas.id })
    await tx.update(adesoesMova).set({ lojaId: nova.id }).where(eq(adesoesMova.id, p.adesaoId))
    return nova
  })
  // Sem coordenadas (sem CEP ou não localizado) o frete não calcula: a tela avisa.
  return { ok: true, lojaId: loja.id, geocodificado: geo.latitude !== null }
}

/**
 * O que a tela "Ativar cliente" precisa, sem segredo nenhum: vai para o navegador.
 * O resumo diz o que ainda falta para o cliente operar, lido no CNPJ do contrato (lojas, portal e motos seguem por grupo).
 */
export async function dadosDaAtivacao(adesaoId: string, exec: Executor = db) {
  const [a] = await exec.select({
    grupoId: adesoesMova.grupoId, cnpj: adesoesMova.cnpj, contaId: grupos.contaId,
    enderecoSede: adesoesMova.enderecoSede, storeLogin: adesoesMova.storeLogin,
    nomeLoja: adesoesMova.loja, listaUsuarios: adesoesMova.usuarios,
    sede: colunasSede,
    temCertificado: sql<boolean>`${adesoesMova.certArquivo} is not null`,
    temSenhaPortal: sql<boolean>`${adesoesMova.storeSenha} is not null`,
    certificadoAplicadoEm: adesoesMova.certificadoAplicadoEm, portalAplicadoEm: adesoesMova.portalAplicadoEm,
  }).from(adesoesMova).leftJoin(grupos, eq(grupos.id, adesoesMova.grupoId)).where(eq(adesoesMova.id, adesaoId)).limit(1)
  if (!a?.grupoId || !a.contaId) return null
  const grupoId = a.grupoId

  // Sem CNPJ do contrato, ou com um que não é do grupo, o checklist mostra tudo em falta e não consulta o A1, a NG e a regra.
  const contrato = await cnpjDoContratoNoGrupo(a.cnpj, { id: grupoId, contaId: a.contaId }, exec)
  const estado: EstadoDoCnpjParaEmitir = contrato.ok
    ? await estadoDoCnpjParaEmitir(grupoId, contrato.cnpj.id, exec)
    : { a1: null, empresa: false, regra: false }

  const [lojasDoGrupo, [motosDoGrupo]] = await Promise.all([
    exec.select({ id: lojas.id, nome: lojas.nome, temPortal: sql<boolean>`${lojas.fabricaEmail} is not null and ${lojas.fabricaSenha} is not null` })
      .from(lojas).where(and(eq(lojas.grupoId, grupoId), eq(lojas.ativa, true))).orderBy(lojas.nome),
    exec.select({ n: sql<number>`count(*)::int` }).from(motos).innerJoin(lojas, eq(lojas.id, motos.lojaId)).where(eq(lojas.grupoId, grupoId)),
  ])

  const comAcesso = await emailsComAcesso(a.listaUsuarios.map(u => u.email), exec)

  return {
    usuarios: a.listaUsuarios.map(u => ({ nome: u.nome, email: u.email, papel: u.papel, temAcesso: comAcesso.has(u.email.trim().toLowerCase()) })),
    // Endereço em campos (#292) vale mais que a leitura do texto, que fica para adesões antigas.
    ufSugerida: (a.sede.uf && ufValida(a.sede.uf) ? a.sede.uf : null) ?? ufDoEndereco(a.enderecoSede),
    lojaSugerida: a.sede.cidade
      ? {
          nome: a.nomeLoja.trim(),
          cidade: a.sede.cidade,
          endereco: [a.sede.logradouro && `${a.sede.logradouro}${a.sede.numero ? `, ${a.sede.numero}` : ''}`, a.sede.complemento, a.sede.bairro].filter(Boolean).join(', '),
          cep: a.sede.cep ?? '',
        }
      : lojaSugerida(a.nomeLoja, a.enderecoSede),
    storeLogin: a.storeLogin,
    temCertificadoNaAdesao: a.temCertificado,
    temSenhaPortalNaAdesao: a.temSenhaPortal,
    certificadoAplicadoEm: a.certificadoAplicadoEm?.toISOString() ?? null,
    portalAplicadoEm: a.portalAplicadoEm?.toISOString() ?? null,
    lojas: lojasDoGrupo,
    resumo: {
      certificado: estado.a1,
      portal: lojasDoGrupo.some(l => l.temPortal),
      notaGateway: estado.empresa,
      regraFiscal: estado.regra,
      motos: motosDoGrupo?.n ?? 0,
      cnpjDoContrato: contrato.ok ? 'ok' as const : contrato.motivo,
    },
  }
}
export type DadosAtivacao = NonNullable<Awaited<ReturnType<typeof dadosDaAtivacao>>>
