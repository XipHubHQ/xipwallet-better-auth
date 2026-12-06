import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { z } from 'zod';
import settings from './plugin.json' with { type: 'json' };

/**
 * XipWallet's sign-in token, as a site's server checks it: a JWT XipWallet signed with ES256 under a
 * key of the key set its issuer serves, of a sign-in's own type, for one of the site's origins and not
 * expired, stating the site's nonce and the person's wallet address. A key set that can't be read is
 * told apart from a token that fails, so the site's log says which.
 */

/** The claims the plugin reads, once the token's signature, type, issuer, audience and expiry hold. */
const SignInClaims = z.object({
  nonce: z.string().regex(new RegExp(settings.nonce.pattern)),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
});

/** jose's codes for a key set it couldn't read: a failed or refused fetch, a timeout, or no key set. */
const KEY_SET_UNREAD: ReadonlySet<string> = new Set([
  errors.JOSEError.code,
  errors.JWKSTimeout.code,
  errors.JWKSInvalid.code,
]);

/** A token's check: its nonce and address where it holds; or that it fails; or the key set unread. */
export type SignInTokenCheck =
  | { readonly kind: 'valid'; readonly nonce: string; readonly address: string }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'unread'; readonly failure: string };

export interface SignInTokenCheckerOptions {
  /** The origin that signs the tokens and serves the key set. */
  readonly issuer: string;
  /** Each origin a token may be for. */
  readonly audiences: readonly string[];
}

/** Checks each token against the issuer's key set, which jose fetches when it needs it and keeps. */
export function signInTokenChecker({
  issuer,
  audiences,
}: SignInTokenCheckerOptions): (token: string) => Promise<SignInTokenCheck> {
  const keySet = createRemoteJWKSet(new URL(settings.keySetPath, issuer));
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, keySet, {
        algorithms: ['ES256'],
        typ: settings.tokenType,
        issuer,
        audience: [...audiences],
        requiredClaims: ['exp'],
      });
      const claims = SignInClaims.safeParse(payload);
      return claims.success ? { kind: 'valid', ...claims.data } : { kind: 'invalid' };
    } catch (error) {
      if (error instanceof errors.JOSEError && !KEY_SET_UNREAD.has(error.code)) {
        return { kind: 'invalid' };
      }
      return { kind: 'unread', failure: error instanceof Error ? error.name : typeof error };
    }
  };
}
