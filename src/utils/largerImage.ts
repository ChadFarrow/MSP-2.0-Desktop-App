// A larger copy of a picture that the host resizes on request. Bandzoogle (an
// artist website host) serves pictures from images.zoogletools.com, and the
// address holds the size as base64 JSON:
//   …/photo.jpg/!!/b:<base64 of [["resize",660],["max"],["we"]]>/meta:….jpg
// The same address with a larger number is a larger picture, so an address
// copied from the artist's page can be brought up to what apps want.
import { ARTWORK_MIN_PX, ARTWORK_MAX_PX } from './artworkSize';

const HOST = 'images.zoogletools.com';
// The size step, and the ":" of its prefix, percent-encoded or not.
const SIZE_STEP_RE = /\/(b(?::|%3A))([^/?#]+)(?=\/)/i;

export interface LargerImage {
  url: string;
  /** Pixels the current address asks for. */
  from: number;
  /** Pixels the larger address asks for. */
  to: number;
}

/**
 * The address of a larger copy, or null when the picture is not on Bandzoogle, is
 * large enough, or its address is not one we understand. Nothing is loaded here:
 * check that the address works before offering it.
 *
 * A PNG gets the smallest size apps accept, not the largest: a photo saved as PNG
 * was 13 MB at 3000 px and 3.8 MB at 1400 px (Sara Jade's feed, Dec 2026).
 */
export function largerImage(rawUrl: string | undefined): LargerImage | null {
  // The address comes from someone's feed and this runs while the editor renders,
  // where a throw blanks the whole page: whatever goes wrong, there is no offer.
  try {
    return findLargerImage(rawUrl?.trim() ?? '');
  } catch {
    return null;
  }
}

/** Throws on an address it can't read. */
function findLargerImage(url: string): LargerImage | null {
  const { protocol, hostname } = new URL(url);
  if (!['https:', 'http:'].includes(protocol) || hostname.toLowerCase() !== HOST) return null;
  const match = SIZE_STEP_RE.exec(url);
  if (!match) return null;
  const [step, prefix, payload] = match;

  const steps: unknown = JSON.parse(atob(decodeURIComponent(payload)));
  if (!Array.isArray(steps)) return null;
  const resizes = steps.filter(s => Array.isArray(s) && s[0] === 'resize');
  if (resizes.length !== 1 || resizes[0].length !== 2) return null;

  // ["resize",660], or ["resize",[200,200]] for a square crop.
  const size: unknown = resizes[0][1];
  const pair = Array.isArray(size);
  const from: unknown = pair ? size[0] : size;
  if (pair && (size.length !== 2 || size[0] !== size[1])) return null;
  if (typeof from !== 'number' || !(from > 0) || from >= ARTWORK_MIN_PX) return null;

  const to = /\.png$/i.test(url.split(/[?#]/)[0]) ? ARTWORK_MIN_PX : ARTWORK_MAX_PX;
  const larger = steps.map(s => (s === resizes[0] ? ['resize', pair ? [to, to] : to] : s));
  // btoa() throws on a character above 255, which a JSON escape can produce.
  const encoded = btoa(JSON.stringify(larger));
  // Percent-encode it only if the address did.
  const written = `/${prefix}${payload.includes('%') ? encodeURIComponent(encoded) : encoded}`;
  return { url: url.replace(step, () => written), from, to };
}
