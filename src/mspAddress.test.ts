/**
 * MSP's own Lightning address stands in each new feed, so this site must answer for it. An app asks two
 * files, public/.well-known/lnurlp/<name> (an invoice) and public/.well-known/keysend/<name> (no invoice).
 * They are files because Vercel passes on nothing under /.well-known.
 */
import { describe, expect, it } from 'vitest';
import vercel from '../vercel.json?raw';
import lnurlp from '../public/.well-known/lnurlp/chadf?raw';
import keysend from '../public/.well-known/keysend/chadf?raw';
import { MSP_SUPPORT_RECIPIENT } from './types/feed';

describe("MSP's own Lightning address", () => {
  it('is the one that the two files answer for', () => {
    expect(MSP_SUPPORT_RECIPIENT.address).toBe('chadf@musicsideproject.com');
  });

  it('has the first answer of the server behind it, to the letter', () => {
    // The copy of what https://ln.candr.space/.well-known/lnurlp/msp says (ChadFarrow/chadf-server, test/address/test_app.py
    // holds the same text). A wallet refuses an invoice when `metadata` here differs by one letter.
    expect(JSON.parse(lnurlp)).toEqual({
      status: 'OK', tag: 'payRequest', callback: 'https://ln.candr.space/pay/msp', minSendable: 1000, maxSendable: 1000000000,
      metadata: '[["text/identifier", "chadf@musicsideproject.com"], ["text/plain", "Sats for Music Side Project"]]',
      commentAllowed: 255, allowsNostr: true,
      // The key that signs the receipt of a zap. Another one here, and no app counts the zap.
      nostrPubkey: '51c71385b36bd594803336689bff8575a0d88ae3f11e21d9ea3edcbed4768ba4'
    });
  });

  it('has the answer for a keysend with all four fields: Helipad takes no other', () => {
    // The public key of the node that gets the sats. Another key here sends them to somebody else.
    expect(JSON.parse(keysend)).toEqual({ status: 'OK', tag: 'keysend', pubkey: '032870511bfa0309bab3ca1832ead69eed848a4abddbc4d50e55bb2157f9525e51', customData: [] });
  });

  it('is served as JSON that a web page may read', () => {
    const rule = JSON.parse(vercel).headers.find((h: { source: string }) => h.source === '/.well-known/(lnurlp|keysend)/chadf');
    expect(Object.fromEntries(rule.headers.map((h: { key: string; value: string }) => [h.key, h.value]))).toEqual({
      'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=0, must-revalidate'
    });
  });
});
