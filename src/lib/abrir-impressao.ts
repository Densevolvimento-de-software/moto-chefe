// Só no navegador: usa `document`, `Blob` e `window.open`.

// A janela da impressão não carrega o globals.css: cada var(--x) usada na folha recebe o valor
// lido de um .tema-claro, para o papel sair claro mesmo com o escuro ligado na tela.
export function comPaletaClara(html: string) {
  const nomes = [...new Set(Array.from(html.matchAll(/var\(--([\w-]+)\)/g), (m) => m[1]))]
  const sonda = document.createElement('div')
  sonda.className = 'tema-claro'
  document.body.appendChild(sonda)
  const estilo = getComputedStyle(sonda)
  const declaracoes = nomes.map((nome) => `--${nome}: ${estilo.getPropertyValue(`--${nome}`).trim()};`).join(' ')
  sonda.remove()
  return html.replace('<style>', `<style>\n    :root { ${declaracoes} }`)
}

// O pedido de impressão só entra com a opção: sem ela o papel não traz `window.print`. Se o navegador não deixar
// o script rodar, a janela abre igual e a pessoa imprime pelo menu, como no simulador.
const IMPRIMIR_SOZINHO = '<script>window.addEventListener("load", function () { window.print() })</script>'

export function abrirImpressao(html: string, { imprimirSozinho = false }: { imprimirSozinho?: boolean } = {}) {
  const papel = comPaletaClara(html)
  const blob = new Blob([imprimirSozinho ? papel.replace('</body>', `${IMPRIMIR_SOZINHO}</body>`) : papel], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const win = window.open(url, '_blank', 'width=780,height=960')
  win?.focus()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
