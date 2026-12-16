// next.config.ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Teto da Vercel para corpo de Function (4,5 MB). O anexo fica em 4 MB (src/lib/anexo-upload.ts);
      // a folga até 4,5 MB cobre o envelope do multipart.
      bodySizeLimit: '4.5mb',
    },
  },
  // A landing /convencao foi aposentada; o QR e os links antigos levam ao formulário de adesão.
  // Redirect de config roda antes do middleware, então não cai no login.
  async redirects() {
    return [
      { source: '/convencao', destination: '/adesao', permanent: true },
      // O envio do certificado A1 passou para o painel de cada CNPJ (#628). 307 e não 308: o navegador guarda o 308 para sempre.
      { source: '/admin/certificados', destination: '/admin/notas-fiscais', permanent: false },
    ]
  },
  // unpdf carrega o pdf.js inteiro para ler o holerite (@/lib/holerite-pdf). Ele
  // só roda no servidor, dentro de um import dinâmico, e empacotá-lo levou o
  // build local a estourar a memória na geração das páginas. Fora do bundle, é
  // exigido em runtime como qualquer dependência de Node.
  //
  // nfe-danfe-pdf (rota /api/nfe/[chave]/danfe) usa pdfkit por baixo, que
  // carrega fonte .afm do disco em runtime — empacotado pelo bundler do Next
  // esses arquivos não acompanham o build e o PDF sai sem fonte (ou quebra).
  // A imagem da logo do DANFE (#428) desenha texto com a fonte do repo; ela não é importada,
  // então o rastreio de arquivos não a leva sozinho para a função da página.
  outputFileTracingIncludes: { '/admin/notas-fiscais': ['./assets/fonts/**'] },
  serverExternalPackages: ['unpdf', 'nfe-danfe-pdf', 'pdfkit'],
}

export default nextConfig
