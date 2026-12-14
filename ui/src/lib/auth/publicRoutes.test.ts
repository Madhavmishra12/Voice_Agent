import { describe, expect, it } from 'vitest';

import { isPublicAuthPath } from './publicRoutes';

describe('isPublicAuthPath', () => {
  it.each(['/demo', '/demo/', '/demo/session', '/embed/widget.js', '/auth/login']) (
    'allows public route %s without authentication',
    (pathname) => {
      expect(isPublicAuthPath(pathname)).toBe(true);
    },
  );

  it.each(['/demography', '/embed-admin', '/workflow/1']) (
    'does not treat %s as a public route',
    (pathname) => {
      expect(isPublicAuthPath(pathname)).toBe(false);
    },
  );
});
