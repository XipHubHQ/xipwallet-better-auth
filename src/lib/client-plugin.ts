import { XipWallet, XipWalletError, type XipWalletErrorCode } from '@xiphub/xipwallet-sdk';
import type { BetterAuthClientPlugin, ClientStore } from 'better-auth/client';
import type { XipwalletEnvironment } from './environment.js';
import { XIPWALLET_ERROR_CODES } from './error-codes.js';

/**
 * The page's half of XipWallet's sign-in for Better Auth (XIPWALLET-189), as the package's README
 * gives it: `authClient.signIn.xipwallet()` asks the site's server for a nonce and, in the same
 * moment, opens XipWallet's pop-up through the SDK with a promise of it, so the pop-up opens inside
 * the click; then it posts the pop-up's token to the server's verify route, and tells the session's
 * store of the sign-in. It answers Better Auth's `{ data, error }` and never throws: the SDK's
 * failures become the plugin's codes, and a nonce or a verify the server refused comes back as the
 * server gave it.
 */

const NONCE_PATH = '/xipwallet/nonce';
const VERIFY_PATH = '/xipwallet/verify';

export interface XipwalletClientOptions {
  /** `development` opens XipWallet's development app; production by default. */
  readonly environment?: XipwalletEnvironment | undefined;
}

export interface XipwalletSignIn {
  readonly token: string;
  readonly user: { readonly id: string; readonly address: string };
}

export interface XipwalletSignInError {
  readonly code?: string | undefined;
  readonly message?: string | undefined;
  readonly status: number;
  readonly statusText: string;
}

export type XipwalletSignInResponse =
  | { readonly data: XipwalletSignIn; readonly error: null }
  | { readonly data: null; readonly error: XipwalletSignInError };

export interface XipwalletActions {
  signIn: {
    /**
     * Opens XipWallet in a pop-up, where the person signs in with their passkey, then signs them in
     * to your site. Call it first in a click's handler, before any `await`.
     */
    xipwallet: () => Promise<XipwalletSignInResponse>;
  };
}

export interface XipwalletClientPlugin extends BetterAuthClientPlugin {
  id: 'xipwallet';
  getActions: (
    $fetch: Parameters<NonNullable<BetterAuthClientPlugin['getActions']>>[0],
    $store: ClientStore,
  ) => XipwalletActions;
  $ERROR_CODES: typeof XIPWALLET_ERROR_CODES;
}

/** A failure in Better Auth's shape, from one of the plugin's codes. */
function failureOf(
  { code, message }: { readonly code: string; readonly message: string },
  status: number,
  statusText: string,
): XipwalletSignInError {
  return { code, message, status, statusText };
}

const SIGN_IN_FAILED = failureOf(XIPWALLET_ERROR_CODES.SIGN_IN_FAILED, 502, 'BAD_GATEWAY');

/** Each of the SDK's codes as the plugin answers it; `unknown` never follows a sign-in. */
const SDK_FAILURES = {
  blocked: failureOf(XIPWALLET_ERROR_CODES.POPUP_BLOCKED, 400, 'BAD_REQUEST'),
  busy: failureOf(XIPWALLET_ERROR_CODES.POPUP_OPEN, 400, 'BAD_REQUEST'),
  declined: failureOf(XIPWALLET_ERROR_CODES.SIGN_IN_CLOSED, 400, 'BAD_REQUEST'),
  refused: failureOf(XIPWALLET_ERROR_CODES.SIGN_IN_REFUSED, 403, 'FORBIDDEN'),
  failed: SIGN_IN_FAILED,
  unknown: SIGN_IN_FAILED,
} satisfies Record<XipWalletErrorCode, XipwalletSignInError>;

/** The nonce the server didn't give, as the SDK's cause, so the page sees the server's own error. */
class NonceRefused extends Error {
  constructor(readonly failure: XipwalletSignInError) {
    super(failure.message ?? failure.statusText);
    this.name = 'NonceRefused';
  }
}

/** What a sign-in that didn't go answers: the server's error for its nonce, or the SDK's, mapped. */
function signInFailure(error: unknown): XipwalletSignInError {
  if (!(error instanceof XipWalletError)) return SIGN_IN_FAILED;
  if (error.cause instanceof NonceRefused) return error.cause.failure;
  return SDK_FAILURES[error.code];
}

/** XipWallet's sign-in, your page's half: `authClient.signIn.xipwallet()`. */
export function xipwalletClient({
  environment = 'production',
}: XipwalletClientOptions = {}): XipwalletClientPlugin {
  const xipWallet = new XipWallet({ environment });
  return {
    id: 'xipwallet',
    getActions: ($fetch, $store) => ({
      signIn: {
        xipwallet: async () => {
          const nonce = $fetch<{ nonce: string }, { code?: string; message?: string }>(NONCE_PATH, {
            method: 'POST',
            body: {},
            throw: false,
          }).then(
            ({ data, error }) => {
              if (data === null) throw new NonceRefused(error);
              return data.nonce;
            },
            () => {
              throw new NonceRefused(SIGN_IN_FAILED);
            },
          );
          let token: string;
          try {
            ({ token } = await xipWallet.signIn({ nonce }));
          } catch (error) {
            return { data: null, error: signInFailure(error) };
          }
          try {
            const verified = await $fetch<XipwalletSignIn, { code?: string; message?: string }>(
              VERIFY_PATH,
              { method: 'POST', body: { token }, throw: false },
            );
            if (verified.data !== null) $store.notify('$sessionSignal');
            return verified;
          } catch {
            return { data: null, error: SIGN_IN_FAILED };
          }
        },
      },
    }),
    $ERROR_CODES: XIPWALLET_ERROR_CODES,
  };
}
