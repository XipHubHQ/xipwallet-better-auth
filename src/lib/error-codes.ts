import { defineErrorCodes } from '@better-auth/core/utils/error-codes';

/**
 * `INVALID_SIGN_IN_TOKEN`'s message, kept apart from its code: the kit's secret-literal rule
 * (ARCH-003) reads a name ending in "token" given a literal as a credential, and this code names a
 * sign-in's token, its value a message.
 */
const INVALID_SIGN_IN_TOKEN_MESSAGE =
  "That sign-in isn't from XipWallet, isn't for this site, or has expired.";

/** Each code a XipWallet sign-in fails with, and its message. */
export const XIPWALLET_ERROR_CODES = defineErrorCodes({
  POPUP_BLOCKED: "Your browser didn't open XipWallet. Try again.",
  POPUP_OPEN: 'XipWallet is already open.',
  SIGN_IN_CLOSED: 'You closed XipWallet before signing in.',
  SIGN_IN_REFUSED: "This site can't sign in with XipWallet.",
  INVALID_SIGN_IN_TOKEN: INVALID_SIGN_IN_TOKEN_MESSAGE,
  INVALID_NONCE: 'That sign-in was already used, or has expired.',
  SIGN_IN_FAILED: "That didn't go through.",
});
