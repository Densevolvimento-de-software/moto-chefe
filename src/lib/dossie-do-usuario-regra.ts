import type { ChaveLiberacao } from './liberacao-gradual-lista'

// Liberação gradual que abre o dossiê do aux_adm (#447). Quem decide é a loja da venda, na casca.
export const CHAVE_DO_DOSSIE: ChaveLiberacao = 'pendencias_checklist'

// Mais fechado que o resto do sistema, de propósito: o dossiê tem a FOTO do cliente (LGPD).
const PAPEIS_DOSSIE_SEMPRE = new Set(['admin_geral', 'admin_socio'])

export function papelDependeDaLiberacao(papel: string): boolean {
  return papel === 'aux_adm'
}

export function papelPodeVerDossie(papel: string, liberadaNaLoja: boolean): boolean {
  if (PAPEIS_DOSSIE_SEMPRE.has(papel)) return true
  return papelDependeDaLiberacao(papel) && liberadaNaLoja
}
