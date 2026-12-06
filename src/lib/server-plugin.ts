import type { AuthContext } from '@better-auth/core';
import { runWithTransaction } from '@better-auth/core/context';
import { createPlaceholderEmail } from '@better-auth/core/utils/email';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { generateRandomString } from 'better-auth/crypto';
import type { BetterAuthPlugin, User } from 'better-auth/types';
import { z } from 'zod';
import type { XipwalletEnvironment } from './environment.js';
import { XIPWALLET_ERROR_CODES } from './error-codes.js';
import settings from './plugin.json' with { type: 'json' };
import { signInTokenChecker } from './sign-in-token.js';

/**
 * The server's half of XipWallet's sign-in for Better Auth (XIPWALLET-189), as the package's README
 * gives it: a route that makes each sign-in's nonce and keeps it as a verification row, and one that
 * takes XipWallet's token for it. The token is checked first, so one that fails spends no nonce;
 * then the nonce is taken once; then the person's user is found by their wallet's account, or made
 * with it in one transaction; then Better Auth's own session and its cookie. Each route takes Better
 * Auth's own sign-in limit. The issuers, the key set's path, the token's type, the nonce's length,
 * pattern and life, and the limit come from `plugin.json`, their one home (BUILD-031).
 */

/** The wallet's account's provider, and the namespace of a new user's placeholder email. */
const PROVIDER_ID = 'xipwallet';

/** The verification row's identifier is a nonce's, after this prefix. */
const NONCE_PREFIX = 'xipwallet:';

const NONCE_PATH = '/xipwallet/nonce';
const VERIFY_PATH = '/xipwallet/verify';
const MILLISECONDS_PER_SECOND = 1000;

/**
 * Each environment's issuer, from `plugin.json`, typed by the environments: the build fails where the
 * file drops one. The published declarations name the environments, never the file, since a site's
 * TypeScript would need `resolveJsonModule` to read it and, under `nodenext`, an import attribute
 * that declarations don't keep.
 */
const ISSUERS: Readonly<Record<XipwalletEnvironment, string>> = settings.issuers;

export interface XipwalletOptions {
  /** Each origin your pages sign in from, as you registered it with XipWallet, such as `https://example.com`. */
  readonly origins: readonly string[];
  /** `development` checks sign-ins from XipWallet's development app; production by default. */
  readonly environment?: XipwalletEnvironment | undefined;
}

export interface XipwalletPlugin extends BetterAuthPlugin {
  id: 'xipwallet';
  $ERROR_CODES: typeof XIPWALLET_ERROR_CODES;
}

/**
 * XipWallet's sign-in, your Better Auth server's half: it makes each sign-in's nonce, checks
 * XipWallet's token, and finds or makes the person's user by their wallet's address.
 */
export function xipwallet({
  origins,
  environment = 'production',
}: XipwalletOptions): XipwalletPlugin {
  const issuer = ISSUERS[environment];
  const checkToken = signInTokenChecker({ issuer, audiences: origins });
  return {
    id: 'xipwallet',
    endpoints: {
      xipwalletNonce: createAuthEndpoint(
        NONCE_PATH,
        { method: 'POST', body: z.strictObject({}).optional() },
        async (ctx) => {
          const nonce = generateRandomString(settings.nonce.length, 'a-z', 'A-Z', '0-9');
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: `${NONCE_PREFIX}${nonce}`,
            value: nonce,
            expiresAt: new Date(
              Date.now() + settings.nonce.lifetimeSeconds * MILLISECONDS_PER_SECOND,
            ),
          });
          return ctx.json({ nonce });
        },
      ),
      xipwalletVerify: createAuthEndpoint(
        VERIFY_PATH,
        { method: 'POST', body: z.strictObject({ token: z.string().min(1) }) },
        async (ctx) => {
          const check = await checkToken(ctx.body.token);
          if (check.kind === 'unread') {
            ctx.context.logger.error(`XipWallet's key set couldn't be read: ${check.failure}`);
            throw APIError.from('BAD_GATEWAY', XIPWALLET_ERROR_CODES.SIGN_IN_FAILED);
          }
          if (check.kind === 'invalid') {
            throw APIError.from('UNAUTHORIZED', XIPWALLET_ERROR_CODES.INVALID_SIGN_IN_TOKEN);
          }
          const taken = await ctx.context.internalAdapter.consumeVerificationValue(
            `${NONCE_PREFIX}${check.nonce}`,
          );
          if (taken === null) {
            throw APIError.from('UNAUTHORIZED', XIPWALLET_ERROR_CODES.INVALID_NONCE);
          }
          const user = await userOf(ctx.context, check.address);
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ token: session.token, user: { id: user.id, address: check.address } });
        },
      ),
    },
    rateLimit: [
      {
        pathMatcher: (path) => path === NONCE_PATH || path === VERIFY_PATH,
        window: settings.rateLimit.windowSeconds,
        max: settings.rateLimit.max,
      },
    ],
    $ERROR_CODES: XIPWALLET_ERROR_CODES,
  };
}

/**
 * The person's user, by their wallet's account: found; or, where there is none, made with the
 * account in one transaction, through Better Auth's own `createUser`, so a site's `validateUserInfo`
 * sees it. An account whose user is gone is refused, as Better Auth's own social sign-in refuses one.
 */
async function userOf(context: AuthContext, address: string): Promise<User> {
  const owner = await context.internalAdapter.findAccountOwnerByKey({
    providerId: PROVIDER_ID,
    accountId: address,
  });
  if (owner?.kind === 'owned') return owner.user;
  if (owner?.kind === 'orphaned') {
    context.logger.error(
      'A XipWallet account references a missing user. Repair the account before it signs in again.',
    );
    throw APIError.from('INTERNAL_SERVER_ERROR', XIPWALLET_ERROR_CODES.SIGN_IN_FAILED);
  }
  return runWithTransaction(context.adapter, async () => {
    const user = await context.internalAdapter.createUser(
      {
        name: address,
        email: createPlaceholderEmail({ identifier: address, namespace: PROVIDER_ID }),
        emailVerified: false,
      },
      { method: PROVIDER_ID },
    );
    await context.internalAdapter.createAccount({
      userId: user.id,
      providerId: PROVIDER_ID,
      accountId: address,
    });
    return user;
  });
}
