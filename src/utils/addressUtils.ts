// Address type detection for Lightning payments

export type AddressType = 'lnaddress' | 'node';

/**
 * Detects whether an address is a Lightning address (user@domain) or a node pubkey
 */
export function detectAddressType(address: string): AddressType {
  return address.includes('@') ? 'lnaddress' : 'node';
}

/** A Nostr public key as an event carries it. A Lightning node's key is 66 characters, this one 64. */
export function isNostrKey(value: string): boolean {
  return /^[0-9a-f]{64}$/i.test(value);
}

/** A whole Lightning address, user@domain.tld: what a Nostr zap tag can carry and be read back from. */
export function isLightningAddress(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}
