const ADMIN_MFA_PATHS = [
  "/sistema",
  "/admin",
  "/oauth/consent",
  "/api/oauth",
  "/api/mcp",
  "/api/zernio",
  "/api/admin/social",
]

export function requiresAdminMfa(pathname: string): boolean {
  return ADMIN_MFA_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  )
}

/** Formularios nativos: ante la falta de MFA navegan, no reciben JSON. */
export function isAdminFormEndpoint(pathname: string): boolean {
  return pathname === "/api/oauth/decision" || pathname === "/api/mcp/oauth/revoke"
}

/** Adónde volver después de verificar el doble factor. */
export function adminMfaReturnPath(
  pathname: string,
  searchParams: URLSearchParams,
): string {
  if (pathname === "/api/oauth/decision") {
    const authorizationId = searchParams.get("authorization_id")
    return authorizationId
      ? `/oauth/consent?${new URLSearchParams({ authorization_id: authorizationId })}`
      : "/sistema/mcp"
  }
  if (pathname.startsWith("/api/mcp/operations/")) return "/sistema/mcp/actividad"
  if (pathname.startsWith("/api/mcp/")) return "/sistema/mcp"
  if (pathname.startsWith("/api/")) return "/sistema"

  const query = searchParams.toString()
  return query ? `${pathname}?${query}` : pathname
}
