// A liberação do dossiê é CHAVE_PENDENCIAS_CHECKLIST (liberacao-gradual-lista.ts). Quem decide é a loja da venda.

// Mais fechado que o resto do sistema, de propósito: o dossiê tem a FOTO do cliente (LGPD).
const PAPEIS_DOSSIE_SEMPRE = new Set(['admin_geral', 'admin_socio'])

export function papelDependeDaLiberacao(papel: string): boolean {
  return papel === 'aux_adm'
}

export function papelPodeVerDossie(papel: string, liberadaNaLoja: boolean): boolean {
  if (PAPEIS_DOSSIE_SEMPRE.has(papel)) return true
  return papelDependeDaLiberacao(papel) && liberadaNaLoja
}
