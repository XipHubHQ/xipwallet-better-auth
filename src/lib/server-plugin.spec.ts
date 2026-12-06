/**
 * The server's half as a Better Auth site runs it, on Better Auth's memory adapter, through the
 * site's own handler: each sign-in's nonce, made to XipWallet's rule and kept as a verification row;
 * the verify route's checks in order, the token first, so one that fails spends no nonce, then the
 * nonce once; the person's user made with their wallet's account, found again, or refused where the
 * account's user is gone; and a key set that couldn't be read, told apart in the site's log. The
 * token's own check is `sign-in-token.spec.ts`'s; here it is stubbed, so no test reaches XipWallet
 * (TEST-008).
 */
import { randomBytes } from 'node:crypto';
import { createPlaceholderEmail } from '@better-auth/core/utils/email';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { XIPWALLET_ERROR_CODES } from './error-codes.js';
import settings from './plugin.json' with { type: 'json' };
import { xipwallet } from './server-plugin.js';
import type { SignInTokenCheck } from './sign-in-token.js';

const { checkToken } = vi.hoisted(() => ({
  checkToken: vi.fn<(token: string) => Promise<SignInTokenCheck>>(),
}));
vi.mock('./sign-in-token.js', () => ({ signInTokenChecker: () => checkToken }));

const BASE_URL = 'http://localhost:3000';

/** Two wallet addresses, EIP-55's own examples. */
const ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const OTHER_ADDRESS = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';

const NonceAnswer = z.object({ nonce: z.string() });
const SignInAnswer = z.object({
  token: z.string(),
  user: z.object({ id: z.string(), address: z.string() }),
});
const ErrorAnswer = z.object({ code: z.string() });

type Store = Record<'user' | 'session' | 'account' | 'verification', Record<string, unknown>[]>;

interface Site {
  readonly db: Store;
  readonly log: ReturnType<typeof vi.fn>;
  readonly post: (path: string, body: unknown) => Promise<Response>;
}

/** A Better Auth site with the plugin, on a store of its own, its log kept. */
function siteOf(): Site {
  const db: Store = { user: [], session: [], account: [], verification: [] };
  const log = vi.fn();
  const auth = betterAuth({
    baseURL: BASE_URL,
    secret: randomBytes(32).toString('hex'),
    database: memoryAdapter(db),
    logger: { log },
    plugins: [xipwallet({ origins: ['https://example.com'] })],
  });
  const post = (path: string, body: unknown): Promise<Response> =>
    auth.handler(
      new Request(`${BASE_URL}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE_URL },
        body: JSON.stringify(body),
      }),
    );
  return { db, log, post };
}

async function nonceOf(site: Site): Promise<string> {
  const response = await site.post('/xipwallet/nonce', {});
  return NonceAnswer.parse(await response.json()).nonce;
}

/** A verify whose token, as the stub checks it, holds for `nonce` and `address`. */
async function signIn(site: Site, nonce: string, address = ADDRESS): Promise<Response> {
  checkToken.mockResolvedValueOnce({ kind: 'valid', nonce, address });
  return site.post('/xipwallet/verify', { token: 'a sign-in token' });
}

async function codeOf(response: Response): Promise<string> {
  return ErrorAnswer.parse(await response.json()).code;
}

describe("xipwallet, on a site's server", () => {
  beforeEach(() => {
    checkToken.mockReset();
  });

  it("makes each nonce of the plugin's length in letters and digits, as XipWallet's rule takes it", async () => {
    const site = siteOf();
    const nonces = await Promise.all(Array.from({ length: 20 }, () => nonceOf(site)));
    for (const nonce of nonces) {
      expect(nonce).toHaveLength(settings.nonce.length);
      expect(nonce).toMatch(/^[A-Za-z0-9]+$/);
      expect(nonce).toMatch(new RegExp(settings.nonce.pattern));
    }
    expect(site.db.verification).toHaveLength(nonces.length);
    expect(site.db.verification.map((row) => row['identifier'])).toEqual(
      expect.arrayContaining(nonces.map((nonce) => `xipwallet:${nonce}`)),
    );
  });

  it('checks the token before the nonce, so a token that fails spends none', async () => {
    const site = siteOf();
    const nonce = await nonceOf(site);
    checkToken.mockResolvedValueOnce({ kind: 'invalid' });
    const refused = await site.post('/xipwallet/verify', { token: 'a sign-in token' });
    expect(refused.status).toBe(401);
    expect(await codeOf(refused)).toBe(XIPWALLET_ERROR_CODES.INVALID_SIGN_IN_TOKEN.code);
    expect((await signIn(site, nonce)).status).toBe(200);
  });

  it('takes a nonce once', async () => {
    const site = siteOf();
    const nonce = await nonceOf(site);
    expect((await signIn(site, nonce)).status).toBe(200);
    const replayed = await signIn(site, nonce);
    expect(replayed.status).toBe(401);
    expect(await codeOf(replayed)).toBe(XIPWALLET_ERROR_CODES.INVALID_NONCE.code);
  });

  it('refuses a nonce the site never made', async () => {
    const site = siteOf();
    const refused = await signIn(site, 'A'.repeat(settings.nonce.length));
    expect(refused.status).toBe(401);
    expect(await codeOf(refused)).toBe(XIPWALLET_ERROR_CODES.INVALID_NONCE.code);
    expect(site.db.user).toEqual([]);
  });

  it("makes the person's user and their wallet's account on a first sign-in, and signs them in", async () => {
    const site = siteOf();
    const response = await signIn(site, await nonceOf(site));
    expect(response.status).toBe(200);
    const answer = SignInAnswer.parse(await response.json());
    expect(answer.user.address).toBe(ADDRESS);
    expect(site.db.user).toEqual([
      expect.objectContaining({
        id: answer.user.id,
        name: ADDRESS,
        email: createPlaceholderEmail({
          identifier: ADDRESS,
          namespace: 'xipwallet',
        }).toLowerCase(),
        emailVerified: false,
      }),
    ]);
    expect(site.db.account).toEqual([
      expect.objectContaining({
        userId: answer.user.id,
        providerId: 'xipwallet',
        accountId: ADDRESS,
      }),
    ]);
    expect(site.db.session).toEqual([
      expect.objectContaining({ token: answer.token, userId: answer.user.id }),
    ]);
    expect(response.headers.get('set-cookie')).toContain('better-auth.session_token=');
  });

  it('finds the same user each time the same wallet signs in, and a new one for another wallet', async () => {
    const site = siteOf();
    const first = SignInAnswer.parse(await (await signIn(site, await nonceOf(site))).json());
    const again = SignInAnswer.parse(await (await signIn(site, await nonceOf(site))).json());
    const other = SignInAnswer.parse(
      await (await signIn(site, await nonceOf(site), OTHER_ADDRESS)).json(),
    );
    expect(again.user.id).toBe(first.user.id);
    expect(other.user.id).not.toBe(first.user.id);
    expect(site.db.user).toHaveLength(2);
    expect(site.db.account).toHaveLength(2);
    expect(site.db.session).toHaveLength(3);
  });

  it("refuses an account whose user is gone, and says so in the site's log", async () => {
    const site = siteOf();
    site.db.account.push({
      id: 'an-orphaned-account',
      userId: 'a-user-that-is-gone',
      providerId: 'xipwallet',
      accountId: ADDRESS,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const refused = await signIn(site, await nonceOf(site));
    expect(refused.status).toBe(500);
    expect(await codeOf(refused)).toBe(XIPWALLET_ERROR_CODES.SIGN_IN_FAILED.code);
    expect(site.log).toHaveBeenCalledWith(
      'error',
      'A XipWallet account references a missing user. Repair the account before it signs in again.',
    );
    expect(site.db.session).toEqual([]);
  });

  it("answers that it didn't go where XipWallet's key set couldn't be read, naming the failure in the site's log", async () => {
    const site = siteOf();
    const nonce = await nonceOf(site);
    checkToken.mockResolvedValueOnce({ kind: 'unread', failure: 'JWKSTimeout' });
    const failed = await site.post('/xipwallet/verify', { token: 'a sign-in token' });
    expect(failed.status).toBe(502);
    expect(await codeOf(failed)).toBe(XIPWALLET_ERROR_CODES.SIGN_IN_FAILED.code);
    expect(site.log).toHaveBeenCalledWith(
      'error',
      "XipWallet's key set couldn't be read: JWKSTimeout",
    );
    expect((await signIn(site, nonce)).status).toBe(200);
  });
});
