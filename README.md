# XipWallet for Better Auth

Signs a person in to your Better Auth site with XipWallet. Your page opens XipWallet in a pop-up,
where the person uses their passkey, and your server finds or makes their user by their wallet's
address. The session is Better Auth's own.

## Before you start

The pop-up answers only pages whose origin is registered as yours. Send us, through
[xipwallet.org/contact](https://xipwallet.org/contact) on For businesses:

- your site's name, as people know it;
- each origin your pages sign in from, such as `https://example.com`, for production and for
  development, where one may be `http://localhost` with its port.

## Install

```sh
npm install @xiphub/xipwallet-better-auth
```

It needs Better Auth 1.7.28 or a later 1.x release.

## Your server

```ts
import { betterAuth } from 'better-auth';
import { xipwallet } from '@xiphub/xipwallet-better-auth';

export const auth = betterAuth({
  // your database and other settings
  plugins: [xipwallet({ origins: ['https://example.com'] })],
});
```

| Option        | What it holds                                                                            |
| ------------- | ---------------------------------------------------------------------------------------- |
| `origins`     | Each origin your pages sign in from, as you registered it. Required.                     |
| `environment` | `'development'` checks sign-ins from XipWallet's development app. Production by default. |

The plugin adds no table. Each person's wallet is an account of their user: its `providerId` is
`xipwallet`, and its `accountId` is the wallet's address, as EIP-55 writes it. A new user's name is
that address, and their email is Better Auth's placeholder for a user with none,
`<address>@xipwallet.placeholder.invalid`, unverified.

## Your page

```ts
import { createAuthClient } from 'better-auth/client';
import { xipwalletClient } from '@xiphub/xipwallet-better-auth/client';

export const authClient = createAuthClient({
  plugins: [xipwalletClient()], // or xipwalletClient({ environment: 'development' })
});
```

Sign the person in from a click:

```ts
signInButton.addEventListener('click', async () => {
  const { data, error } = await authClient.signIn.xipwallet();
  if (error) {
    if (error.code !== 'SIGN_IN_CLOSED') showError(error.message);
    return;
  }
  // data.user.address is the person's wallet address
});
```

Call it first in a click's handler, before any `await`: the pop-up opens at once, and a browser
blocks one that opens later. The pop-up opens on app.xipwallet.org, or app.dev.xipwallet.org in
development; on a phone, as a tab of its own.

The person signs in to XipWallet, or signs up if they're new, with their passkey. They sign
nothing. Then your server signs them in to your site, and the same wallet always comes back to the
same user. `useSession()` and `getSession()` give the session, as for any sign-in.

Later, a user's wallet address is the `accountId` of their account whose `providerId` is
`xipwallet`, as `authClient.listAccounts()` gives it.

The page that opens the pop-up keeps its link to it only where it sends no
`Cross-Origin-Opener-Policy`, or `same-origin-allow-popups`, never `same-origin`.

## What your server checks

Your server makes a nonce for each sign-in at `POST /xipwallet/nonce`, under Better Auth's path, and
keeps it 15 minutes. The pop-up gives your page XipWallet's signed token, which holds that nonce and
the person's wallet address, and your page sends it to `POST /xipwallet/verify`. Your server checks
it against XipWallet's key set at `https://xipwallet.org/.well-known/jwks.json`, or
`https://dev.xipwallet.org/.well-known/jwks.json` in development: its signature; that it's a
sign-in's token from XipWallet, for one of your `origins` and not expired; and that its nonce is one
your server made and hasn't taken yet.

Each route takes 3 requests in 10 seconds from one address, as Better Auth's own sign-in routes do.

## When a sign-in doesn't go

`error.code` says why, and `error.message` says it in words your page may show:

| `code`                  | When                                                                                                    | `error.message`                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `POPUP_BLOCKED`         | The browser didn't open the pop-up. Call it before any `await` in a click's handler.                    | Your browser didn't open XipWallet. Try again.                          |
| `POPUP_OPEN`            | XipWallet's pop-up is already open, and it's brought forward.                                           | XipWallet is already open.                                              |
| `SIGN_IN_CLOSED`        | The person closed the pop-up before signing in.                                                         | You closed XipWallet before signing in.                                 |
| `SIGN_IN_REFUSED`       | XipWallet doesn't sign in for this page: its origin isn't registered.                                   | This site can't sign in with XipWallet.                                 |
| `INVALID_SIGN_IN_TOKEN` | The token isn't XipWallet's, isn't for one of your `origins`, or has expired. Check both options.       | That sign-in isn't from XipWallet, isn't for this site, or has expired. |
| `INVALID_NONCE`         | The token's nonce isn't one your server made, or it was already taken or has expired.                   | That sign-in was already used, or has expired.                          |
| `SIGN_IN_FAILED`        | The sign-in didn't go, for a reason neither yours nor the person's, such as XipWallet's key set unread. | That didn't go through.                                                 |

Better Auth's own errors, such as its rate limit's, come as Better Auth gives them.

## Naming XipWallet and XipID

Your pages may name XipWallet and XipID only where a person signs in, or makes or uses their
wallet, such as on the button that opens the pop-up. Never in a "powered by" line.
