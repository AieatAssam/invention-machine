import { describe, expect, it } from 'vitest';
import { deflateSync } from 'fflate';
import { SEED_CHALLENGES } from '../challenges/seed';
import { decodeChallengeFromFragment, encodeChallengeToFragment, FRAGMENT_PREFIX } from './index';
import { base64UrlToBytes, bytesToBase64Url } from './codec';
import { fixtureSpec } from './testkit';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const pack = (text: string) => FRAGMENT_PREFIX + bytesToBase64Url(deflateSync(new TextEncoder().encode(text)));

describe('share fragment codec', () => {
  it('round-trips seeds and is URL-safe', () => {
    for (const c of SEED_CHALLENGES) {
      const f = encodeChallengeToFragment(c);
      expect(f).toMatch(/^c1\.[A-Za-z0-9_-]+$/);
      const r = decodeChallengeFromFragment(f);
      expect(r.ok).toBe(true);
      expect(r.spec).toEqual(clone(c));
      expect(decodeChallengeFromFragment(`https://example.org/app/#${f}`).spec).toEqual(clone(c));
      expect(decodeChallengeFromFragment(`#c=${f}`).ok).toBe(true);
    }
  });
  it('base64url round-trips all lengths', () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      expect(Array.from(base64UrlToBytes(bytesToBase64Url(b))!)).toEqual(Array.from(b));
    }
    expect(base64UrlToBytes('ab+c')).toBeNull();
    expect(base64UrlToBytes('a')).toBeNull();
  });
  it('always validates on decode', () => {
    const bad = { ...clone(fixtureSpec()), difficulty: 42 };
    const r = decodeChallengeFromFragment(pack(JSON.stringify(bad)));
    expect(r.ok).toBe(false);
    expect(r.issues[0].path).toBe('$.difficulty');
    const poison = decodeChallengeFromFragment(pack('{"__proto__":{"polluted":1}}'));
    expect(poison.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('rejects malformed input with clear messages', () => {
    expect(decodeChallengeFromFragment('hello').issues[0].message).toMatch(/missing "c1\." prefix/);
    expect(decodeChallengeFromFragment('c9.abc').issues[0].message).toMatch(/version 9/);
    expect(decodeChallengeFromFragment('c1.***').issues[0].message).toMatch(/invalid characters/);
    expect(decodeChallengeFromFragment('c1.AAAA').ok).toBe(false);
    expect(decodeChallengeFromFragment('c1.').ok).toBe(false);
    expect(decodeChallengeFromFragment(pack('not json')).issues[0].message).toMatch(/valid JSON/);
    expect(decodeChallengeFromFragment(FRAGMENT_PREFIX + bytesToBase64Url(deflateSync(new Uint8Array([0xff, 0xfe, 0xfd])))).issues[0].message).toMatch(/UTF-8/);
    expect(decodeChallengeFromFragment(42 as unknown as string).ok).toBe(false);
    expect(decodeChallengeFromFragment('c1.' + 'A'.repeat(2_000_000)).issues[0].message).toMatch(/too long/);
  });
  it('zip-bomb guard: refuses streams that inflate beyond the cap, quickly', () => {
    const bomb = deflateSync(new Uint8Array(64 * 1024 * 1024), { level: 9 }); // 64 MiB of zeros
    const f = FRAGMENT_PREFIX + bytesToBase64Url(bomb);
    const t0 = performance.now();
    const r = decodeChallengeFromFragment(f);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(r.ok).toBe(false);
    expect(r.issues[0].message).toMatch(/size limit/);
  });
});
