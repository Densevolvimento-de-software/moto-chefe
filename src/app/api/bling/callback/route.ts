import { NextRequest, NextResponse } from 'next/server'
import { getCredenciaisGrupo, trocarCodePorTokens, salvarTokens } from '@/lib/bling'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirChaveMestra } from '@/lib/cripto'
import { RecusaUsuario } from '@/lib/resultado-action'

export async function GET(req: NextRequest) {
  // 1. Verificar sessão admin antes de qualquer troca de tokens
  try {
    const u = await getUsuarioLogado()
    if (u.papel !== 'admin_geral') {
      return NextResponse.redirect(new URL('/admin/bling?erro=sem_permissao', req.url))
    }
  } catch {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  const { searchParams } = req.nextUrl
  const code  = searchParams.get('code')
  const state = searchParams.get('state')
  const error = searchParams.get('error')

  function limparCookies(res: NextResponse) {
    res.cookies.set('bling_oauth_state', '', { maxAge: 0, path: '/' })
    res.cookies.set('bling_oauth_grupo', '', { maxAge: 0, path: '/' })
    return res
  }

  // 2. Validar state (proteção CSRF) e recuperar o grupo que iniciou o fluxo
  const storedState = req.cookies.get('bling_oauth_state')?.value
  const grupoId = req.cookies.get('bling_oauth_grupo')?.value
  if (!storedState || !state || state !== storedState || !grupoId) {
    return limparCookies(NextResponse.redirect(new URL('/admin/bling?erro=state_invalido', req.url)))
  }

  if (error || !code) {
    return limparCookies(NextResponse.redirect(new URL('/admin/bling?erro=acesso_negado', req.url)))
  }

  try {
    // O code é de uso único: sem a chave mestra, os tokens recebidos não poderiam ser gravados cifrados e se perderiam.
    exigirChaveMestra()
    // Sem Client ID/Secret, ou com o Secret gravado que não abre: volta para a tela do Bling com a frase de credenciais.
    const credenciais = await getCredenciaisGrupo(grupoId).catch((e: unknown) => {
      if (e instanceof RecusaUsuario) return null
      throw e
    })
    if (!credenciais) {
      return limparCookies(NextResponse.redirect(new URL('/admin/bling?erro=sem_credenciais', req.url)))
    }

    const tokens = await trocarCodePorTokens(credenciais.clientId, credenciais.clientSecret, process.env.BLING_REDIRECT_URI!, code)
    await salvarTokens(grupoId, tokens.access_token, tokens.refresh_token, tokens.expires_in)

    return limparCookies(NextResponse.redirect(new URL('/admin/bling?ok=1', req.url)))
  } catch (e: any) {
    console.error('Bling OAuth callback error:', e)
    return limparCookies(NextResponse.redirect(new URL('/admin/bling?erro=token', req.url)))
  }
}
