import { describe, it, expect } from 'vitest';
import { createEmptyAlbum, createEmptyVideoAlbum, createEmptyTrack, PODCAST_IMAGE_PURPOSES, fillPersonalSplitDefault, rebalancePersonalForSupport, createSupportRecipients, isCommunitySupport, createEmptyAlternateEnclosure, PERSON_GROUPS, PERSON_ROLES, LEGACY_PERSON_GROUPS, migratePersonGroup, findPersonGroup, findPersonRole, personGroupSelect, personRoleSelect, firstPersonRole, createEmptyPersonRole } from './feed';
import type { ValueRecipient } from './feed';

const support = createSupportRecipients(); // MSP 1 + Podcast Index 1
const personal = (over: Partial<ValueRecipient> = {}): ValueRecipient =>
  ({ name: 'Artist', address: 'artist@getalby.com', split: 0, type: 'lnaddress', ...over });

describe('fillPersonalSplitDefault (Behavior 1: lnaddress → 98)', () => {
  it('sets a blank personal lnaddress split to 100 minus support (98)', () => {
    const recipients = [personal({ split: 0 }), ...support];
    const result = fillPersonalSplitDefault(recipients, 0);
    expect(result[0].split).toBe(98);
    expect(result.slice(1)).toEqual(support); // support untouched
  });

  it('does not overwrite a split the user already set', () => {
    const recipients = [personal({ split: 50 }), ...support];
    expect(fillPersonalSplitDefault(recipients, 0)[0].split).toBe(50);
  });

  it('leaves node-pubkey recipients alone (Lightning addresses only)', () => {
    const node = personal({ address: 'a'.repeat(66), type: 'node', split: 0 });
    const recipients = [node, ...support];
    expect(fillPersonalSplitDefault(recipients, 0)[0].split).toBe(0);
  });

  it('does nothing when the edited row is a support recipient', () => {
    const recipients = [personal({ split: 98 }), ...support];
    expect(fillPersonalSplitDefault(recipients, 1)).toEqual(recipients);
  });

  it('does not fill when there is more than one personal recipient', () => {
    const recipients = [personal({ split: 60 }), personal({ address: 'band@getalby.com', split: 0 }), ...support];
    expect(fillPersonalSplitDefault(recipients, 1)).toEqual(recipients);
  });

  it('clamps to 0 when support already exceeds 100', () => {
    const heavy: ValueRecipient[] = [{ name: 'MSP 2.0', address: 'chadf@getalby.com', split: 120, type: 'lnaddress' }];
    const recipients = [personal({ split: 0 }), ...heavy];
    expect(fillPersonalSplitDefault(recipients, 0)[0].split).toBe(0);
  });
});

describe('rebalancePersonalForSupport (Behavior 2: keep total at 100)', () => {
  it('shrinks the personal split when a support split is raised', () => {
    const recipients = [personal({ split: 98 }), { ...support[0], split: 3 }, support[1]];
    expect(rebalancePersonalForSupport(recipients)[0].split).toBe(96); // 100 - 3 - 1
  });

  it('grows the personal split back toward 100 as support shrinks', () => {
    const recipients = [personal({ split: 98 }), support[1]]; // only Podcast Index (1) remains
    expect(rebalancePersonalForSupport(recipients)[0].split).toBe(99);
  });

  it('gives the personal recipient 100 when all support is removed', () => {
    const recipients = [personal({ split: 98 })];
    expect(rebalancePersonalForSupport(recipients)[0].split).toBe(100);
  });

  it('leaves splits alone when there is more than one personal recipient', () => {
    const recipients = [personal({ split: 60 }), personal({ address: 'band@getalby.com', split: 38 }), ...support];
    expect(rebalancePersonalForSupport(recipients)).toEqual(recipients);
  });

  it('clamps the personal split to 0 when support exceeds 100', () => {
    const recipients = [personal({ split: 98 }), { ...support[0], split: 101 }, support[1]];
    expect(rebalancePersonalForSupport(recipients)[0].split).toBe(0);
  });
});

describe('podcastImages data model', () => {
  it('initializes podcastImages to an empty array on album, video album, and track', () => {
    expect(createEmptyAlbum().podcastImages).toEqual([]);
    expect(createEmptyVideoAlbum().podcastImages).toEqual([]);
    expect(createEmptyTrack(1).podcastImages).toEqual([]);
  });

  it('exposes the canvas purpose preset for Now Playing backgrounds', () => {
    expect(PODCAST_IMAGE_PURPOSES.map(p => p.value)).toContain('canvas');
    expect(PODCAST_IMAGE_PURPOSES.map(p => p.value)).toContain('artwork');
  });
});

describe('MSP 2.0 support address', () => {
  it('gives new feeds the address on the own domain', () => {
    const msp = createSupportRecipients().find(r => r.name === 'MSP 2.0');
    expect(msp?.address).toBe('chadf@musicsideproject.com');
  });

  it.each(['musicsideproject@getalby.com', 'chadf@getalby.com'])('still counts the %s MSP split that older feeds carry', (address) => {
    // Otherwise the editor lists it as the artist's own split and offers to add a second MSP split.
    const old: ValueRecipient = { name: 'MSP 2.0', address, split: 1, type: 'lnaddress' };
    expect(isCommunitySupport(old)).toBe(true);
  });

  it('a payee of a damaged draft is no support split, and does not stop the editor', () => {
    for (const damaged of [{ name: 5, address: 6 }, { name: 'MSP 2.0' }, {}]) expect(isCommunitySupport(damaged as never)).toBe(false);
  });

  it('does not count chadf@getalby.com under any other name', () => {
    const own: ValueRecipient = { name: 'Chad F', address: 'chadf@getalby.com', split: 50, type: 'lnaddress' };
    expect(isCommunitySupport(own)).toBe(false);
  });
});

describe('createEmptyAlternateEnclosure', () => {
  it('starts a new version as audio, since the editor offers audio versions only', () => {
    const enc = createEmptyAlternateEnclosure();
    expect(enc.type).toBe('audio/mpeg');
    expect(enc.sources).toEqual([{ uri: '' }]);
    expect(createEmptyAlternateEnclosure().id).not.toBe(enc.id);
  });
});

// The groups and roles of podcast-namespace taxonomy.json (commit d4036dc), as
// the file writes them. The spec compares both case-insensitively, and MSP
// writes them in lowercase. MSP wrote six groups in a hyphen form that is in no
// list ('creative-direction', 'misc') until 2026-12: a change here must still
// match this file.
const TAXONOMY: Record<string, string[]> = {
  'Creative Direction': ['Director', 'Assistant Director', 'Executive Producer', 'Senior Producer', 'Producer', 'Associate Producer', 'Development Producer', 'Creative Director'],
  'Cast': ['Host', 'Co-Host', 'Guest Host', 'Guest', 'Voice Actor', 'Narrator', 'Announcer', 'Reporter'],
  'Writing': ['Author', 'Editorial Director', 'Co-Writer', 'Writer', 'Songwriter', 'Guest Writer', 'Story Editor', 'Managing Editor', 'Script Editor', 'Script Coordinator', 'Researcher', 'Editor', 'Fact Checker', 'Translator', 'Transcriber', 'Logger'],
  'Audio Production': ['Studio Coordinator', 'Technical Director', 'Technical Manager', 'Audio Engineer', 'Remote Recording Engineer', 'Post Production Engineer'],
  'Audio Post-Production': ['Audio Editor', 'Sound Designer', 'Foley Artist', 'Composer', 'Theme Music', 'Music Production', 'Music Contributor'],
  'Administration': ['Production Coordinator', 'Booking Coordinator', 'Production Assistant', 'Content Manager', 'Marketing Manager', 'Sales Representative', 'Sales Manager'],
  'Visuals': ['Graphic Designer', 'Cover Art Designer'],
  'Community': ['Social Media Manager'],
  'Misc.': ['Consultant', 'Intern'],
  'Video Production': ['Camera Operator', 'Lighting Designer', 'Camera Grip', 'Assistant Camera'],
  'Video Post-Production': ['Editor', 'Assistant Editor'],
};

describe('person groups and roles (podcast:person taxonomy)', () => {
  it('writes each taxonomy group and its roles in lowercase, plus the custom music group', () => {
    const written = Object.fromEntries(PERSON_GROUPS.map(g => [g.value, PERSON_ROLES[g.value].map(r => r.value)]));
    const expected = Object.fromEntries(Object.entries(TAXONOMY).map(([group, roles]) => [group.toLowerCase(), roles.map(r => r.toLowerCase())]));
    const { music, ...taxonomyGroups } = written;
    expect(taxonomyGroups).toEqual(expected);
    expect(music).toContain('band');
  });

  it('labels each taxonomy group as taxonomy.json names it', () => {
    expect(PERSON_GROUPS.filter(g => g.value !== 'music').map(g => g.label)).toEqual(Object.keys(TAXONOMY));
  });

  it('gives every old hyphen group its taxonomy name, and leaves other text as written', () => {
    for (const [old, now] of Object.entries(LEGACY_PERSON_GROUPS)) {
      expect(migratePersonGroup(old)).toBe(now);
      expect(findPersonGroup(now)).toBe(now);
    }
    expect(migratePersonGroup(' Creative-Direction ')).toBe('creative direction');
    expect(migratePersonGroup('Cast')).toBe('Cast');
    expect(migratePersonGroup('band')).toBe('band');
    expect(migratePersonGroup('')).toBe('');
    expect(migratePersonGroup('constructor')).toBe('constructor');
  });

  it('finds a group and a role in any case', () => {
    expect(findPersonGroup('Creative Direction')).toBe('creative direction');
    expect(findPersonGroup(' CAST ')).toBe('cast');
    expect(findPersonGroup('band')).toBeUndefined();
    expect(findPersonGroup('')).toBeUndefined();
    expect(findPersonRole('Cast', 'Host')).toBe('host');
    expect(findPersonRole('Visuals', 'Cover Art Designer')).toBe('cover art designer');
    expect(findPersonRole('cast', 'composer')).toBeUndefined();
    expect(findPersonRole('cast', '')).toBeUndefined();
  });

  it('reads an unset group as cast, as the spec does', () => {
    expect(findPersonRole('', 'Guest')).toBe('guest');
    expect(personRoleSelect('', 'guest').options).toEqual(PERSON_ROLES.cast);
  });

  it('offers "Not set" only for an attribute the tag did not have', () => {
    const group = personGroupSelect('');
    expect(group.value).toBe('');
    expect(group.options[0]).toEqual({ value: '', label: 'Not set (Cast)' });
    expect(group.options.slice(1)).toEqual(PERSON_GROUPS);

    const role = personRoleSelect('music', '');
    expect(role.value).toBe('');
    expect(role.options[0]).toEqual({ value: '', label: 'Not set (Host)' });
    expect(role.options.slice(1)).toEqual(PERSON_ROLES.music);

    expect(personGroupSelect('music').options).toEqual(PERSON_GROUPS);
    expect(personRoleSelect('music', 'band').options).toEqual(PERSON_ROLES.music);
  });

  it('selects the known option for a value in another case', () => {
    expect(personGroupSelect('Cast')).toEqual({ value: 'cast', options: PERSON_GROUPS });
    expect(personRoleSelect('Cast', 'Host')).toEqual({ value: 'host', options: PERSON_ROLES.cast });
  });

  it('shows a value that is in no list as an option of its own', () => {
    const group = personGroupSelect('band');
    expect(group.value).toBe('band');
    expect(group.options.at(-1)).toEqual({ value: 'band', label: 'band (custom)' });
    const role = personRoleSelect('band', 'guitar');
    expect(role.value).toBe('guitar');
    expect(role.options).toEqual([...PERSON_ROLES.music, { value: 'guitar', label: 'guitar (custom)' }]);
  });

  it('gives a row the first role of the group the user picks, and no role for Not set', () => {
    expect(firstPersonRole('writing')).toBe('author');
    expect(firstPersonRole('Visuals')).toBe('graphic designer');
    expect(firstPersonRole('music')).toBe('band');
    expect(firstPersonRole('band')).toBe('band');
    expect(firstPersonRole('')).toBe('');
    expect(firstPersonRole(' ')).toBe('');
  });

  it('keeps music / band for a role the user adds', () => {
    expect(createEmptyPersonRole()).toEqual({ group: 'music', role: 'band' });
  });
});
