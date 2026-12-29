import { type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { isNonceProtectedPage, privateContentSecurityPolicy } from '@/lib/security/csp';

export async function middleware(request: NextRequest) {
    // Overwrite untrusted incoming nonce/CSP headers before passing to Next.
    request.headers.delete('x-nonce');
    request.headers.delete('content-security-policy');
    const csp = isNonceProtectedPage(request.nextUrl.pathname)
        ? privateContentSecurityPolicy(btoa(crypto.randomUUID()), process.env.NODE_ENV !== 'production')
        : null;
    if (csp) request.headers.set('Content-Security-Policy', csp);
    const response = await updateSession(request);
    if (csp) {
        response.headers.set('Content-Security-Policy', csp);
        response.headers.set('Cache-Control', 'private, no-store');
    }
    return response;
}

export const config = {
    matcher: [
        // Protected endpoints must retain session/MFA checks even when an ID
        // happens to end with a public asset extension.
        '/api',
        // These two service handlers independently require CRON_SECRET.
        // `sistema-data` y `admin/social/*` verifican por su cuenta sesión, OAuth,
        // usuario activo y MFA junto a la base: repetirlo acá sumaba un viaje.
        '/api/((?!internal/social/process$|internal/monthly-backups$|sistema-data$|admin/social/).*)',
        '/sistema/:path*',
        '/admin/:path*',
        '/auth/:path*',
        '/oauth/:path*',
        // Public marketing/client pages do not need a first-party session refresh.
    ],
};
