// Só no navegador: usa `document`, `Blob` e `window.open`.

// A janela da impressão não carrega o globals.css: cada var(--x) usada na folha recebe o valor
// lido de um .tema-claro, para o papel sair claro mesmo com o escuro ligado na tela.
function comPaletaClara(html: string) {
  const nomes = [...new Set(Array.from(html.matchAll(/var\(--([\w-]+)\)/g), (m) => m[1]))]
  const sonda = document.createElement('div')
  sonda.className = 'tema-claro'
  document.body.appendChild(sonda)
  const estilo = getComputedStyle(sonda)
  const declaracoes = nomes.map((nome) => `--${nome}: ${estilo.getPropertyValue(`--${nome}`).trim()};`).join(' ')
  sonda.remove()
  return html.replace('<style>', `<style>\n    :root { ${declaracoes} }`)
}

export function abrirImpressao(html: string) {
  const blob = new Blob([comPaletaClara(html)], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const win = window.open(url, '_blank', 'width=780,height=960')
  win?.focus()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
