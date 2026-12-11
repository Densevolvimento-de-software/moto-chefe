import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { getBlingStatusAction } from './actions'
import { BlingConnectButton } from './components/bling-connect-button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CheckCircle2, XCircle, FileText } from 'lucide-react'
import { dataEAsHoraBrt } from '@/lib/data-venda'

export default async function BlingPage({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  await exigirAcessoPagina('/admin/bling')
  const params = await searchParams
  const status = await getBlingStatusAction()

  return (
    <AdminGuard href="/admin/bling">
      <div className="space-y-6 max-w-xl">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FileText size={22} /> Bling NF-e — {status.grupoNome}
          </h1>
          <p className="text-muted-foreground text-sm">Integração para emissão automática de NF-e de saída</p>
        </div>

        {params.ok && (
          <div className="bg-success/10 border border-success/30 rounded-lg px-4 py-3 text-sm text-success flex items-center gap-2">
            <CheckCircle2 size={16} /> Conta Bling conectada com sucesso!
          </div>
        )}
        {params.erro && (
          <div className="bg-destructive/10 border border-destructive/30 rounded-lg px-4 py-3 text-sm text-destructive flex items-center gap-2">
            <XCircle size={16} />
            {params.erro === 'acesso_negado' && 'Autorização negada no Bling.'}
            {params.erro === 'sem_credenciais' && `Client ID/Secret do Bling não configurados para o grupo ${status.grupoNome}. Configure em Admin → Grupos.`}
            {params.erro !== 'acesso_negado' && params.erro !== 'sem_credenciais' && 'Erro ao obter tokens. Tente novamente.'}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Status da conexão</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              {status.conectado ? (
                <CheckCircle2 className="text-success" size={20} />
              ) : (
                <XCircle className="text-muted-foreground" size={20} />
              )}
              <div>
                <p className="font-medium text-sm">
                  {status.conectado ? 'Conta conectada' : 'Não conectado'}
                </p>
                {status.atualizadoEm && (
                  <p className="text-xs text-muted-foreground">
                    Última atualização: {dataEAsHoraBrt(status.atualizadoEm)}
                  </p>
                )}
              </div>
            </div>

            <BlingConnectButton conectado={status.conectado} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pré-requisitos</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>Antes de conectar, verifique:</p>
            <ol className="list-decimal list-inside space-y-1.5 text-muted-foreground">
              <li>Acesse o <strong>Portal do Desenvolvedor Bling</strong> (logado com a conta Bling deste grupo) → Aplicações → criar app com URL de retorno: <code className="bg-muted px-1 rounded text-xs">{process.env.BLING_REDIRECT_URI}</code></li>
              <li>Cadastre o <strong>Client ID e Client Secret</strong> desse app em <strong>Admin → Grupos</strong>, editando o grupo <strong>{status.grupoNome}</strong></li>
              <li>Configure o <strong>código do produto Bling</strong> em cada modelo em Admin → Modelos</li>
              <li>Certifique-se que o certificado digital está ativo no Bling</li>
            </ol>
          </CardContent>
        </Card>
      </div>
    </AdminGuard>
  )
}
