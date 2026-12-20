# Host your MSP feed on Cloudflare R2

This guide puts an MSP album feed (the RSS file, the MP3s and the album art) in your own
Cloudflare R2 storage. You keep the files; MSP only builds the feed. Use it when you do not want
to use **Host on MSP**.

> **Test status (2026-12-10).** An agent tested the whole path with Wrangler on a real bucket and
> the `r2.dev` address: a two-track test album built by MSP's own feed generator, uploaded, read
> back, imported into MSP and played in Chrome. Every check passed (see "Test record" at the end).
> **Not tested:** the dashboard clicks themselves (steps 1 to 5 and 7 were done with the matching
> Wrangler commands; the dashboard names come from Cloudflare's docs), a custom domain, the
> Content-Type that a dashboard upload gives a `.xml` file, a podcast app (web or phone), and step 9
> (Podcast Index), which was not done on purpose. The W3C feed validator did read the feed.

## What you need

- A Cloudflare account (free to make at <https://dash.cloudflare.com/sign-up>).
- Your MP3 files and your album art (a square JPG or PNG, 1400 to 3000 pixels).
- About 30 minutes the first time.
- For a real release: a domain name on Cloudflare (see step 3). The free `r2.dev` address is for
  tests only.

## What it costs

From Cloudflare's pricing page (<https://developers.cloudflare.com/r2/pricing/>, read 2026-12-10).
Use the **Standard** storage class: the free tier does not apply to Infrequent Access.

| Each month | Free | After the free part |
| --- | --- | --- |
| Storage | 10 GB | $0.0185 per GB (new subscriptions from 2027-01-01; older ones pay $0.015 until 2027-03-15) |
| Uploads and changes (Class A) | 1 million | $4.50 per million |
| Downloads and plays (Class B) | 10 million | $0.36 per million |
| Data sent to listeners (egress) | Free, no limit | Free |

An album of 10 tracks at 128 kbps is about 50 to 100 MB, so a few albums stay inside the free 10 GB.
Cloudflare rounds up: 1.1 GB-month is billed as 2 GB-month once you are past the free part.

**Limits.** One file sent in a single upload can be up to 5 GiB; an MP3 is far smaller. The `r2.dev` test
address is rate-limited ("hundreds of requests/second", then `429 Too Many Requests`, and its
bandwidth can be slowed) and has no caching. Cloudflare says it is for development only
(<https://developers.cloudflare.com/r2/platform/limits/>).

## Step 1. Turn on R2

R2 is off on a new account. Turning it on is a checkout, and Cloudflare can ask for a card even
for the free tier.

1. Sign in at <https://dash.cloudflare.com>.
2. In the left menu, select **Storage & databases > R2 > Overview**
   (direct link: <https://dash.cloudflare.com/?to=/:account/r2/overview>).
3. Complete the checkout to add the R2 subscription.

## Step 2. Make a bucket

A bucket is one storage space. One bucket can hold all your albums: each album gets its own feed
file and its own folder (step 5).

1. On the **R2 object storage** page, select **Create bucket**.
2. Type a name: lowercase letters, numbers and hyphens only, 3 to 63 characters, no hyphen at the
   start or end. Example: `my-band-music`.
3. Leave the location on **Automatic**.
4. Keep the storage class on **Standard**.
5. Select **Create bucket**.

## Step 3. Give the bucket a public address

Podcast apps must read your files without a password. You have two choices.

**For a test: the `r2.dev` address.**

1. Open your bucket, then select **Settings**.
2. Under **Public Development URL**, select **Enable**.
3. Type `allow` and select **Allow**.
4. Copy the **Public Bucket URL**. It looks like `https://pub-<long code>.r2.dev`.

**For a real release: your own domain.** Do this before you send the feed to Podcast Index (step 9),
because an app keeps the address it first saw.

1. Your domain must be a site in the same Cloudflare account. If it is not, add it first (a full
   setup, or a partial CNAME setup).
2. Open your bucket, select **Settings**, then under **Custom Domains** select **Add**.
3. Type a subdomain, for example `music.example.com`, and select **Continue**.
4. Check the new DNS record and select **Connect Domain**.
5. Wait until the status changes from **Initializing** to **Active** (a few minutes).

With a custom domain Cloudflare caches MP3 and image files (2 hours by default) but not `.xml`
files, so a new feed shows at once and a replaced MP3 can show the old copy for up to 2 hours.
Give a changed MP3 a new file name instead of replacing it.

## Step 4. Let web apps read the files (CORS)

Web players, and MSP itself, read your files from another website. A CORS policy allows that. MSP
needs it to read the exact size of each MP3 when you paste its address.

1. Open your bucket, then select **Settings**.
2. Under **CORS Policy**, select **Add CORS policy**.
3. Select the **JSON** tab, delete what is there, and paste this:

   ```json
   [
     {
       "AllowedOrigins": ["*"],
       "AllowedMethods": ["GET", "HEAD"],
       "AllowedHeaders": ["range"],
       "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
       "MaxAgeSeconds": 86400
     }
   ]
   ```

4. Select **Save**.

This policy allows reading only. Nobody can upload or delete with it. `"*"` lets every website
read the files, which is what a public feed needs; the files are public in any case.

## Step 5. Upload your MP3s and art

1. Pick a short name for the album: lowercase, no spaces, for example `my-album`. It becomes part
   of every address, and you must not change it after release.
2. Name the files before you upload: lowercase, no spaces, for example `01-first-song.mp3`,
   `02-second-song.mp3`, `cover.jpg`. A space becomes `%20` in the address and some apps fail on it.
3. Open your bucket, select **Create folder**, and name the folder with the album name (`my-album`).
4. Open the folder and select **Upload**.
5. Drag the files in, or select **select from computer**.
6. Each file's address is your public address, the folder and the file name, for example
   `https://pub-<long code>.r2.dev/my-album/01-first-song.mp3`.
7. Open one MP3 address in a new browser tab. It must play.

A changed MP3 gets a new file name (for example `01-first-song-v2.mp3`): a cache or an app can keep
the old file at the old address.

## Step 6. Build the feed in MSP

1. Open <https://musicsideproject.com> and make your album as usual.
2. In **Album Artwork**, paste the art address into **Album Art URL**.
3. In each track, **paste** the MP3 address into **MP3 URL** (paste, do not type: the paste makes
   MSP read the file's duration and size).
4. Check that each track now shows a duration. MSP also reads the file's exact size, but only when
   step 4 (CORS) is right; otherwise it writes an estimate and you see no error. The last check in
   step 8 shows whether CORS is right.
5. Fill the rest (value splits, description, and so on) as usual. Fill the owner email too: the
   W3C feed validator reports an error when it is empty.

## Step 7. Download the feed and upload it

1. In MSP, select **Save**, then **Download XML**, then **Download**.
2. Rename the file to the album name plus `.xml`, for example `my-album.xml`.
3. Upload it to the top of the bucket, next to the album folder (not inside it).
4. Your feed address is your public address plus that file name, for example
   `https://pub-<long code>.r2.dev/my-album.xml`.

The bucket then looks like this, and a second album adds its own pair:

```
my-album.xml
my-album/01-first-song.mp3
my-album/02-second-song.mp3
my-album/cover.jpg
```

## Step 8. Check that it works

Do these checks before you tell anyone the address.

1. Open the feed address in a browser. You must see the XML, not an error page.
2. In MSP, select **Import**, then **From URL**, paste the feed address and import it. Your album
   must open with all tracks, the art and the splits.
3. Open each MP3 address. It must play, and you must be able to skip forward.

**Extra checks (Terminal).** Put your address in `B`:

```bash
B=https://pub-<long code>.r2.dev
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' "$B/my-album.xml"   # 200, text/xml or application/xml or application/rss+xml
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' "$B/my-album/cover.jpg"  # 200, image/jpeg
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' "$B/my-album/01-first-song.mp3"  # 200, audio/mpeg
curl -sS -r 0-99 -o /dev/null -D - "$B/my-album/01-first-song.mp3" | grep -i -E '^HTTP|content-range'  # 206 and bytes 0-99/<size>
curl -sS -I -H 'Origin: https://musicsideproject.com' "$B/my-album/01-first-song.mp3" | grep -i access-control-allow-origin  # *
```

## Step 9. Tell the apps (Podcast Index)

This makes the feed public in the podcast apps, and it cannot be undone. Do it only when the
feed address is final (your own domain, step 3).

1. In MSP, select **Save**, then **Submit to PodcastIndex**.
2. Paste the feed address and submit.

## Update the feed later

1. Change the album in MSP (import it with **Import > From URL** if you are on another computer).
2. Download the XML again and upload it over the old one. It must have the same name as the file in
   the bucket (`my-album.xml`). If you imported the feed from its address or its file, MSP proposes
   that name. If you did not, MSP makes a name from the title, so rename the file.
   Rename it too if your browser added a number (`my-album (1).xml`).
3. In MSP, use **Send Podping** so the apps fetch the new feed soon.

Never change the feed's address or the track GUIDs after release: apps treat a new GUID as a new
track.

## Delete everything

1. Open the bucket, select **Settings**, scroll to **Empty Bucket**, select **Empty** and confirm.
   This deletes every file for good.
2. In **Settings**, scroll to **Delete Bucket**, select **Delete** and confirm. This also removes
   the bucket's CORS policy and custom domains.

A deleted feed that is in Podcast Index stays listed there; the apps then show errors.

## For helpers: the same setup with Wrangler

These commands do steps 2 to 5 and 7 from a Terminal. Wrangler 4.x must be installed in the
project folder and signed in (`wrangler login`). Always pass `--remote`: without it, object
commands can write to local storage and upload nothing. Always pass `--content-type`.

```bash
BUCKET=my-band-music
wrangler r2 bucket create "$BUCKET"
wrangler r2 bucket dev-url enable "$BUCKET"          # prints the r2.dev address
wrangler r2 bucket cors set "$BUCKET" --file cors.json
wrangler r2 object put "$BUCKET/my-album/01-first-song.mp3" --file 01-first-song.mp3 --content-type audio/mpeg --remote
wrangler r2 object put "$BUCKET/my-album/cover.jpg" --file cover.jpg --content-type image/jpeg --remote
wrangler r2 object put "$BUCKET/my-album.xml" --file my-album.xml --content-type 'application/rss+xml; charset=utf-8' --remote
```

Wrangler's `cors.json` has a different shape from the dashboard JSON:

```json
{
  "rules": [
    {
      "allowed": { "origins": ["*"], "methods": ["GET", "HEAD"], "headers": ["range"] },
      "exposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
      "maxAgeSeconds": 86400
    }
  ]
}
```

To delete: `wrangler r2 object delete "$BUCKET/<file>" --remote` for each file, then
`wrangler r2 bucket delete "$BUCKET"`.

## Test record

2026-12-10, Wrangler 4.171.0, bucket `msp-test-r2-hosting` with its `r2.dev` address, the CORS
policy above (set with the Wrangler shape), files `feed.xml` (written by MSP's
`generateRssFeed()`, with a value block of three `lnaddress` recipients), `cover.png` and two
12-second MP3s.

| Check | Result |
| --- | --- |
| `GET feed.xml` | 200, `application/rss+xml; charset=utf-8`, well-formed (`xmllint`) |
| `GET cover.png` | 200, `image/png` |
| `GET track-01.mp3`, `track-02.mp3` | 200, `audio/mpeg` |
| `GET` with `Range: bytes=0-99` | 206, `Content-Range: bytes 0-99/193171`, `Accept-Ranges: bytes` |
| `GET` with `Origin:` the three MSP origins and an unknown player origin | 200, `Access-Control-Allow-Origin: *` |
| `HEAD` with `Origin: https://musicsideproject.com` | 200, `Content-Length: 193171`, `Access-Control-Allow-Origin: *` |
| Preflight `OPTIONS` asking for the `range` header | 204, `Allow-Headers: range`, `Allow-Methods: GET, HEAD` |
| Missing file / bucket root | 404 (the bucket does not list its files) |
| Upload with no `--content-type` | Wrangler guessed `application/xml` for `.xml` and `audio/mpeg` for `.mp3` |
| MSP (local dev server, Chrome): paste the MP3 address into **MP3 URL** | Duration `00:00:12` and size `193171` (the real size, read through CORS) filled in |
| MSP: **Import > From URL** with the feed address | 2 tracks, the art, both enclosures and all three splits came back |
| Chrome: play `track-02.mp3`, seek to 8 s | Played on from 8 s (`readyState` 4), so seeking works |
| Chrome: `fetch()` of the feed from another origin | 200, the full feed, readable by the page |
| An MP3 in a folder (`my-album/01-first-song.mp3`) | 200, `audio/mpeg`, 206 on a range; the folder address itself is 404 |
| W3C feed validator (<https://validator.w3.org/feed/>) on the feed address | Fetched and parsed it. 1 error, 1 warning, both about the feed's content, not the hosting: no `itunes:email` in `itunes:owner` (the test feed left the owner email empty) and no `atom:link rel="self"` (MSP does not write one yet) |

The test used flat names (`feed.xml`, `track-01.mp3`) at the top of the bucket; the folder layout
of steps 5 and 7 was tested with one file afterwards.

## Sources

- R2 get started: <https://developers.cloudflare.com/r2/get-started/>
- R2 pricing: <https://developers.cloudflare.com/r2/pricing/>
- R2 limits: <https://developers.cloudflare.com/r2/platform/limits/>
- Public buckets (r2.dev, custom domains): <https://developers.cloudflare.com/r2/buckets/public-buckets/>
- CORS: <https://developers.cloudflare.com/r2/buckets/cors/>
- Upload, delete objects and buckets: <https://developers.cloudflare.com/r2/objects/upload-objects/>,
  <https://developers.cloudflare.com/r2/buckets/delete-buckets/>
