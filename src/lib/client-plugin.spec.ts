/**
 * The page's half in Better Auth's own client, whose fetch the spec answers in the site's place, and
 * with the SDK's pop-up stubbed, so no test opens a window or reaches XipWallet (TEST-008):
 * `signIn.xipwallet()` opens the pop-up with a promise of the server's nonce, posts the pop-up's
 * token to the verify route and tells the session's store; each of the SDK's failures becomes the
 * plugin's code; and a nonce or a verify the server refused comes back as the server gave it.
 */
import { XipWalletError, type XipWalletErrorCode } from '@xiphub/xipwallet-sdk';
import { createAuthClient } from 'better-auth/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { xipwalletClient } from './client-plugin.js';
import { XIPWALLET_ERROR_CODES } from './error-codes.js';

const { signIn } = vi.hoisted(() => ({
  signIn: vi.fn<(options: { nonce: PromiseLike<string> | string }) => Promise<unknown>>(),
}));
vi.mock('@xiphub/xipwallet-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xiphub/xipwallet-sdk')>()),
  XipWallet: class {
    readonly signIn = signIn;
  },
}));

const BASE_URL = 'http://localhost:3000';
const NONCE = 'Nonce0123456789abcdefABCDEF01234';
/** A wallet address, one of EIP-55's own examples. */
const ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SIGNED_IN = { token: 'a session token', user: { id: 'a-user', address: ADDRESS } };

/** The site's answers, by the route a request reaches. */
type Answers = Partial<Record<'nonce' | 'verify', Response>>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Better Auth's client with the plugin, its fetch answered from `answers`, its requests kept. */
function clientOf(answers: Answers) {
  const requests: Request[] = [];
  const client = createAuthClient({
    baseURL: BASE_URL,
    plugins: [xipwalletClient()],
    fetchOptions: {
      customFetchImpl: (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        const route = new URL(request.url).pathname.replace('/api/auth/xipwallet/', '');
        const answer = route === 'nonce' || route === 'verify' ? answers[route] : undefined;
        return Promise.resolve(answer ?? json({ code: 'NOT_FOUND' }, 404));
      },
    },
  });
  return { client, requests };
}

/**
 * The session's signal as it stands, which the plugin flips through the store Better Auth gives its
 * actions, telling the session of a sign-in. The client hands the signal back as it is, and the store
 * wrapped, with no `notify` a spy can find.
 */
function sessionSignalOf(client: ReturnType<typeof clientOf>['client']): boolean {
  const signal: unknown = client.$store.atoms['$sessionSignal']?.get();
  if (typeof signal !== 'boolean')
    throw new TypeError("The client's store holds no session signal.");
  return signal;
}

/** The SDK's pop-up, as it settles once the nonce is in: with a token, or with `code`. */
function popUpSettles(outcome: { readonly token: string } | XipWalletErrorCode): void {
  signIn.mockImplementation(({ nonce }) =>
    Promise.resolve(nonce).then(
      (value) => {
        expect(value).toBe(NONCE);
        if (typeof outcome === 'string') throw new XipWalletError(outcome);
        return { address: ADDRESS, token: outcome.token };
      },
      (cause: unknown) => {
        throw new XipWalletError('refused', { cause });
      },
    ),
  );
}

describe("xipwalletClient, on a site's page", () => {
  beforeEach(() => {
    signIn.mockReset();
  });

  it("signs the person in with the pop-up's token, and tells the session's store", async () => {
    popUpSettles({ token: 'a sign-in token' });
    const { client, requests } = clientOf({
      nonce: json({ nonce: NONCE }),
      verify: json(SIGNED_IN),
    });
    const signal = sessionSignalOf(client);
    await expect(client.signIn.xipwallet()).resolves.toEqual({ data: SIGNED_IN, error: null });
    expect(signIn).toHaveBeenCalledTimes(1);
    const verify = requests.find(({ url }) => url.endsWith('/xipwallet/verify'));
    await expect(verify?.json()).resolves.toEqual({ token: 'a sign-in token' });
    expect(sessionSignalOf(client)).toBe(!signal);
  });

  it.each<[XipWalletErrorCode, { readonly code: string; readonly message: string }, number]>([
    ['blocked', XIPWALLET_ERROR_CODES.POPUP_BLOCKED, 400],
    ['busy', XIPWALLET_ERROR_CODES.POPUP_OPEN, 400],
    ['declined', XIPWALLET_ERROR_CODES.SIGN_IN_CLOSED, 400],
    ['refused', XIPWALLET_ERROR_CODES.SIGN_IN_REFUSED, 403],
    ['failed', XIPWALLET_ERROR_CODES.SIGN_IN_FAILED, 502],
    ['unknown', XIPWALLET_ERROR_CODES.SIGN_IN_FAILED, 502],
  ])("answers the SDK's %s as the plugin's code", async (sdkCode, { code, message }, status) => {
    popUpSettles(sdkCode);
    const { client, requests } = clientOf({ nonce: json({ nonce: NONCE }) });
    const { data, error } = await client.signIn.xipwallet();
    expect(data).toBeNull();
    expect(error).toMatchObject({ code, message, status });
    expect(requests.some(({ url }) => url.endsWith('/xipwallet/verify'))).toBe(false);
  });

  it('answers a nonce the server refused as the server gave it', async () => {
    popUpSettles({ token: 'a sign-in token' });
    const { client } = clientOf({ nonce: json({ message: 'Too many requests.' }, 429) });
    const { data, error } = await client.signIn.xipwallet();
    expect(data).toBeNull();
    expect(error).toMatchObject({ status: 429 });
  });

  it("answers a verify the server refused as the server gave it, and leaves the session's store be", async () => {
    popUpSettles({ token: 'a sign-in token' });
    const { client } = clientOf({
      nonce: json({ nonce: NONCE }),
      verify: json(XIPWALLET_ERROR_CODES.INVALID_NONCE, 401),
    });
    const signal = sessionSignalOf(client);
    const { data, error } = await client.signIn.xipwallet();
    expect(data).toBeNull();
    expect(error).toMatchObject({ code: XIPWALLET_ERROR_CODES.INVALID_NONCE.code, status: 401 });
    expect(sessionSignalOf(client)).toBe(signal);
  });
});
