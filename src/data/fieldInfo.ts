// MSP 2.0 - Field Info Tooltips
// Extracted from Demu RSS Template documentation

export const FIELD_INFO = {
  // Album Section
  title: "The name of your album.",
  author: "The artist or band name. This appears in the <itunes:author> tag.",
  artistNpub: "Nostr public key (npub1...) for the primary artist. Enables Nostr-based identity and discovery.",
  description: "A brief description of the album, band members, recording info, etc.",
  link: "The main website you want listeners to visit (usually a band website).",
  language: "The language the feed is written in. See rssboard.org/rss-language-codes for codes.",
  podcastGuid: "A Globally Unique ID used to identify your feed across platforms and services.",
  keywords: "Comma-separated keywords for search and discovery (e.g., rock, indie, guitar).",
  ownerName: "The feed owner's name. Used for podcast directory contact info.",
  ownerEmail: "The feed owner's email address. Used for podcast directory contact info.",
  explicit: "Mark if your content contains explicit language or themes.",
  listing: "Where this feed asks to be listed. \"Hidden from podcast directories\" adds <itunes:block>Yes</itunes:block>: Apple Podcasts and Podcast Index stop listing the feed, and services such as music apps decide by their own rules. \"Hidden everywhere\" also adds <podcast:block>yes</podcast:block>, which asks every Podcasting 2.0 service not to list it. A feed imported with rules for named services shows as Custom, and picking a choice replaces those rules. The feed stays online at its URL either way. Save/update your hosted feed after changing this for it to take effect.",
  op3: "Enable OP3 (Open Podcast Prefix Project) analytics. Adds a transparent prefix to track URLs for open, privacy-respecting download stats. Free, no signup required. Save/update your hosted feed after toggling for changes to take effect.",

  // Artwork
  imageUrl: "Direct link to your album art image. Best results: square (1:1 ratio), 3000×3000 px recommended (1400×1400 minimum, 3000×3000 maximum), JPG or PNG. Ensure the image's CORS policy allows all origins and headers.",
  imageTitle: "Title/alt text for the album artwork.",
  imageDescription: "Optional description of the artwork or album.",
  publisherLogoUrl: "Direct link to your publisher/label logo. Best results: square (1:1 ratio), 3000×3000 px recommended (1400×1400 minimum), JPG or PNG. Ensure the image's CORS policy allows all origins and headers.",

  // Location (podcast:location)
  location: "Where you are based or where you made this music, such as \"Essex, UK\" or your studio. Apps that support it can show the place, so listeners can find music from near them. The feed is public: for a home address, Find offers to use only the town.",
  locationSubject: "Optional. A place your music is about, such as a city, a landmark or a venue. Apps can show it apart from where you are based.",

  // Additional Images (podcast:image)
  podcastImages: "Optional extra artwork beyond your main cover, published as Podcasting 2.0 <podcast:image> tags. Lets apps show different art in different places — e.g. a wide background on Now Playing screens, a banner, or a social share card. Your cover art above is still the default; these are alternatives apps can choose from.",
  podcastImagePurpose: "Tells apps how to use this image (see each option's description in the dropdown). Auto-suggested from the image's shape — change it, or pick Custom to enter your own token(s).",
  podcastImageAlt: "Short description of the image for screen readers and for when the image can't load (accessibility). Recommended.",

  // Persons/Credits
  personName: "The person's name as it should appear in credits.",
  personHref: "Link to the person's website or social profile.",
  personImg: "Link to the person's profile picture.",
  personNpub: "Nostr public key (npub) for this person. Apps can use it to link to their Nostr profile.",
  personGroup: "Category: music (performers), writing (songwriters), production (producers/engineers).",
  personRole: "Roles from the Podcasting 2.0 taxonomy. The first role is Primary and shown by apps that only display one role. Add multiple roles per person as needed. Not set means the feed gives no group or role; apps then use Cast and Host.",

  // Value Block
  recipientName: "Name of the payment recipient.",
  recipientAddress: "Lightning node pubkey (66 hex chars) or Lightning address (user@wallet.com). Type is auto-detected.",
  recipientSplit: "Percentage of payment this recipient receives. Splits are totaled and divided proportionally (must be whole numbers).",
  recipientCustomKey: "The name of a custom record key to send along with the payment.",
  recipientCustomValue: "A custom value to pass along with the payment.",

  // Funding
  fundingUrl: "URL where listeners can support your podcast (e.g., Patreon, Ko-fi, your website).",
  fundingText: "Call-to-action text (max 128 characters). E.g., 'Support the show!' or 'Become a member!'",

  // Publisher Reference
  publisherGuid: "The GUID of the publisher feed (its <podcast:guid>). Apps use it to confirm that the release and the publisher name each other. MSP fills it in when Podcast Index has the feed, or when MSP can read the feed. If not, copy it from the publisher feed. Beta feature.",
  publisherUrl: "URL to your publisher feed. Links this release to the publisher's catalog.",
  publisherRole: 'What this publisher is to this release. Several roles can be on, for example Artist and Producer. For a role not in the list, type it and choose Add role. MSP writes them as rel on the publisher reference. The publisher feed should list this release with the same roles, so the two feeds agree: when both state roles and they differ, apps ignore the link. With none on, MSP writes nothing. rel is proposed in podcast-namespace PR #793. Beta feature.',
  otherPublishers: 'Other publisher feeds that also take part in this release, for example the label when the publisher above is the artist. Each one must list this release in its own feed for apps to confirm it. Several publishers are proposed in podcast-namespace PR #793; an app that reads only one publisher shows the first. Name each publisher once: one publisher with two roles keeps one entry. Beta feature.',

  // Publisher Feed
  catalogTitle: "The name of this catalog feed. A publisher can have multiple catalogs (e.g., 'Jazz Collection', 'New Releases 2024').",
  publisherName: "The artist, publisher, label, or entity name. This appears in the <itunes:author> tag.",

  // Tracks
  trackTitle: "The song title.",
  trackDescription: "Optional description or notes about the track.",
  trackDuration: "Total duration in HH:MM:SS format. Required for podcast apps.",
  trackPubDate: "Release date and time of this track. A new track gets the current time, so apps can show it as new; change it if the track came out on another day. Apps play the album by Track # (Episode), not by this date.",
  videoPubDate: "Publication date/time for this video. Filled in automatically and kept in order for you — podcast apps sort newest-first, so video 1 gets the newest date and the feed plays top to bottom. Only change this if a video has a real release date of its own; setting them out of order will play the videos out of order.",
  trackSeason: "Season number for grouping tracks (e.g., 1 for first album). Optional.",
  trackEpisode: "The track number, written as <podcast:episode>. Music apps play an album in this order, so tracks released on different days still play in album order. Defaults to the next free number.",
  videoEpisode: "The video's place in the list, written as <podcast:episode>. Typing a number moves the video there. Defaults to its position in the list.",
  enclosureUrl: "Direct link to the audio file. MP3 is preferred — smaller file size saves bandwidth for listeners. Other formats (flac, wav, m4a, aac, ogg, opus, aiff) are also supported. Ensure CORS policy allows access.",
  enclosureLength: "File size in bytes. Filled in automatically from the audio file when its host allows it; podcast apps use it to show download size.",
  trackArtUrl: "Optional track-specific artwork. If empty, album art is used.",
  transcriptUrl: "Link to a file with time-coded lyrics for display during playback, plus its format. SubRip (.srt) and WebVTT (.vtt) are the widely supported ones. Apps that don't support lyrics simply ignore it.",
  trackGuid: "The ID that apps use to recognize this track. MSP makes one for each new track. Editing a track never changes it. Once the track is published, keep it: with a new GUID, apps show the track as a new episode.",
  trackExplicit: "Mark if this specific track contains explicit content.",
  trackPinned: "Recommend this track as the first listen for someone new to your music. Written as <podcast:pinned>, a proposed Podcasting 2.0 tag — apps that don't support it yet simply ignore it, and the track order and dates are not changed.",
  overridePersons: "Enable to set different credits for this track than the album level. Track-level persons replace album-level.",
  overrideValue: "Enable to set different payment splits for this track. Used for featuring guest artists or different producers per track.",

  // Alternate Versions (podcast:alternateEnclosure)
  alternateEnclosures: "A second version of this track, e.g. a lossless FLAC, a smaller, lower-bitrate copy, or the song's music video. The main file stays the one every app plays; apps that support <podcast:alternateEnclosure> let listeners pick a version. MSP sets the type from the URL's extension and reads the file size from your host; you can change both. For a feed where the video is the main file every app plays, choose Video in the feed type menu at the top instead.",
  alternateEnclosureTitle: "The name apps show in their version picker, e.g. \"Lossless\", \"Low Data\" or \"Music Video\". 32 characters at most.",
  alternateEnclosureLength: "File size in bytes. MSP fills it in when your host reports it.",
  alternateEnclosureHeight: "The video's height in pixels, e.g. 1080 for 1080p. Apps use it to name and pick a resolution. MSP reads it from the video when you paste the URL; you can change it.",
};
