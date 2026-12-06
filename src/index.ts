/**
 * `@xiphub/xipwallet-better-auth`: XipWallet's sign-in on a Better Auth site (XIPWALLET-189), as its
 * README gives it. This entry is the site's server's half, with the codes a sign-in fails with; the
 * page's half is `@xiphub/xipwallet-better-auth/client`.
 */
export type { XipwalletEnvironment } from './lib/environment.js';
export { xipwallet, type XipwalletOptions, type XipwalletPlugin } from './lib/server-plugin.js';
export { XIPWALLET_ERROR_CODES } from './lib/error-codes.js';
