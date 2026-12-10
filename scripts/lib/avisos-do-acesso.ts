import type { Page } from 'playwright'

// Segurança contra fila sem fim: o staging tem dezenas de comunicados antigos, mas nenhum
// usuário de teste deveria ter mais que isso sem ler.
const MAX_AVISOS = 50

/**
 * Depois do login, fecha as janelas de aviso que cobrem a tela (AvisosDoAcesso): a "Novidades do
 * MOVA" (botão Entendi, #883) e, depois dela, os comunicados não lidos, um por vez (botão LIDO).
 * Todas travam o resto da página: com uma aberta, o fundo fica inerte, o clique seguinte cai
 * nela e o botão do seletor de empresa some para quem busca por papel. Clicar grava o aviso
 * como lido para o usuário de teste, igual a uma pessoa de verdade.
 * Sem aviso (papel que não vê, tudo lido), segue depois da espera.
 */
export async function fecharAvisosDoAcesso(pagina: Page, esperaMs = 5_000) {
  const botao = pagina.getByRole('button', { name: /^(Entendi|LIDO)$/ })
  for (let i = 0; i < MAX_AVISOS; i++) {
    const abriu = await botao.waitFor({ state: 'visible', timeout: esperaMs }).then(() => true, () => false)
    if (!abriu) return
    const elemento = await botao.elementHandle()
    await botao.click()
    // Esperar o botão "sumir" não serve: ao sair o Entendi, o LIDO do primeiro comunicado já pode
    // estar na tela com o mesmo nome. O elemento clicado, esse sim, ou sai da página (Entendi, último
    // LIDO) ou troca o rótulo para "Registrando..." enquanto grava.
    await pagina.waitForFunction(
      (el) => !el!.isConnected || el!.textContent?.trim() !== 'LIDO' && el!.textContent?.trim() !== 'Entendi',
      elemento,
    )
    // Gravar pode levar mais que `esperaMs`: sem esperar o "Registrando..." sair, a próxima volta
    // tomaria a gravação pendente por "não há mais aviso" e devolveria com a janela ainda aberta.
    await pagina.getByRole('button', { name: 'Registrando...' }).waitFor({ state: 'hidden' })
  }
  throw new Error(`Mais de ${MAX_AVISOS} avisos de acesso seguidos: confira os comunicados do usuário de teste.`)
}
