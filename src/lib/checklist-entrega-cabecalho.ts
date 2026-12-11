import type { EmpresaDaVendaResolvida } from '@/lib/empresa-da-venda'
import { logoContratoValida } from '@/lib/assinatura/logo-contrato'

export type CabecalhoChecklist = { logo: string | null; titulo: string | null }

const LOGO_MOTOCHEFE = '/motochefe-logo.png'

/**
 * Cabeçalho do checklist de entrega. Loja marcada com outro grupo mostra a empresa marcada, nunca
 * "MotoChefe {grupo da loja}": sem razão social, nenhum título.
 */
export function cabecalhoDoChecklist(v: EmpresaDaVendaResolvida, grupoNome: string): CabecalhoChecklist {
  if (v.empresa.grupoId === v.grupoDaLojaId) return { logo: LOGO_MOTOCHEFE, titulo: `MotoChefe ${grupoNome}` }
  return { logo: logoContratoValida(v.empresa.logoContrato), titulo: v.empresa.razaoSocial || null }
}
