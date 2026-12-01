'use client'

// "Quem vê" na folha da função (#364, B2): os grupos de todas as Contas, por Conta, com interruptor "Vê" e "Não vê",
// filtros de Conta, de quem vê e busca, e o contador. Em "todos" não se escolhe grupo: cada um diz "Todos veem".
import { Fragment, useState } from 'react'
import { Info } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Interruptor } from '@/components/interruptor'
import { MensagemDeErro } from '@/components/mensagem-de-erro'
import { MENSAGEM_TODOS_JA_VEEM } from '@/lib/liberacao-gradual-mudanca'
import {
  agruparPorConta, EFEITO_DO_GRUPO, filtrarGrupos, opcoesDeConta, veGrupo,
  type FiltroDeGrupos, type FuncaoDaTela, type GrupoDaTela,
} from '@/lib/liberacao-gradual-tela'
import { CAMPO } from './estilos'
import { chaveDoGrupo, type useGravacaoDeGrupos } from './use-gravacao-de-grupos'

type Gravacao = ReturnType<typeof useGravacaoDeGrupos>

export function GruposDaFuncao({ funcao, grupos, gravacao, travado }: { funcao: FuncaoDaTela; grupos: GrupoDaTela[]; gravacao: Gravacao; travado: boolean }) {
  const [filtro, setFiltro] = useState<FiltroDeGrupos>({ contaId: '', ve: '', busca: '' })
  const todos = funcao.estado === 'todos'
  const lista = filtrarGrupos(grupos, funcao, filtro, gravacao.emFoco(funcao.chave))

  return (
    <section className="space-y-3">
      <h3 className="font-semibold">Quem vê</h3>
      <p className="bg-muted text-muted-foreground flex items-start gap-2 rounded-lg px-3 py-2 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{todos ? MENSAGEM_TODOS_JA_VEEM : EFEITO_DO_GRUPO}</span>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <select aria-label="Conta" className={CAMPO} value={filtro.contaId} onChange={e => setFiltro(f => ({ ...f, contaId: e.target.value }))}>
          <option value="">Todas as Contas</option>
          {opcoesDeConta(grupos).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        <select aria-label="Vê ou não vê" className={CAMPO} value={filtro.ve} onChange={e => setFiltro(f => ({ ...f, ve: e.target.value as FiltroDeGrupos['ve'] }))}>
          <option value="">Vê e não vê</option>
          <option value="sim">Só quem vê</option>
          <option value="nao">Só quem não vê</option>
        </select>
        <Input type="search" aria-label="Buscar grupo" placeholder="Buscar grupo" className="h-9 max-md:h-11" value={filtro.busca} onChange={e => setFiltro(f => ({ ...f, busca: e.target.value }))} />
      </div>
      <p role="status" className="text-muted-foreground text-sm sm:text-right">{lista.length} de {grupos.length} grupos</p>

      <ul className="overflow-hidden rounded-lg border">
        {agruparPorConta(lista).map(conta => (
          <Fragment key={conta.contaId}>
            <li data-conta className="bg-muted/50 text-muted-foreground border-b px-4 py-1.5 text-xs font-medium">{conta.contaNome}</li>
            {conta.grupos.map(g => <LinhaDoGrupo key={g.id} funcao={funcao} grupo={g} gravacao={gravacao} travado={travado} />)}
          </Fragment>
        ))}
      </ul>
      {lista.length === 0 && <p className="text-muted-foreground text-sm">Nada encontrado com esses filtros. Mude um filtro ou apague a busca.</p>}
    </section>
  )
}

function LinhaDoGrupo({ funcao, grupo, gravacao, travado }: { funcao: FuncaoDaTela; grupo: GrupoDaTela; gravacao: Gravacao; travado: boolean }) {
  const k = chaveDoGrupo(funcao.chave, grupo.id)
  const pedido = gravacao.pedidos[k]
  const erro = gravacao.erros[k]
  return (
    <li data-grupo className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b px-4 py-3 last:border-b-0 max-md:py-3.5">
      {erro && <MensagemDeErro className="col-span-2" texto={erro.texto} onTentar={() => gravacao.alternar(funcao.chave, grupo.id, erro.valor)} />}
      <span className="min-w-0 truncate">{grupo.nome}</span>
      {funcao.estado === 'todos'
        ? <span className="text-muted-foreground text-sm">Todos veem</span>
        : <Interruptor
            checado={pedido?.valor ?? veGrupo(funcao, grupo.id)}
            salvando={pedido?.enviando === true}
            salvo={gravacao.salvos[k] === true}
            travado={travado}
            rotuloAcessivel={`${grupo.nome} vê ${funcao.nome}`}
            rotulos={{ ligado: 'Vê', desligado: 'Não vê' }}
            onMudar={v => gravacao.alternar(funcao.chave, grupo.id, v)}
          />}
    </li>
  )
}
