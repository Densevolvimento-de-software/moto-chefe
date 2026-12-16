'use client'
import { useState } from 'react'
import { Info, Pencil, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatarCpfCnpj } from '@/lib/documento'
import { emLista, plural } from '@/lib/texto'
import { CAMPOS_DA_EMPRESA, CAMPOS_DO_CNPJ, CamposDoCnpj, type CampoDoCnpj, type CnpjNovo } from '../../components/campos-do-cnpj'

/** Um CNPJ do grupo como a lista de grupos o entrega: os 6 campos (o número só com dígitos) e os nomes das lojas que o usam. */
export type CnpjDoGrupoNaTela = Record<CampoDoCnpj, string | null> & { id: string; lojas: string[] }
/** O que está nos campos de cada CNPJ, pelo id da linha. */
export type CnpjsDigitados = Record<string, CnpjNovo>

const AJUDA_DO_NUMERO = 'O número do CNPJ não muda.'
// Só com a chave `grupo_varios_cnpjs` ligada para o grupo dá para cadastrar o CNPJ certo e trocar as lojas (decisão do Luis, 15/12).
const AJUDA_DO_NUMERO_COM_CHAVE = `${AJUDA_DO_NUMERO} Se foi digitado errado, cadastre o CNPJ certo e troque as lojas que usam este.`

/** Os dados salvos de cada CNPJ, como texto de campo. */
export const digitadosDosSalvos = (cnpjs: readonly CnpjDoGrupoNaTela[]) =>
  Object.fromEntries(cnpjs.map(c => [c.id, Object.fromEntries(CAMPOS_DO_CNPJ.map(campo => [campo, c[campo] ?? '']))])) as CnpjsDigitados

/** O que o Salvar manda: só os CNPJs que a pessoa mudou, cada um com o id e os 5 dados da empresa (nunca o número). */
export const cnpjsMudados = (cnpjs: readonly CnpjDoGrupoNaTela[], salvos: CnpjsDigitados, digitados: CnpjsDigitados) =>
  cnpjs.filter(c => CAMPOS_DA_EMPRESA.some(campo => digitados[c.id][campo] !== salvos[c.id][campo])).map(c => {
    const { razaoSocial, enderecoSede, cidadeSede, comarcaForo, emailContador } = digitados[c.id]
    return { id: c.id, razaoSocial, enderecoSede, cidadeSede, comarcaForo, emailContador }
  })

/** Um cartão por CNPJ do grupo. "Fechar" só recolhe: o que foi digitado fica, e o Salvar do diálogo grava. */
export function CnpjsDoGrupo({ cnpjs, digitados, variosCnpjs, onChange }: {
  cnpjs: readonly CnpjDoGrupoNaTela[]; digitados: CnpjsDigitados; variosCnpjs: boolean; onChange: (id: string, campo: CampoDoCnpj, valor: string) => void
}) {
  return (
    <div className="grid gap-2">
      {cnpjs.map(c => (
        <CartaoDoCnpj key={c.id} cnpj={c} valores={digitados[c.id]} ajudaDoNumero={variosCnpjs ? AJUDA_DO_NUMERO_COM_CHAVE : AJUDA_DO_NUMERO} onChange={(campo, valor) => onChange(c.id, campo, valor)} />
      ))}
    </div>
  )
}

/**
 * O cartão que "Cadastrar CNPJ" abre no fim da lista: já aberto, com os 6 campos e o número para digitar. O Salvar do diálogo o grava junto com o resto.
 * `salvando`: o pedido já levou o CNPJ, então desistir não o desfaz; o botão espera a resposta, como o Cancelar do diálogo.
 */
export function CartaoDoCnpjNovo({ valores, cnpjInvalido, salvando, onChange, onDesistir }: {
  valores: CnpjNovo; cnpjInvalido: boolean; salvando: boolean; onChange: (campo: CampoDoCnpj, valor: string) => void; onDesistir: () => void
}) {
  return (
    <div id="cnpj-novo" role="group" aria-labelledby="cnpj-novo-titulo" className="rounded-lg border border-primary bg-card px-3 py-2.5 ring-1 ring-primary">
      <div className="flex items-start justify-between gap-2">
        <p id="cnpj-novo-titulo" className="font-semibold">Novo CNPJ</p>
        <Button type="button" variant="ghost" size="sm" onClick={onDesistir} disabled={salvando}>Desistir</Button>
      </div>
      <div className="mt-3 space-y-3">
        <p role="note" className="flex gap-2 rounded-md border bg-muted px-2.5 py-2 text-xs text-muted-foreground">
          <Info size={14} className="mt-px shrink-0" aria-hidden />O CNPJ novo fica sem loja até você criar ou trocar uma loja para ele.
        </p>
        <CamposDoCnpj idBase="cnpj-novo" valores={valores} onChange={onChange} cnpjInvalido={cnpjInvalido} focarNumero />
      </div>
    </div>
  )
}

function CartaoDoCnpj({ cnpj, valores, ajudaDoNumero, onChange }: { cnpj: CnpjDoGrupoNaTela; valores: CnpjNovo; ajudaDoNumero: string; onChange: (campo: CampoDoCnpj, valor: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const { lojas } = cnpj
  const numero = formatarCpfCnpj(cnpj.cnpj)
  const razao = valores.razaoSocial.trim()
  return (
    <div id={`cnpj-${cnpj.id}`} className={`rounded-lg border bg-card px-3 py-2.5${aberto ? ' border-primary ring-1 ring-primary' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {razao && <p className="font-semibold">{razao}</p>}
          {!aberto && <p className="tabular-nums">{numero}</p>}
          {!aberto && <p className="text-xs text-muted-foreground">{plural(lojas.length, 'loja', 'lojas')}{lojas.length > 0 && `: ${emLista(lojas)}`}</p>}
        </div>
        <Button type="button" variant={aberto ? 'ghost' : 'outline'} size="sm" aria-expanded={aberto} aria-label={`${aberto ? 'Fechar' : 'Editar'} ${numero}`} onClick={() => setAberto(!aberto)}>
          {aberto ? 'Fechar' : <><Pencil />Editar</>}
        </Button>
      </div>
      {aberto && (
        <div className="mt-3 space-y-3">
          {lojas.length > 0 && (
            <p role="note" className="flex gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-warning">
              <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden />
              {lojas.length === 1 ? `Estes dados valem para a loja que usa este CNPJ: ${lojas[0]}.` : `Estes dados valem para as ${lojas.length} lojas que usam este CNPJ: ${emLista(lojas)}.`}
            </p>
          )}
          <CamposDoCnpj idBase={`cnpj-${cnpj.id}`} valores={valores} onChange={onChange} numeroTravado={ajudaDoNumero} />
        </div>
      )}
    </div>
  )
}
