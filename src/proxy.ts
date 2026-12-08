import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import {
  COOKIE_NAME,
  readAppSessionCookies,
  type AppSession,
} from '@/lib/server/appSession'
import { hasValidCronCredential } from '@/lib/server/cronCredential'

function shouldRenewHandyLease(session: AppSession, now: number): boolean {
  const leaseStart = session.handyRequestAt ?? session.issuedAt
  const lifetime = session.expiresAt - leaseStart
  return !Number.isFinite(lifetime) || lifetime <= 0 || session.expiresAt - now < lifetime / 2
}

const LEGACY_AUTH_COOKIES = ['bypass-auth', 'kreile_role'] as const
const LAGER_STAGE_ONE_ROUTE = '/lager'

const SALES_STAGE_ONE_ROUTES = [
  '/start',
  '/auth',
  '/rein',
  '/nachrichten',
  '/warendurchlauf',
  '/orders',
  LAGER_STAGE_ONE_ROUTE,
  '/customers',
  '/buchhaltung/rechnungen',
  '/settings',
] as const

export function isSalesStageOneRoute(pathname: string): boolean {
  if (pathname === '/' || pathname.startsWith('/_next/')) return true
  return SALES_STAGE_ONE_ROUTES.some(
    (route) => pathname === route ||
      (route !== LAGER_STAGE_ONE_ROUTE && pathname.startsWith(`${route}/`)),
  )
}

function salesStageNotFound(): NextResponse {
  return new NextResponse(
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>404 – Nicht gefunden</title></head><body><main><h1>404</h1><p>Diese Seite gehört nicht zu Verkaufsstufe 1.</p></main></body></html>',
    {
      status: 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
    },
  )
}

function expireCookie(
  response: NextResponse,
  request: NextRequest,
  name: string,
) {
  response.cookies.set({
    name,
    value: '',
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax',
    path: '/',
    expires: new Date(0),
    maxAge: 0,
  })
}

function withAuthCookieCleanup(
  response: NextResponse,
  request: NextRequest,
  clearInvalidAppSession: boolean,
) {
  if (isServerActionPost(request)) return response

  for (const cookieName of LEGACY_AUTH_COOKIES) {
    if (request.cookies.has(cookieName)) {
      expireCookie(response, request, cookieName)
    }
  }

  if (clearInvalidAppSession) {
    expireCookie(response, request, COOKIE_NAME)
  }

  return response
}

function isServerActionPost(request: NextRequest): boolean {
  return !request.nextUrl.pathname.startsWith('/api/')
    && request.method === 'POST' && request.headers.has('next-action')
}

export async function proxy(request: NextRequest) {
  // A no-data transport heartbeat proves only that this server is reachable.
  // It neither reads a session nor grants access to any authenticated route.
  if (request.nextUrl.pathname === '/api/offline/heartbeat') {
    return NextResponse.next({ request })
  }
  // The scheduled request authenticates with the same credential as the Takt handler.
  if (
    request.nextUrl.pathname === '/api/takt' &&
    request.method === 'GET' &&
    hasValidCronCredential(request.headers.get('authorization'), process.env.CRON_SECRET)
  ) {
    return NextResponse.next({ request })
  }
  const isApiRoute = request.nextUrl.pathname.startsWith('/api/')

  if (!isApiRoute && !isSalesStageOneRoute(request.nextUrl.pathname)) {
    return salesStageNotFound()
  }

  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

  if (!supabaseUrl || !supabaseKey) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Supabase env vars missing. Skipping auth proxy in development.')
      return NextResponse.next({ request })
    }

    throw new Error('Missing Supabase environment variables')
  }

  const supabase = createServerClient(
    supabaseUrl,
    supabaseKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const appSessionToken = request.cookies.get(COOKIE_NAME)?.value
  let session: ReturnType<typeof readAppSessionCookies> | undefined

  try {
    session = readAppSessionCookies(request.cookies)
  } catch {
    // Fail closed when session verification is unavailable.
    session = undefined
  }

  const hasValidAppSession = session?.ok === true
  const clearInvalidAppSession = Boolean(appSessionToken) && !hasValidAppSession

  // Keep an existing Supabase session fresh, but never use it as the app-level
  // authorization source. Both PIN and e-mail login create the canonical,
  // tenant-bound app session before entering protected routes.
  const hasSupabaseAuthCookie = request.cookies
    .getAll()
    .some(({ name }) => name.startsWith('sb-') && name.includes('-auth-token'))

  // A delayed action response must not carry a proxy refresh for an older login.
  // Actions that sign in or deliberately renew a session own their cookie writes.
  if (hasSupabaseAuthCookie && !isServerActionPost(request)) {
    try {
      await supabase.auth.getSession()
    } catch {
      // The signed app session remains authoritative when refresh is unavailable.
    }
  }

  if (isApiRoute && !hasValidAppSession) {
    return withAuthCookieCleanup(
      NextResponse.json(
        { error: 'UNAUTHORIZED' },
        { status: 401 },
      ),
      request,
      clearInvalidAppSession,
    )
  }

  if (
    !hasValidAppSession &&
    !request.nextUrl.pathname.startsWith('/start') &&
    !request.nextUrl.pathname.startsWith('/auth')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/start'
    return withAuthCookieCleanup(
      NextResponse.redirect(url),
      request,
      clearInvalidAppSession,
    )
  }

  if (session?.ok && session.session.handySliding && shouldRenewHandyLease(session.session, Date.now())) {
    try {
      const { renewAuthorizedHandyRequest } = await import('@/lib/server/authorization')
      const lease = await renewAuthorizedHandyRequest(request.cookies)
      if (lease) {
        request.cookies.set(lease.name, lease.value)
        const renewed = NextResponse.next({ request })
        for (const cookie of supabaseResponse.cookies.getAll()) renewed.cookies.set(cookie)
        renewed.cookies.set(lease)
        supabaseResponse = renewed
      }
    } catch (error) {
      console.error('[APP_SESSION_HANDY_RENEWAL_UNAVAILABLE]', error instanceof Error ? error.name : 'UnknownError')
    }
  }

  // The start page checks the full session, including inactivity and revocation.
  return withAuthCookieCleanup(
    supabaseResponse,
    request,
    clearInvalidAppSession,
  )
}

export const config = {
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)',
  ],
}
