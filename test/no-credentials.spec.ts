import { describe, expect, it } from 'vitest';
import { credentialShaped, strip } from './no-credentials.js';

describe('the environment every spec runs in', () => {
  it('holds no variable shaped like a credential or named for XipWallet', () => {
    expect(Object.keys(process.env).filter(credentialShaped)).toEqual([]);
  });

  it('loses a token and the XipWallet variables, and keeps the rest', () => {
    const env = {
      XIPWALLET_ORIGIN: 'stand-in',
      GITHUB_TOKEN: 'stand-in',
      PATH: '/usr/bin',
      HOME: '/home/someone',
    };

    expect(strip(env).sort()).toEqual(['GITHUB_TOKEN', 'XIPWALLET_ORIGIN']);
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/someone' });
  });
});
