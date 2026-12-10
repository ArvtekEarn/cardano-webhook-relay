// Cardano helpers: stake credential of an address (CIP-19) and CIP-14 asset fingerprints. No dependencies.
import { bech32Decode, bech32Encode } from './bech32.js';
import { blake2b } from './blake2b.js';

const hex = (b) => Buffer.from(b).toString('hex');

/**
 * Stake credential (hex, 28 bytes, prefixed with 'k' for key or 's' for script) of a bech32 address, or null.
 * Base addresses (types 0-3) carry it after the payment part; stake addresses (types 14/15) are it.
 * Pointer, enterprise and Byron addresses have none.
 */
export function stakeCredential(address) {
  if (typeof address !== 'string') return null;
  let bytes;
  try { ({ bytes } = bech32Decode(address)); } catch { return null; }
  if (bytes.length < 1) return null;
  const type = bytes[0] >> 4;
  if (type <= 3 && bytes.length === 57) {
    return ((type & 2) ? 's' : 'k') + hex(bytes.subarray(29, 57));
  }
  if ((type === 14 || type === 15) && bytes.length === 29) {
    return (type === 15 ? 's' : 'k') + hex(bytes.subarray(1, 29));
  }
  return null;
}

export const isStakeAddress = (s) => typeof s === 'string' && /^stake(_test)?1/.test(s);

/** True when `address` is `wanted`, or `wanted` is a stake address and `address` delegates to it. */
export function addressMatches(address, wanted) {
  if (address === wanted) return true;
  if (isStakeAddress(wanted)) {
    const a = stakeCredential(address);
    return a !== null && a === stakeCredential(wanted);
  }
  return false;
}

/** CIP-14 fingerprint from a Blockfrost unit (policy id hex + asset name hex). */
export function assetFingerprint(unit) {
  if (!unit || unit === 'lovelace') return null;
  const bytes = Buffer.from(unit, 'hex');
  return bech32Encode('asset', blake2b(bytes, 20));
}
