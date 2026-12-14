/** Public pages that must remain usable before a user signs in. */
export const PUBLIC_PATHS = ['/auth/login', '/auth/signup', '/embed', '/demo'] as const;

/** Match a public route and its nested pages without allowing prefix lookalikes. */
export function isPublicAuthPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}
