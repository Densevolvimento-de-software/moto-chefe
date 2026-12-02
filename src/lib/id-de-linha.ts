/** Id só para a chave de uma linha de formulário no navegador (React `key`); não vai para o banco. */
export function gerarId() { return Math.random().toString(36).slice(2) }
