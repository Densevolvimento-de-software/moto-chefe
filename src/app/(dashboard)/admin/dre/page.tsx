import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { getGrupoAtivo, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { colunasDoMes, colunasEvolucao } from '@/lib/queries/dre'
import { DreTabela } from '@/components/dre/dre-tabela'
import { DreFiltros } from './components/dre-filtros'
import { ExportContabil } from './components/export-contabil'
import { mesBrt } from '@/lib/data-venda'
import { lojaPedidaDoGrupo } from '@/lib/lojas-do-escopo'
import { AlertTriangle } from 'lucide-react'

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/**
 * Os dois últimos meses FECHADOS, que é o que a contabilidade pede. O mês
 * corrente fica de fora de propósito: ele ainda muda todo dia, e mandar um
 * número que vai mudar é pior do que mandar um mês a menos.
 */
function doisMesesFechados(hoje: string) {
  const [ano, mes] = hoje.split('-').map(Number)
  const desloca = (n: number) => {
    const i = ano * 12 + (mes - 1) - n
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
  }
  return { de: desloca(2), ate: desloca(1) }
}

function mesDoParametro(valor?: string) {
  const padrao = mesBrt()
  const usar = valor && /^\d{4}-\d{2}$/.test(valor) ? valor : padrao
  const [ano, mes] = usar.split('-').map(Number)
  if (mes < 1 || mes > 12) {
    const [a, m] = padrao.split('-').map(Number)
    return { ano: a, mes: m, texto: padrao }
  }
  return { ano, mes, texto: usar }
}

/** Texto da visão. Com uma loja, avisa que o Geral (Empresa) só aparece em Todas as lojas. */
function descricaoDaVisao(aba: 'lojas' | 'evolucao', ano: number, mes: number, nomeLoja: string | null) {
  if (aba === 'lojas') {
    return nomeLoja
      ? `${MESES[mes - 1]} de ${ano}, só ${nomeLoja}. O Geral (Empresa) aparece em Todas as lojas.`
      : `${MESES[mes - 1]} de ${ano}, loja a loja.`
  }
  return nomeLoja
    ? `Últimos 12 meses, só ${nomeLoja}. O Geral (Empresa) aparece em Todas as lojas.`
    : 'Últimos 12 meses, consolidado do grupo.'
}

export default async function DrePage({
  searchParams,
}: { searchParams: Promise<{ mes?: string; aba?: string; loja?: string }> }) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/admin/dre')) redirect('/dashboard')

  const params = await searchParams
  const { ano, mes, texto } = mesDoParametro(params.mes)
  const aba = params.aba === 'evolucao' ? 'evolucao' : 'lojas'

  const grupo = await getGrupoAtivo(usuario)
  const lojasDoGrupo = await listarLojasDoGrupoAtivo(usuario, { somenteAtivas: false })
  const lojaIds = lojasDoGrupo.map(l => l.id)
  const lojaAtual = lojaPedidaDoGrupo(lojaIds, params.loja)
  const nomeLoja = lojasDoGrupo.find(l => l.id === lojaAtual)?.nome ?? null
  const recorte = { grupoId: grupo.id, lojaIds, lojaId: lojaAtual, ano, mes }

  const porLoja = aba === 'lojas' ? await colunasDoMes(recorte) : null
  const evolucao = aba === 'evolucao' ? await colunasEvolucao({ ...recorte, meses: 12 }) : null

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">DRE — {grupo.nome}{nomeLoja && ` · ${nomeLoja}`}</h1>
        <p className="text-muted-foreground text-sm">
          Demonstração do resultado. {descricaoDaVisao(aba, ano, mes, nomeLoja)}
          {' '}O resultado operacional é o mesmo Lucro Líquido do Financeiro — aqui ele aparece aberto.
        </p>
      </div>

      <DreFiltros
        mes={texto}
        aba={aba}
        lojas={lojasDoGrupo.map(({ id, nome, ativa }) => ({ id, nome, ativa }))}
        lojaAtual={lojaAtual}
      />

      <div className="bg-card rounded-lg border p-4">
        {aba === 'lojas' && porLoja && (
          <DreTabela colunas={porLoja.colunas} destacarUltima={lojaAtual === null} />
        )}
        {aba === 'evolucao' && evolucao && (
          <DreTabela colunas={evolucao} mostrarPercentual={false} destacarUltima={lojaAtual === null} />
        )}
      </div>

      <ExportContabil {...doisMesesFechados(mesBrt())} />

      <div className="space-y-2 text-xs text-muted-foreground">
        <p className="flex gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5 text-warning" />
          <span>
            <strong>Só moto tem custo cadastrado.</strong> Serviço de OS e peça entram como receita
            sem CMV correspondente (a compra de peças é lançada como não operacional), então o
            Lucro Bruto delas sai inflado. Em agosto isso são R$ 21 mil de receita num total de
            R$ 1,5 milhão — pequeno, mas cresce se a oficina crescer.
          </span>
        </p>
        <p className="flex gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5 text-warning" />
          <span>
            <strong>Taxa de cartão, tarifa do PIX na maquininha e custo do PIX só são descontados do que já foi conciliado.</strong> Enquanto a
            conciliação do mês não termina, a Receita Líquida está otimista e o resultado também.
          </span>
        </p>
        {porLoja && porLoja.semGrupo.length > 0 && (
          <p className="flex gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5 text-warning" />
            <span>
              Sem grupo do DRE, caíram em <strong>Outras</strong>:{' '}
              {porLoja.semGrupo.join(', ')}. Categoria que não existe no cadastro de despesas
              (as de caixa, por exemplo) não tem onde guardar o grupo — cadastre com o mesmo nome
              em Admin → Categorias para ela entrar na linha certa.
            </span>
          </p>
        )}
        <p className="pl-6">
          Imposto entra nas despesas operacionais (Tributos), não como dedução da receita: no
          sistema ele é lançado quando pago, não estimado por alíquota sobre cada venda.
        </p>
      </div>
    </div>
  )
}
