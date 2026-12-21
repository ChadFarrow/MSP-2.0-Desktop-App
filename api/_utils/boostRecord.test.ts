import { describe, it, expect } from 'vitest';
import {
  parseBoostPayload,
  resolveTrack,
  toDerived,
  isMspSplit,
  isHelipadTestBoost,
  hashListener,
  decodeEntities,
  isoWeekKey,
  recordKey,
  BOOSTBOX_CUTOVER
} from './boostRecord.js';

/**
 * A real v4vmusic auto-boost, with the listener's identity replaced.
 *
 * The genuine capture named a real person in `sender_name`, `sender_id` and inside
 * `message`. This repo is public, so committing it verbatim would republish a
 * stranger's boostagram. The structure is what the test needs; the identity is not.
 */
const V4VMUSIC_TLV = {
  action: 'auto',
  value_msat_total: 100000,
  app_name: 'v4vmusic-com',
  url: 'https://feed.homegrownhits.xyz/feed.xml',
  ts: 6838,
  time: '01:53:58',
  app_version: '0.16.9',
  speed: '1',
  sender_id: 'v4vmusic-com-anon-redacted',
  sender_name: 'listener',
  name: 'MSP 2.0',
  message: 'Auto boost from listener for "ACID" by Singles - Horseheads sent from v4vmusic.com',
  podcast: 'Homegrown Hits',
  episode: 'Homegrown Hits Episode 148',
  guid: 'ac746d09-7c3b-5bcd-b28a-f12d6456ca8f',
  episode_guid: 'homegrownhits-148',
  boost_link: 'https://v4vmusic.com/songs/cmt2i2f890e8ood0ij6re7bb0',
  boost_uuid: '00000000-0000-4000-8000-000000000001',
  uuid: '00000000-0000-4000-8000-000000000002'
};

/** The shape Helipad actually POSTs: `direction` plus a flattened BoostRecord. */
function webhookBody(tlv: object, outer: Record<string, unknown> = {}) {
  return {
    direction: 'incoming',
    index: 10695,
    time: 1756400000,
    value_msat: 1000,
    value_msat_total: 100000,
    action: 4,
    sender: 'listener',
    app: 'v4vmusic-com',
    message: (tlv as { message?: string }).message ?? '',
    podcast: 'Homegrown Hits',
    episode: 'Homegrown Hits Episode 148',
    tlv: JSON.stringify(tlv),
    remote_podcast: null,
    remote_episode: null,
    reply_sent: false,
    memo: '',
    payment_info: null,
    ...outer
  };
}

describe('parseBoostPayload', () => {
  it('parses the tlv string into an object', () => {
    const parsed = parseBoostPayload(webhookBody(V4VMUSIC_TLV));
    expect(parsed).not.toBeNull();
    expect(parsed!.tlv.boost_link).toBe('https://v4vmusic.com/songs/cmt2i2f890e8ood0ij6re7bb0');
    expect(parsed!.tlv.guid).toBe('ac746d09-7c3b-5bcd-b28a-f12d6456ca8f');
  });

  it('survives a tlv that is not valid JSON', () => {
    const parsed = parseBoostPayload(webhookBody(V4VMUSIC_TLV, { tlv: '{not json' }));
    expect(parsed).not.toBeNull();
    expect(parsed!.tlv).toEqual({});
  });

  it('survives a missing tlv entirely', () => {
    const parsed = parseBoostPayload(webhookBody(V4VMUSIC_TLV, { tlv: undefined }));
    expect(parsed).not.toBeNull();
    expect(parsed!.tlv).toEqual({});
  });

  it('rejects a payload with no usable index, since index is the dedup key', () => {
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV, { index: undefined }))).toBeNull();
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV, { index: 'abc' }))).toBeNull();
    expect(parseBoostPayload(null)).toBeNull();
    expect(parseBoostPayload('nope')).toBeNull();
  });

  it('reads action from the outer numeric field, not the tlv string', () => {
    // The two fields share a name and disagree on type. 4 is an automated boost.
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!.actionName).toBe('auto');
    expect(parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, action: 'boost' }, { action: 1 }))!.actionName)
      .toBe('stream');
  });

  it("maps every variant of Helipad's ActionType, not just the three its README lists", () => {
    // dbif::ActionType is Unknown=0, Stream=1, Boost=2, Invalid=3, Auto=4, Invoice=5.
    // 5 arrives on the /api/v1/streams list for a plain Lightning payment carrying no
    // podcast metadata, and was silently landing as 'unknown'.
    const expected = {
      0: 'unknown', 1: 'stream', 2: 'boost', 3: 'invalid', 4: 'auto', 5: 'invoice'
    };
    for (const [num, name] of Object.entries(expected)) {
      const parsed = parseBoostPayload(webhookBody({}, { action: Number(num), tlv: undefined }));
      expect(parsed!.actionName, `action ${num}`).toBe(name);
    }
  });

  it('falls back to the tlv action name when the outer number is unrecognized', () => {
    const parsed = parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, action: 'boost' }, { action: 99 }));
    expect(parsed!.actionName).toBe('boost');
  });

  it('defaults direction to incoming and honours an explicit outgoing', () => {
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!.direction).toBe('incoming');
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV, { direction: 'outgoing' }))!.direction)
      .toBe('outgoing');
  });
});

describe('isMspSplit', () => {
  it('reads a name that is not text as another recipient', () => {
    for (const name of [7, { a: 1 }, ['MSP 2.0'], true, null]) {
      expect(isMspSplit(parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, name }))!)).toBe(false);
    }
  });

  it('is true when the tlv recipient name is the MSP support recipient', () => {
    expect(isMspSplit(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!)).toBe(true);
  });

  it('is false for a boost paid to some other recipient on the same node', () => {
    const other = parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, name: 'Podcastindex.org' }))!;
    expect(isMspSplit(other)).toBe(false);
  });

  it('is false when the tlv carries no name at all', () => {
    const tlv = { ...V4VMUSIC_TLV } as Record<string, unknown>;
    delete tlv.name;
    expect(isMspSplit(parseBoostPayload(webhookBody(tlv))!)).toBe(false);
  });
});

/** Exactly what Helipad's test_trigger() sends, per its src/triggers.rs. */
const HELIPAD_TEST_BODY = {
  direction: 'incoming',
  index: 99999,
  time: 1756400000,
  value_msat: 100000,
  value_msat_total: 100000,
  action: 2,
  sender: 'Test Sender',
  app: 'Helipad',
  message: 'This is a test trigger message',
  podcast: 'Test Podcast',
  episode: 'Test Episode',
  tlv: JSON.stringify({
    action: 'boost',
    app_name: 'Helipad',
    app_version: '0.16.9',
    podcast: 'Test Podcast',
    episode: 'Test Episode',
    sender_name: 'Test Sender',
    message: 'This is a test trigger message',
    value_msat: 100000,
    value_msat_total: 100000
  })
};

describe('isHelipadTestBoost', () => {
  it('recognizes the synthetic boost the trigger Test button sends', () => {
    expect(isHelipadTestBoost(parseBoostPayload(HELIPAD_TEST_BODY)!)).toBe(true);
  });

  it('needs every marker, so a real boost that shares one of them is kept', () => {
    // index 99999 will eventually be a genuine invoice index on a busy node.
    const realBoostAt99999 = { ...HELIPAD_TEST_BODY, app: 'fountain', podcast: 'Homegrown Hits', message: 'great set' };
    expect(isHelipadTestBoost(parseBoostPayload(realBoostAt99999)!)).toBe(false);

    const sameTextDifferentIndex = { ...HELIPAD_TEST_BODY, index: 12345 };
    expect(isHelipadTestBoost(parseBoostPayload(sameTextDifferentIndex)!)).toBe(false);
  });
});

describe('decodeEntities', () => {
  it('decodes a character number, and leaves one that names no character as written', () => {
    expect(decodeEntities('&#x1F3B5; &#233;')).toBe('🎵 é');
    expect(decodeEntities('&#x110000; &#99999999999999999999; &#x10FFFF;')).toBe('&#x110000; &#99999999999999999999; \u{10FFFF}');
  });

  it("decodes the entities feed titles actually carry", () => {
    // Real data: an album called "Various &amp; Assorted" reached the chart with the
    // entity intact, showing the artist their own title misspelled.
    expect(decodeEntities("Various &amp; Assorted")).toBe("Various & Assorted");
    expect(decodeEntities("&quot;Quoted&quot;")).toBe('"Quoted"');
    expect(decodeEntities("Rock &lt;3 Roll")).toBe("Rock <3 Roll");
    expect(decodeEntities("Caf&#233;")).toBe("Café");
    expect(decodeEntities("Caf&#xe9;")).toBe("Café");
  });

  it("decodes the ampersand last, so a double-encoded entity is not decoded twice", () => {
    expect(decodeEntities("&amp;lt;")).toBe("&lt;");
  });

  it("leaves a title with no entities untouched", () => {
    expect(decodeEntities("Bakalator")).toBe("Bakalator");
  });
});

describe('isMspSplit tolerance', () => {
  it('accepts a name with stray whitespace or a different case', () => {
    // The boosting app copies this string out of the feed's value block. A trailing
    // space there would otherwise drop a genuine split out of the chart in silence.
    for (const name of ['MSP 2.0', ' MSP 2.0 ', 'msp 2.0', 'MSP 2.0\n']) {
      expect(isMspSplit(parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, name }))!)).toBe(true);
    }
  });

  it('still refuses a different recipient', () => {
    for (const name of ['MSP', 'MSP 3.0', 'Podcastindex.org', '']) {
      expect(isMspSplit(parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, name }))!)).toBe(false);
    }
  });
});

describe('hashListener', () => {
  const KEY = 'listener-hash-key-for-tests';

  it('returns nothing when the key is unset, so the field simply stays absent', () => {
    delete process.env.MSP_LISTENER_HASH_KEY;
    expect(hashListener('someone', 'Fountain')).toBeUndefined();
  });

  it('returns nothing when the payload named no sender', () => {
    process.env.MSP_LISTENER_HASH_KEY = KEY;
    expect(hashListener('', 'Fountain')).toBeUndefined();
  });

  it('is stable for one listener and different for another', () => {
    process.env.MSP_LISTENER_HASH_KEY = KEY;
    const a = hashListener('listener-one', 'Fountain');
    expect(a).toBe(hashListener('listener-one', 'Fountain'));
    expect(a).not.toBe(hashListener('listener-two', 'Fountain'));
    // Same person in two apps is two keys. Correct: their streams cannot interleave.
    expect(a).not.toBe(hashListener('listener-one', 'CurioCaster'));
  });

  it('reveals nothing about the sender it was built from', () => {
    process.env.MSP_LISTENER_HASH_KEY = KEY;
    const hash = hashListener('a-real-person', 'Fountain')!;
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(hash).not.toContain('a-real-person');
  });

  it('changes with the key, so a rotation cannot be reversed by guessing senders', () => {
    process.env.MSP_LISTENER_HASH_KEY = KEY;
    const before = hashListener('listener-one', 'Fountain');
    process.env.MSP_LISTENER_HASH_KEY = 'a-different-key';
    expect(hashListener('listener-one', 'Fountain')).not.toBe(before);
    delete process.env.MSP_LISTENER_HASH_KEY;
  });
});

describe('resolveTrack', () => {
  it('prefers the canonical remote guids and keys on them', () => {
    const parsed = parseBoostPayload(webhookBody(
      { ...V4VMUSIC_TLV, remote_feed_guid: 'b8b6971e-403e-568f-a4e6-7aa2b45e50d4', remote_item_guid: '72a3b402-8491-4cd9-823e-a621fd81b86f' },
      { remote_podcast: 'Some Artist', remote_episode: 'Some Song' }
    ))!;
    const track = resolveTrack(parsed);
    expect(track.trackSource).toBe('remote-guid');
    expect(track.trackKey).toBe('guid:b8b6971e-403e-568f-a4e6-7aa2b45e50d4:72a3b402-8491-4cd9-823e-a621fd81b86f');
    expect(track.trackTitle).toBe('Some Song');
    expect(track.trackArtist).toBe('Some Artist');
  });

  it('falls back to Helipad-resolved remote titles when the guids are absent', () => {
    const parsed = parseBoostPayload(webhookBody(
      V4VMUSIC_TLV,
      { remote_podcast: 'Some Artist', remote_episode: 'Some Song' }
    ))!;
    const track = resolveTrack(parsed);
    expect(track.trackSource).toBe('remote-title');
    expect(track.trackKey).toBe('title:some artist|some song');
  });

  it('uses boost_link as a stable key and takes the title from the message', () => {
    const track = resolveTrack(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!);
    expect(track.trackSource).toBe('boost-link');
    expect(track.trackKey).toBe('link:https://v4vmusic.com/songs/cmt2i2f890e8ood0ij6re7bb0');
    expect(track.trackTitle).toBe('ACID');
    expect(track.trackArtist).toBe('Singles - Horseheads');
    expect(track.hasMessageTitle).toBe(true);
  });

  it('reports timesplit when only a playback position and a show guid survive', () => {
    const tlv = { ...V4VMUSIC_TLV } as Record<string, unknown>;
    delete tlv.boost_link;
    tlv.message = 'great show!';
    const track = resolveTrack(parseBoostPayload(webhookBody(tlv))!);
    expect(track.trackSource).toBe('timesplit');
    // Nothing identifies the track yet, so it must not invent a key.
    expect(track.trackKey).toBeUndefined();
    expect(track.hasMessageTitle).toBe(false);
  });

  it('falls back to the message when there is no playback position either', () => {
    const tlv = { ...V4VMUSIC_TLV } as Record<string, unknown>;
    delete tlv.boost_link;
    delete tlv.ts;
    const track = resolveTrack(parseBoostPayload(webhookBody(tlv))!);
    expect(track.trackSource).toBe('message');
    expect(track.trackTitle).toBe('ACID');
    expect(track.trackKey).toBe('title:singles horseheads|acid');
  });

  it('reports none when nothing identifies a track', () => {
    const track = resolveTrack(parseBoostPayload(webhookBody({ name: 'MSP 2.0' }, { message: 'thanks!' }))!);
    expect(track.trackSource).toBe('none');
    expect(track.trackKey).toBeUndefined();
  });

  it('reads a smart-quoted title and strips a trailing sent-from clause', () => {
    const tlv = { ...V4VMUSIC_TLV } as Record<string, unknown>;
    delete tlv.boost_link;
    delete tlv.ts;
    tlv.message = 'Auto boost from listener for “Don’t Stop” by The Band sent from example.com';
    const track = resolveTrack(parseBoostPayload(webhookBody(tlv))!);
    expect(track.trackTitle).toBe('Don’t Stop');
    expect(track.trackArtist).toBe('The Band');
  });
});

describe('toDerived', () => {
  it('carries the amounts, the show and the track, and drops every listener field', () => {
    const parsed = parseBoostPayload(webhookBody(V4VMUSIC_TLV))!;
    const derived = toDerived(parsed);

    expect(derived.index).toBe(10695);
    expect(derived.valueMsat).toBe(1000);
    expect(derived.valueMsatTotal).toBe(100000);
    expect(derived.app).toBe('v4vmusic-com');
    expect(derived.isMspSplit).toBe(true);
    expect(derived.showGuid).toBe('ac746d09-7c3b-5bcd-b28a-f12d6456ca8f');
    expect(derived.showUrl).toBe('https://feed.homegrownhits.xyz/feed.xml');
    expect(derived.playbackTs).toBe(6838);
    expect(derived.trackTitle).toBe('ACID');

    // The privacy boundary. Anything here can reach a public page later.
    const serialized = JSON.stringify(derived);
    expect(serialized).not.toContain('listener');
    expect(serialized).not.toContain('v4vmusic-com-anon-redacted');
    expect(serialized).not.toContain('Auto boost from');
    for (const banned of ['message', 'sender', 'senderName', 'senderId', 'replyAddress']) {
      expect(Object.keys(derived)).not.toContain(banned);
    }
  });
});

describe('a boost whose fields hold any JSON', () => {
  const FIELDS = [
    'action', 'app_name', 'app_version', 'name', 'podcast', 'episode', 'guid', 'episode_guid', 'feedId', 'url', 'ts',
    'value_msat', 'value_msat_total', 'message', 'sender_name', 'sender_id', 'reply_address', 'remote_feed_guid',
    'remote_item_guid', 'boost_link', 'boost_uuid', 'uuid'
  ];
  // An object with its own toString is the one JSON value that a template string throws on.
  const ODD: unknown[] = [{ toString: 0 }, { a: 1 }, ['x'], 7, 1e308, true, null, '', ' ', '\ud800', '&#x110000;'];

  it('is projected, whichever field is odd', () => {
    for (const odd of ODD) {
      for (const field of FIELDS) {
        const boost = parseBoostPayload(webhookBody({ ...V4VMUSIC_TLV, remote_feed_guid: 'f', remote_item_guid: 'i', [field]: odd }))!;
        expect(() => toDerived(boost), `${field}: ${JSON.stringify(odd)}`).not.toThrow();
      }
      const all = Object.fromEntries(FIELDS.map(field => [field, odd]));
      expect(() => toDerived(parseBoostPayload(webhookBody(all))!), `all: ${JSON.stringify(odd)}`).not.toThrow();
    }
  });

  it('goes to the next rung when the better one has no text', () => {
    const track = (tlv: object) => resolveTrack(parseBoostPayload(webhookBody(tlv))!);
    const link = V4VMUSIC_TLV.boost_link;
    expect(track({ ...V4VMUSIC_TLV, remote_feed_guid: { toString: 0 }, remote_item_guid: 'i' }).trackKey).toBe(`link:${link}`);
    expect(track({ ...V4VMUSIC_TLV, boost_link: { toString: 0 } }).trackSource).not.toBe('boost-link');
  });
});

describe('isoWeekKey', () => {
  it('buckets by ISO week', () => {
    // 2026-08-29 is a Saturday in ISO week 35.
    expect(isoWeekKey(Date.UTC(2026, 7, 29) / 1000)).toBe('2026-W35');
  });

  it('puts a Thursday-rule year boundary in the right year', () => {
    // 2027-01-01 is a Friday, so it belongs to ISO week 53 of 2026.
    expect(isoWeekKey(Date.UTC(2027, 0, 1) / 1000)).toBe('2026-W53');
  });

  it('zero-pads a single-digit week so the keys sort', () => {
    expect(isoWeekKey(Date.UTC(2026, 0, 8) / 1000)).toBe('2026-W02');
  });
});

const HASH = 'a'.repeat(64);

/** What msp-bot sends: no Helipad index, a payment hash instead, everything else in tlv. */
function botBody(overrides: Record<string, unknown> = {}) {
  return {
    source: 'boostbox',
    payment_hash: HASH,
    direction: 'incoming',
    time: BOOSTBOX_CUTOVER + 3600,
    value_msat: 1000,
    tlv: JSON.stringify(V4VMUSIC_TLV),
    ...overrides
  };
}

describe('parseBoostPayload for msp-bot records', () => {
  it('takes the payment hash as the key when there is no Helipad index', () => {
    const parsed = parseBoostPayload(botBody())!;
    expect(parsed.source).toBe('boostbox');
    expect(parsed.paymentHash).toBe(HASH);
    expect(parsed.app).toBe('v4vmusic-com');
    expect(parsed.actionName).toBe('auto');
    expect(parsed.valueMsatTotal).toBe(100000);
    expect(isMspSplit(parsed)).toBe(true);
  });

  it('skips a bot record whose payment hash is not 64 lowercase hex characters', () => {
    for (const bad of [undefined, '', 'A'.repeat(64), 'a'.repeat(63), '../' + 'a'.repeat(61)]) {
      expect(parseBoostPayload(botBody({ payment_hash: bad }))).toBeNull();
    }
  });

  it('marks a Helipad record as helipad', () => {
    expect(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!.source).toBe('helipad');
  });

  it('carries the source and payment hash into the derived record', () => {
    const derived = toDerived(parseBoostPayload(botBody())!);
    expect(derived.source).toBe('boostbox');
    expect(derived.paymentHash).toBe(HASH);
  });

  it('skips a bot record that claims to be outgoing', () => {
    expect(parseBoostPayload(botBody({ direction: 'outgoing' }))).toBeNull();
  });
});

describe('recordKey', () => {
  it('keys Helipad on its index and the bot on its payment hash, so they never collide', () => {
    expect(recordKey(parseBoostPayload(webhookBody(V4VMUSIC_TLV))!)).toBe('h:10695');
    expect(recordKey(parseBoostPayload(botBody())!)).toBe(`ph:${HASH}`);
  });

  it('treats a derived record written before sources existed as Helipad', () => {
    expect(recordKey({ index: 7 })).toBe('h:7');
  });
});
