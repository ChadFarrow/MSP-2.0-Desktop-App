import { describe, it, expect } from 'vitest';
import { largerImage } from './largerImage';

const BASE = 'https://images.zoogletools.com/s:bzglfiles/u/1/abc/original/cover.jpg/!!/';
const META = 'meta%3AeyJzcmNCdWNrZXQiOiJiemdsZmlsZXMifQ%3D%3D';
const b64 = (steps: unknown) => btoa(JSON.stringify(steps));
const encodedUrl = (steps: unknown, ext = 'jpg') => `${BASE}b%3A${encodeURIComponent(b64(steps))}/${META}.${ext}`;
const plainUrl = (steps: unknown, ext = 'jpg') => `${BASE}b:${b64(steps)}/meta:abc==.${ext}`;

describe('largerImage', () => {
  it('asks for 3000 px in place of a small size, in the encoding the address uses', () => {
    expect(largerImage(encodedUrl([['resize', 660], ['max'], ['we']])))
      .toEqual({ url: encodedUrl([['resize', 3000], ['max'], ['we']]), from: 660, to: 3000 });
    expect(largerImage(plainUrl([['resize', 660], ['max'], ['we']])))
      .toEqual({ url: plainUrl([['resize', 3000], ['max'], ['we']]), from: 660, to: 3000 });
  });

  // Sara Jade's cover: 200 with a 3000×3000 JPEG on 2026-12-03.
  it('writes the address that Bandzoogle answered', () => {
    expect(largerImage(`${BASE}b%3AW1sicmVzaXplIiw2NjBdLFsibWF4Il0sWyJ3ZSJdXQ%3D%3D/${META}.jpg`)?.url)
      .toBe(`${BASE}b%3AW1sicmVzaXplIiwzMDAwXSxbIm1heCJdLFsid2UiXV0%3D/${META}.jpg`);
  });

  it('keeps a square crop, and asks for 1400 px of a PNG', () => {
    expect(largerImage(encodedUrl([['resize', [200, 200]], ['crop']], 'png')))
      .toEqual({ url: encodedUrl([['resize', [1400, 1400]], ['crop']], 'png'), from: 200, to: 1400 });
    expect(largerImage(encodedUrl([['resize', [200, 200]], ['crop']]))?.to).toBe(3000);
  });

  it('keeps a query, and spaces around the address do not matter', () => {
    const small = `${plainUrl([['resize', 660]])}?v=2`;
    expect(largerImage(` ${small} `)?.url).toBe(`${plainUrl([['resize', 3000]])}?v=2`);
  });

  it('offers nothing for its own answer, or for a picture that is large enough', () => {
    expect(largerImage(largerImage(encodedUrl([['resize', 660]]))!.url)).toBeNull();
    expect(largerImage(encodedUrl([['resize', [200, 200]], ['crop']], 'png'))).not.toBeNull();
    expect(largerImage(largerImage(encodedUrl([['resize', [200, 200]], ['crop']], 'png'))!.url)).toBeNull();
    expect(largerImage(encodedUrl([['resize', 1400]]))).toBeNull();
    expect(largerImage(encodedUrl([['resize', 1399]]))).not.toBeNull();
  });

  it.each([
    ['nothing', undefined],
    ['an empty field', ''],
    ['half an address', 'https://images.zoogletools.com'],
    ['not an address', 'b:abc/'],
    ['another host', encodedUrl([['resize', 660]]).replace('images.zoogletools.com', 'images.example.com')],
    ['a host that only ends the same', encodedUrl([['resize', 660]]).replace('images.', 'evil-images.')],
    ['no size step', `${BASE}${META}.jpg`],
    ['a step that is not base64', `${BASE}b:!!!/meta.jpg`],
    ['a step that is not JSON', `${BASE}b:${btoa('resize 660')}/meta.jpg`],
    ['a broken percent code', `${BASE}b%3A%E0%A4%A/meta.jpg`],
    ['JSON that is not a list', plainUrl({ resize: 660 })],
    ['no resize', plainUrl([['max']])],
    ['two resizes', plainUrl([['resize', 660], ['resize', 200]])],
    ['a resize that is not a number', plainUrl([['resize', '660']])],
    ['a resize of 0', plainUrl([['resize', 0]])],
    ['a crop that is not square', plainUrl([['resize', [600, 200]], ['crop']])],
    ['a crop with one side', plainUrl([['resize', [600]], ['crop']])],
    // Plain ASCII in the address, but not once parsed: btoa() refuses it. A throw
    // here blanks the editor, since this runs while it renders.
    ['a character base64 cannot hold', `${BASE}b:${btoa('[["resize",200],["\\u2603"]]')}/meta.jpg`],
    ['steps nested too deep to write back', `${BASE}b:${btoa(`[["resize",200],${'['.repeat(20000)}${']'.repeat(20000)}]`)}/meta.jpg`],
    ['an address that is not a web address', plainUrl([['resize', 660]]).replace('https:', 'javascript:')]
  ])('offers nothing for %s', (_name, url) => {
    expect(largerImage(url)).toBeNull();
  });
});
