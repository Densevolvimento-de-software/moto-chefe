/**
 * Põe em dia as credenciais de integração guardadas no banco (#1041; generaliza o antigo cifrar-senhas-fabrica, #292). Não é
 * migração SQL porque a chave (CERT_MASTER_KEY) só existe no ambiente do app. A lista de colunas está em
 * scripts/lib/cifrar-credenciais.ts: umas são cifradas (o texto puro vira pacote de cripto.ts), as da integração que saiu de uso
 * são apagadas (viram null).
 *
 *   --status     só conta, por tabela.coluna: total, texto puro, cifrado que abre, cifrado que não abre (nas apagadas, com valor).
 *                Nada de valor, nem de nome de grupo ou loja. Não grava.
 *   --aplicar    cifra só o texto puro e apaga as colunas de apagar. Rodar de novo não faz nada. Se algum pacote existente não
 *                abre com a chave atual (chave errada ou ambiente trocado), recusa e não grava nada.
 *   --reverter   devolve o texto puro nas 3 colunas do Bling, só para o rollback do deploy que lê o valor cifrado: rode DEPOIS de
 *                subir o código antigo. Não toca a senha da fábrica (o código antigo já a lê cifrada) nem o Kommo: o que o
 *                --aplicar apagou NÃO volta (cada valor foi descartado).
 *
 * Roteiro (comece sempre por --status e leia o banco que o script imprime):
 *   1. Staging (réplica anonimizada, sem segredo; conta 0 com valor):
 *        npx dotenv-cli -e .env.local -- node --import tsx scripts/cifrar-credenciais.ts --status
 *   2. Cópia local da produção (.env.localprod): o loopback conta como produção para a trava, então leva --prod. A cópia usa a
 *      chave do staging: valor que a produção já cifrou aparece como "não abre" e o --aplicar recusa; serve para o --status.
 *        npx dotenv-cli -e .env.localprod -- node --import tsx scripts/cifrar-credenciais.ts --status --prod
 *   3. Produção, só com o OK do Luis na hora e depois do deploy que lê o valor cifrado (senão o app leria o pacote como segredo):
 *        npx dotenv-cli -e .env.prod.local -- node --import tsx scripts/cifrar-credenciais.ts --status --prod
 *        npx dotenv-cli -e .env.prod.local -- node --import tsx scripts/cifrar-credenciais.ts --aplicar --prod
 *        npx dotenv-cli -e .env.prod.local -- node --import tsx scripts/cifrar-credenciais.ts --status --prod   # 0 em texto puro
 *
 * Imprime o banco antes de tudo e recusa a produção sem --prod. Sem CERT_MASTER_KEY, ou com tamanho errado, sai com 1 sem ler.
 */
import postgres from 'postgres'
import { exigirAlvoPermitido } from './lib/alvo-banco'
import { linhasDoStatus, nomeDaColuna } from './lib/cifrar-credenciais'
import { converter, statusDoBanco, type Modo, type ResultadoDaColuna } from './lib/cifrar-credenciais-banco'

const args = process.argv.slice(2)
const temProd = args.includes('--prod')
const pedidos = (['--status', '--aplicar', '--reverter'] as const).filter(m => args.includes(m))
if (pedidos.length !== 1) {
  console.error('Uso: scripts/cifrar-credenciais.ts --status | --aplicar | --reverter  [--prod]')
  process.exit(1)
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL não definida — rode via `npx dotenv-cli -e <arquivo .env> -- ...`')
  process.exit(1)
}

exigirAlvoPermitido(process.env.DATABASE_URL, temProd)
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false, connect_timeout: 15 })

function linhaDoResultado(modo: Modo, r: ResultadoDaColuna): string {
  const nome = `  ${nomeDaColuna(r.coluna)}:`
  if (modo === 'reverter' && r.coluna.acao === 'apagar') return `${nome} apagado não volta`
  const feito = r.coluna.acao === 'apagar' ? 'apagado(s)' : modo === 'aplicar' ? 'cifrado(s)' : 'em texto puro de novo'
  const mudou = r.mudaram ? `; ${r.mudaram} mudou(aram) durante o script e ficou(aram) como está` : ''
  return `${nome} ${r.gravados} ${feito}${mudou}`
}

async function main() {
  if (pedidos[0] === '--status') {
    for (const l of linhasDoStatus(await statusDoBanco(sql))) console.log(l)
    return
  }
  const modo: Modo = pedidos[0] === '--aplicar' ? 'aplicar' : 'reverter'
  for (const r of await converter(sql, modo)) console.log(linhaDoResultado(modo, r))
}

main()
  .then(() => sql.end())
  .catch(async (e: unknown) => {
    console.error('FALHOU:', e instanceof Error ? e.message : String(e))
    await sql.end()
    process.exit(1)
  })
