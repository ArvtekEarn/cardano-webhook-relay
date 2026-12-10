import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { blake2b } from '../src/blake2b.js';
import { stakeCredential, addressMatches, assetFingerprint } from '../src/cardano.js';
import { bech32Decode, bech32Encode } from '../src/bech32.js';

test('blake2b-512 equals node crypto', () => {
  for (const len of [0, 1, 64, 127, 128, 129, 300]) {
    const data = Buffer.alloc(len, 7);
    assert.equal(Buffer.from(blake2b(data, 64)).toString('hex'), createHash('blake2b512').update(data).digest('hex'), `len ${len}`);
  }
});

test('blake2b-256 of empty input (known vector)', () => {
  assert.equal(Buffer.from(blake2b(Buffer.alloc(0), 32)).toString('hex'),
    '0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8');
});

test('CIP-14 fingerprint test vectors', () => {
  const v = [
    ['7eae28af2208be856f7a119668ae52a49b73725e326dc16579dcc373', '', 'asset1rjklcrnsdzqp65wjgrg55sy9723kw09mlgvlc3'],
    ['7eae28af2208be856f7a119668ae52a49b73725e326dc16579dcc373', '504154415445', 'asset13n25uv0yaf5kus35fm2k86cqy60z58d9xmde92'],
    ['1e349c9bdea19fd6c147626a5260bc44b71635f398b67c59881df209', '504154415445', 'asset1hv4p5tv2a837mzqrst04d0dcptdjmluqvdx9k3'],
  ];
  for (const [policy, name, fp] of v) assert.equal(assetFingerprint(policy + name), fp);
  assert.equal(assetFingerprint('lovelace'), null);
});

// CIP-19 test vectors (mainnet)
const T0 = 'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x';
const T1 = 'addr1z8phkx6acpnf78fuvxn0mkew3l0fd058hzquvz7w36x4gten0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgs9yc0hh';
const T2 = 'addr1yx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerkr0vd4msrxnuwnccdxlhdjar77j6lg0wypcc9uar5d2shs2z78ve';
const T6 = 'addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8';
const S14 = 'stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw';
const S15 = 'stake178phkx6acpnf78fuvxn0mkew3l0fd058hzquvz7w36x4gtcccycj5';

test('bech32 round trip on CIP-19 addresses', () => {
  for (const a of [T0, T1, T2, T6, S14, S15]) {
    const { hrp, bytes } = bech32Decode(a);
    assert.equal(bech32Encode(hrp, bytes), a);
  }
  assert.throws(() => bech32Decode(T0.slice(0, -1) + 'q'));
});

test('stake credential of base and stake addresses', () => {
  assert.equal(stakeCredential(T0), stakeCredential(S14));
  assert.equal(stakeCredential(T1), stakeCredential(S14));
  assert.equal(stakeCredential(T2), stakeCredential(S15));
  assert.equal(stakeCredential(T6), null);
  assert.equal(stakeCredential('not-an-address'), null);
  assert.match(stakeCredential(S14), /^k[0-9a-f]{56}$/);
  assert.match(stakeCredential(S15), /^s[0-9a-f]{56}$/);
});

test('addressMatches: exact, by stake address, never for enterprise', () => {
  assert.ok(addressMatches(T0, T0));
  assert.ok(addressMatches(T0, S14));
  assert.ok(addressMatches(T1, S14));
  assert.ok(!addressMatches(T2, S14));
  assert.ok(!addressMatches(T6, S14));
  assert.ok(!addressMatches(T0, T1));
});
