/**
 * The token's check, against a key set the spec serves in `fetch`'s place from a key of its own, so
 * no test reaches XipWallet (TEST-008): a token XipWallet would sign holds, with its nonce and
 * address; one of another type, issuer or audience, expired or without an expiry, with a nonce or an
 * address out of shape, or under a key the set doesn't hold, fails; and a key set that can't be read,
 * its fetch failed or refused or its answer no key set, is told apart, by its failure's name.
 */
import { SignJWT, calculateJwkThumbprint, exportJWK, generateKeyPair, type JWK } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import settings from './plugin.json' with { type: 'json' };
import { signInTokenChecker } from './sign-in-token.js';

const ISSUER = settings.issuers.development;
const AUDIENCE = 'https://example.com';
const NONCE = 'Nonce0123456789abcdefABCDEF01234';
/** A wallet address, one of EIP-55's own examples. */
const ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;

interface Signer {
  readonly jwk: JWK;
  readonly privateKey: CryptoKey;
}

async function signerOf(): Promise<Signer> {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = await exportJWK(publicKey);
  return { jwk: { ...jwk, kid: await calculateJwkThumbprint(jwk) }, privateKey };
}

interface TokenParts {
  readonly typ?: string;
  readonly issuer?: string;
  readonly audience?: string;
  /** Seconds since the epoch, or `null` for no expiry; five minutes ahead by default. */
  readonly expiresAt?: number | null;
  readonly claims?: Record<string, unknown>;
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
}

/** A token as XipWallet signs a sign-in's, but for the parts given. */
function tokenOf({ jwk, privateKey }: Signer, parts: TokenParts = {}): Promise<string> {
  const expiresAt =
    parts.expiresAt === undefined ? nowInSeconds() + 5 * SECONDS_PER_MINUTE : parts.expiresAt;
  const jwt = new SignJWT(parts.claims ?? { nonce: NONCE, address: ADDRESS })
    .setProtectedHeader({ alg: 'ES256', kid: jwk.kid, typ: parts.typ ?? settings.tokenType })
    .setIssuer(parts.issuer ?? ISSUER)
    .setAudience(parts.audience ?? AUDIENCE)
    .setIssuedAt();
  return (expiresAt === null ? jwt : jwt.setExpirationTime(expiresAt)).sign(privateKey);
}

/** Serves `body` in `fetch`'s place, as the key set's answer. */
function serve(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetch = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function checker(): ReturnType<typeof signInTokenChecker> {
  return signInTokenChecker({ issuer: ISSUER, audiences: [AUDIENCE] });
}

describe("a sign-in token's check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("holds a token XipWallet signed for one of the site's origins, with its nonce and address", async () => {
    const signer = await signerOf();
    const fetch = serve({ keys: [signer.jwk] });
    await expect(checker()(await tokenOf(signer))).resolves.toEqual({
      kind: 'valid',
      nonce: NONCE,
      address: ADDRESS,
    });
    expect(fetch).toHaveBeenCalledWith(`${ISSUER}${settings.keySetPath}`, expect.anything());
  });

  it.each<[string, TokenParts]>([
    ["another token's type", { typ: 'xipwallet-proof+jwt' }],
    ['another issuer', { issuer: 'https://example.org' }],
    ['another audience', { audience: 'https://example.net' }],
    ['an expiry passed', { expiresAt: nowInSeconds() - SECONDS_PER_MINUTE }],
    ['no expiry', { expiresAt: null }],
    ['a nonce out of shape', { claims: { nonce: 'Nonce-0123456789abcdef', address: ADDRESS } }],
    ['an address out of shape', { claims: { nonce: NONCE, address: '0x5aAeb6053F' } }],
  ])('fails a token with %s', async (name, parts) => {
    const signer = await signerOf();
    serve({ keys: [signer.jwk] });
    await expect(checker()(await tokenOf(signer, parts))).resolves.toEqual({ kind: 'invalid' });
  });

  it("fails a token under a key the key set doesn't hold", async () => {
    const signer = await signerOf();
    serve({ keys: [signer.jwk] });
    const forged = await tokenOf(await signerOf());
    await expect(checker()(forged)).resolves.toEqual({ kind: 'invalid' });
  });

  it('tells a key set whose fetch failed apart from a token that fails', async () => {
    const signer = await signerOf();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    await expect(checker()(await tokenOf(signer))).resolves.toEqual({
      kind: 'unread',
      failure: 'TypeError',
    });
  });

  it('tells a key set the issuer refused apart from a token that fails', async () => {
    const signer = await signerOf();
    serve({ keys: [signer.jwk] }, 503);
    await expect(checker()(await tokenOf(signer))).resolves.toEqual({
      kind: 'unread',
      failure: 'JOSEError',
    });
  });

  it('tells an answer that is no key set apart from a token that fails', async () => {
    const signer = await signerOf();
    serve({ keys: 'none' });
    await expect(checker()(await tokenOf(signer))).resolves.toEqual({
      kind: 'unread',
      failure: 'JWKSInvalid',
    });
  });
});
