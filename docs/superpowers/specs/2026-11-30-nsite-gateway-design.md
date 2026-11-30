# MSP nsite gateway — design

Date: 2026-11-30. Status: plan, plus a sandbox spike (see "Spike results"); nothing is deployed or bought. Every step that costs money, changes DNS or makes a GitHub repo waits for Chad's yes (see "Rollout and Chad's gates").

## Intent

Chad's words (2026-11-30): "could i make my own nsite gateway?" and "i want to do one for MSP for people that are using blossom servers for hosting". Asked what a musician who hosts on Blossom should get from it, he said that today MSP keeps the feed and hands out an MSP URL, and that the goal is to "remove me having to do that, like it could be more nostr-native … a static one that just points [at] the feed on blossom".

So the point is to take MSP (and Chad) out of the path of a feed. The feed is a file on the musician's own Blossom server, named by a Nostr event the musician signs. An nsite (NIP-5A) URL already works that way: the hostname carries the musician's pubkey and a site name, and any gateway that reads the kind 35128 event can serve the same file. An MSP gateway is one such gateway. It stores no feed and holds no key, so if it stops, the feed still exists on Nostr and Blossom and another gateway can serve it.

What it does not remove: the URL that Podcast Index and listeners' apps keep names the gateway's domain. The feed's *content* survives a dead gateway, but that URL does not. As long as one feed uses `*.nsite.musicsideproject.com`, Chad keeps the DNS name and keeps a gateway running behind it (on Railway or elsewhere — moving hosts means re-pointing the same name). A musician's own domain (a non-goal for now) is the only way to remove that last dependency.

## Decisions Chad made (2026-11-30)

1. **The feed URL uses an MSP gateway domain** — not a public gateway (nsite.lol, nsite.run) and not, for now, the musician's own domain.
2. **Approach A**: the standard `hzrd149/nsite-gateway`, unchanged, on Railway, behind a feed-only filter.
3. **Domain**: `*.nsite.musicsideproject.com`. No new domain is bought.
4. **The MSP save mode "Publish RSS feed to nsite" stays dev-only** (`showExperimental`). Chad tests the gateway with his own feeds first and decides on beta later.

## Goals

- A permanent, MSP-run NIP-5A gateway at `https://<base36 pubkey><site>.nsite.musicsideproject.com/feed.xml` that serves exactly the bytes the musician's kind 35128 manifest names, checked against their SHA-256.
- The same site name works on any other NIP-5A gateway by swapping the domain suffix (portability is the point).
- MSP's dev-only nsite save mode points at the new gateway and does not tell Podcast Index about a feed before the gateway can serve its new bytes.
- The gateway runs apart from MSP's Vercel project, so an MSP outage does not take the feeds down.

## Non-goals

- Serving full nsite websites (HTML, JS, images). The filter blocks them. Opening the gateway later is a separate decision.
- Taking the nsite save mode out of experimental. Chad decides later.
- Custom musician domains (CNAME). The upstream gateway supports them; MSP does not offer them yet.
- Hosting audio or images. Feeds can point at media anywhere (Blossom, phafe.com, …); the gateway serves the feed only.
- Changing the existing Blossom mode (kind 1063 + `/api/feed/{npub}/{guid}.xml`) or Host on MSP.

## Anti-goals (a failure even if it "works")

- `musicsideproject.com` subdomains serving anybody's web pages or scripts (phishing, malware, blocklisting of the MSP domain).
- A feed URL that breaks when the gateway image, the host or the domain setup changes. URLs go to Podcast Index and into listeners' apps and must last for years (compare `msp.podtards.com`, still alive only for its old feeds).
- Podcast Index or a podping fetching an old copy right after a publish.
- Running the gateway inside a home network, or a paid service or DNS change made without Chad's yes.

## Current state

- `src/utils/nsite.ts`: `publishToNsite()` uploads the RSS XML to the chosen Blossom server (`PUT /upload`, kind 24242 auth), then signs and publishes a kind 35128 manifest (`d` = site id, one `path` tag `/feed.xml` → hash, one `server` tag, `relay` tags) to `NSITE_RELAYS` = `DEFAULT_RELAYS` (`relay.damus.io`, `relay.primal.net`, `nos.lol`) + `wss://relay.nsite.lol`. It returns `buildNsiteUrl()` on `DEFAULT_GATEWAY = 'nsite.lol'` (`nsite.ts:19`). The site id defaults to the first 8 hex characters of the podcast GUID (`defaultSiteId()`), so a label is 50 + 8 = 58 characters, under the 63-character DNS limit.
- `src/components/modals/SaveModal.tsx` (`case 'nsite'`, about line 596): after a successful publish it calls `/api/pubnotify` at once with the nsite URL (unless Listing is hidden). The success copy says "This URL serves your feed through the nsite.lol gateway" (about line 1301). The mode is gated on `showExperimental` (lines 212, 995, 1872), which is `import.meta.env.DEV && stored` — so no production user can use it.
- The Blossom mode already gives a Blossom feed a stable MSP URL: `api/feed/[npub]/[guid].ts` reads the newest kind 1063 event and answers 302 to its `url` tag. That keeps MSP in the path, which is what Chad wants to move away from.
- `api/hosted/[feedId].ts` serves hosted feeds with `Content-Type: application/xml; charset=utf-8`, `Access-Control-Allow-Origin: *`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` (the CSP stops an `<?xml-stylesheet?>` from running script). The gateway copies these headers.
- `getFeedUrlError()` (`src/utils/urlValidation.ts`) checks only whitespace, apostrophes, special characters and non-ASCII, so a gateway URL passes it.
- DNS for `musicsideproject.com` is at Squarespace (nameservers `ns-cloud-a1..a4.googledomains.com`, checked 2026-11-30).
- `msp-podping-service` runs on Railway as one container: an upstream image with Caddy layered on, Caddy on Railway's `$PORT`, the app on `127.0.0.1`, `entrypoint.sh` supervising both with `wait -n`. Railway terminates TLS. This design follows that pattern.

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Standard `hzrd149/nsite-gateway` on Railway, Caddy filter in front (only `GET`/`HEAD` of `*.xml`) | Maintained upstream code (MIT; last commit 2026-11-30) that verifies each blob's SHA-256; separate from MSP's Vercel project; Railway does wildcard TLS; a small new repo and a small Railway bill | **Chosen** |
| B | Same, no filter (open gateway) | Anybody's website on an MSP subdomain; upstream has no pubkey allowlist and no rate limit | Rejected for now; A can become B later by removing the filter |
| C | MSP's own feed resolver in `api/` on Vercel, routed by Host | No new server or repo, MSP's tests and fetch guards; but feeds depend on MSP's Vercel project again, the resolver is ours to maintain, and a Vercel wildcard needs `_acme-challenge` delegated to Vercel's nameservers | Rejected |
| — | Public gateway only (keep `nsite.lol`) | Nothing to run, but every MSP feed depends on a host Chad does not control | Rejected by Chad |
| — | A home server | The gateway fetches URLs named in other people's events: inside a home network those reach other devices (upstream: the default Docker command gives "no private-network SSRF protection") | Rejected |
| — | VPS with the upstream Compose stack | OS upkeep; a wildcard certificate needs a custom Caddy build with a DNS module, and Squarespace has no DNS API, so it also needs an ACME delegation | Rejected |

## Design

### Shape

```
podcast app / Podcast Index
        │  GET https://<b36pubkey><site>.nsite.musicsideproject.com/feed.xml
        ▼
Railway (TLS, wildcard cert)  ──►  container, Railway project "msp-nsite-gateway"
                                     Caddy :$PORT   (feed-only filter, headers)
                                        │ reverse_proxy, Host preserved
                                        ▼
                                     nsite-gateway 127.0.0.1:3000 (Deno)
                                        │ reads kind 35128 / 10002 / 10063 from relays
                                        │ fetches blob from the manifest's server tag
                                        ▼ or the author's 10063 list, verifies SHA-256
                                     volume /data: KV cache, verified blobs, stats
```

### The gateway repo

The gateway config cannot live in MSP-2.0: that repo syncs to the Desktop fork and its `checks.sh`, lint and CI are for the web app. It is `ChadFarrow/msp-nsite-gateway`, **public** (my call: it holds no secrets — the gateway needs none — and upstream is MIT). Contents:

- `Dockerfile`: `FROM ghcr.io/hzrd149/nsite-gateway@sha256:<digest>` (pinned by digest, never `:master`), plus the static `caddy` binary copied from a pinned `caddy` image.
- `entrypoint.sh`: starts the gateway with `NSITE_HOST=127.0.0.1 NSITE_PORT=3000` and Caddy on `$PORT`; `wait -n` so either exit restarts the container (same as msp-podping-service).
- `Caddyfile`: the filter below.
- `README.md`: what it is, the env values, the update step, the DNS records, how to test.
- `.github/dependabot.yml` for Docker digests (my call; if Dependabot cannot follow a ghcr `:master` digest, the README's update step is the process).
- CI: build the image and run `tools/smoke.sh`. The repo has no `checks.sh`, so no review gate, for now.

The daily Gitea job mirrors the new repo with no extra step.

### The filter (Caddy)

The design draft (the tested file is named below the block):

```
{
	admin off
	auto_https off
}

:{$PORT} {
	# Railway health check. The gateway serves /health on its own root hosts.
	handle /health {
		reverse_proxy 127.0.0.1:3000 {
			header_up Host localhost
		}
	}

	@feed {
		method GET HEAD
		host *.nsite.musicsideproject.com
		path *.xml
	}
	handle @feed {
		reverse_proxy 127.0.0.1:3000 {
			header_down Content-Type "application/xml; charset=utf-8"
			header_down Content-Disposition "attachment"
			header_down X-Content-Type-Options "nosniff"
			header_down Content-Security-Policy "default-src 'none'; sandbox"
			header_down Access-Control-Allow-Origin "*"
		}
	}

	handle {
		respond "MSP nsite gateway: podcast feeds only" 404
	}
}
```

The tested version, with plain-text error bodies (and CORS on them) added, is the `Caddyfile` in `ChadFarrow/msp-nsite-gateway`. Caddy's `path` matcher is case-sensitive, so `/FEED.XML` gets the 404; MSP always writes `/feed.xml`.

- Only `GET`/`HEAD`, only hosts under the wildcard, only paths ending `.xml`. Everything else is a plain-text 404, so the gateway's own HTML pages (home, `/sites`, `/search`, `/status/…`) are never public.
- The forced type and CSP keep an XML file script-free in a browser: no script, no stylesheet, no subresource. Podcast apps and Podcast Index are not browsers and ignore these headers, and `Content-Disposition` too.
- `*.xml`, not only `/feed.xml` (my call): other NIP-5A tools may name their feed differently, and the CSP keeps any XML file script-free.
- **`Content-Disposition: attachment` by default (my call).** A browser renders an XML file whose root is XHTML or SVG as a page. The CSP blocks scripts, styles, images and forms, but plain text and links would still show, so without this header anybody could put a static "notice" with a link on an MSP subdomain — against the anti-goal. With it, a browser downloads the file instead of showing it. The cost: opening a gateway feed URL in a browser downloads `feed.xml` instead of showing the XML; nobody types these URLs, and podcast apps are unaffected. Stock Caddy cannot read response bodies, so an RSS-root check would need our own proxy or a custom build. For comparison, MSP's hosted feeds render inline on `musicsideproject.com` with the same CSP, and their upload check (`api/hosted/index.ts`, about line 105) only requires the body to start with `<?xml` or `<rss`, which an XHTML document with an XML declaration passes — the same residual, accepted there for in-browser viewing. Dropping the header on the gateway would match that posture.
- The host matcher also passes NIP-5A root-site labels (`npub1….`) and snapshot labels (`v<id>.`). That is fine: the same path filter and headers apply to them.
- `/health` exposes JSON with version, uptime, site counts and cache metrics. Public but harmless; the builder may restrict it if Railway can probe a private path.

### Gateway settings

Values are my calls unless marked; the builder measures and adjusts them in the sandbox.

| Variable | Value | Why |
|---|---|---|
| `NSITE_HOST` / `NSITE_PORT` | `127.0.0.1` / `3000` | Reachable only through Caddy |
| `PUBLIC_DOMAIN` | `nsite.musicsideproject.com` | The root host routes to gateway pages, never to a CNAME lookup |
| `LOOKUP_RELAYS` | default (`wss://user.kindpag.es,wss://purplepag.es`) | Finds the author's kind 10002 and 10063 |
| `NOSTR_RELAYS` | `wss://relay.damus.io,wss://relay.primal.net,wss://nos.lol,wss://relay.nsite.lol` | Must overlap MSP's `NSITE_RELAYS`, or a musician whose 10002 list lacks those relays is never found. Keep the two lists in step |
| `RLEAY_SYNC_INTERVAL` (upstream spelling) | `live` | A republished manifest arrives in seconds instead of waiting for the 600 s sync or the 300 s `MANIFEST_STALE_TIME` background re-check, which otherwise serves the old copy first |
| `RELAY_SYNC_LOOKBACK` | `86400` (measured) | Full hydration loaded 6,364 manifests and used about 300 MiB; a one-day lookback loaded 126 and used about 68 MiB. On-demand lookups ignore the lookback, and the live subscription still catches every new manifest: with the repo's defaults (this lookback and `live`) a republish was served in 0.1 s on a local relay |
| `MANIFEST_STALE_TIME` | `30` | Fallback freshness if the live subscription drops: with `60`, the spike served the old feed for 54 s, close to the settle budget |
| `SITE_CACHE_MAX_AGE` | `30` | Same edge freshness as hosted feeds (`HOSTED_FEED_EDGE_TTL_S = 30`); ETags keep revalidation cheap |
| `SITE_LOADING_PAGE` | `false` | Upstream sends the 503 loading page only to browser navigations, but a feed URL must never answer with HTML |
| `MAX_FILE_SIZE` | `4 MiB` | Same cap as MSP's `proxy-feed` (`MAX_BODY_BYTES`); stops the gateway serving large files as bandwidth |
| `BLOB_CACHE_BYTES` | `256 MiB` | Feeds are small; fits the volume with room to spare |
| `CACHE_PATH`, `BLOB_CACHE_DIR`, `STATS_PATH` | under `/data` (the Railway volume) | Survive restarts |
| `BLOSSOM_PROXY` | unset; no flower-cache | flower-cache fetches on publishers' behalf with its own SSRF surface and is meant for big media |

### Railway

- A **separate Railway project** `msp-nsite-gateway` with this one service and one volume at `/data`. Its private network then holds nothing else, so an event that names an internal address reaches no other service. (Upstream's IPv4-only network-deny profile cannot run on Railway: it refuses to bind `0.0.0.0`.)
- Custom domain `*.nsite.musicsideproject.com`. Per Railway's docs (read 2026-11-30): a wildcard needs a wildcard CNAME, an `_acme-challenge` CNAME and a TXT ownership record, all values shown in the dashboard; certificates are Let's Encrypt, renewed automatically; Hobby allows 2 custom domains per service; subdomains and wildcards may not overlap. The bare `nsite.musicsideproject.com` is not added (my call; nothing public lives there).
- **No hard usage limit** (Chad, 2026-11-30). Railway's docs describe the hard limit as workspace-wide: in a workspace shared with other services, reaching it would stop every one of them. So none is set for the gateway. If Railway offers a usage email alert, the builder tells Chad where it is and Chad picks the amount.
- **Keep the cost down.** The README names the expected monthly cost. The feed-only filter and the 4 MiB cap keep a flood small. The service is sized from sandbox measurements: a container memory limit just above measured peak, full `NOSTR_RELAYS` hydration only if its memory cost is small (otherwise a short `RELAY_SYNC_LOOKBACK` — see Risks), and a small volume. Railway's app sleeping is not an option: per railway.com/pricing (2026-11-30) only the Free plan sleeps; paid plans run always-on (and a live relay subscription would keep it awake anyway).
- Cost: measured memory and CPU in the sandbox, then priced from Railway's current price page, go to Chad before the service is created.

### MSP changes (dev-only)

1. `src/utils/nsite.ts`: `DEFAULT_GATEWAY = 'nsite.musicsideproject.com'`. Keep it a constant (or `VITE_NSITE_GATEWAY` with that default — builder's call). This file is in the review gate's security routes.
2. `SaveModal.tsx`: the copy "through the nsite.lol gateway" names the MSP gateway, and says the same address also works on any nsite gateway.
3. **Settle before Podcast Index.** Between the publish and `/api/pubnotify`, fetch the gateway URL with `cache: 'no-store'` until the SHA-256 of the body equals the uploaded hash, every 2 s for up to 90 s with no short per-request timeout (a cold first request took up to about 30 s in the tests), then submit. A failed fetch (a network error, or a CORS error on an error reply) counts as "not yet", never as an abort. Without `no-store`, the first stale answer (`max-age=30`) lands in the browser cache and the loop keeps reading it. On timeout, submit anyway and say the gateway may take a minute. Hashing the body avoids needing `Access-Control-Expose-Headers: ETag`. Put the loop in `nsite.ts` (not `SaveModal.tsx`), so the node tests cover it and it syncs to the Desktop fork. This is the nsite twin of `HOSTED_FEED_SETTLE_MS`.
4. Docs: the nsite row in `docs/claude/save-modal-and-beta.md`, and a short gateway note in `docs/claude/hosting-and-indexing.md` (repo, domain, the relay lists that must stay in step).
5. Desktop fork: `nsite.ts` is not on the diverged list and syncs as-is. `SaveModal.tsx` is diverged, so the copy change and the call into the settle step will not reach the fork; that is fine while the mode is dev-only (it never ships in a desktop release). Record it, do not port it.
6. No change to the `showExperimental` gates.

### Tests

Rule 10 applies: test before any PR.

- **Sandbox, no DNS or TLS needed.** Build the image in the agents' sandbox, run it with `--memory` and `--cpus` limits on a port in 4000–4099, and drive it with `curl -H 'Host: <label>.nsite.musicsideproject.com'`. Read only: find existing kind 35128 manifests that list an `.xml` path (MSP's own client tag is `MSP 2.0`) and request them. Check:
  - the body's SHA-256 equals the manifest's `path` hash;
  - the four headers above, and `Content-Type` exactly `application/xml; charset=utf-8`;
  - refusals: `/`, `/index.html`, `/x.js`, `/sites`, `/status/…`, a `POST`, a host outside the wildcard → 404 plain text;
  - cold and warm latency, memory after start (with and without `NOSTR_RELAYS` hydration), and `/health`.
- **A republish test without touching public Nostr:** a local relay and a local Blossom server in the sandbox, with the gateway's relays and the manifest's `server` tag pointed at them and a throwaway key. Measure the time from the new manifest to the new bytes being served (target: under 10 s with `live`). MSP's project rule forbids driving Nostr publishing from its dev server in an agent test, and no step of this plan has an agent publish to public relays.
- **After deploy:** TLS on a real label; the same checks over HTTPS; the same site name on `nsite.lol` returns the same bytes (portability); a container restart keeps serving from the volume; `/api/verify-feed-url` (read-only) accepts the URL.
- **SSRF reach on Railway** (my call, replaces a test event): open a shell in the running container (`railway ssh`; the builder confirms the CLI has it) and probe what it can reach — link-local `169.254.0.0/16` (including `169.254.169.254`), the Railway private network, other RFC 1918 ranges, IPv6 ULA. The gateway's fetches reach exactly what the container reaches, so this answers the question with no event on any relay. Record the result in the README.
- **Chad's live test:** Chad publishes one of his own feeds from a dev build with the nsite mode and Listing set to hidden (dev `/api` goes to production, so a visible feed would really be submitted to Podcast Index). Then the agent checks the URL and a republish.
- MSP change: unit test for the settle step in `nsite.ts` (mock `fetch`; assert `cache: 'no-store'`, the hash match, the timeout path), and a dev-server browser check of the copy and the progress text, with no real publish.

## Spike results (2026-11-30, sandbox)

Chad: "go ahead and build this on a sandbox and see how it goes". The spike files became `ChadFarrow/msp-nsite-gateway` (see step 2 of the rollout). Run in the agents' sandbox with `--memory 1g --cpus 1`, all containers removed afterwards.

- **Image:** `ghcr.io/hzrd149/nsite-gateway@sha256:ef34889e4c2ce91b09192570bdf71d718acae4e3012a7a6e13a099dca4cb199c` (`deno.json` version 3.8.1, Deno 2.9.8, Debian 13, about 79 MB), with Caddy v2.11.9 copied in from `caddy:2-alpine`. The image ships `bash`, so `entrypoint.sh` can use `wait -n`.
- **An MSP feed works end to end.** One MSP manifest exists on public relays (`client` = `MSP 2.0`, `d` = `a8d0625c`, published 2026-03-28, server `https://blossom.primal.net`). Through the spike, `/feed.xml` returned 200 with the exact bytes of the manifest hash (`8db19623…`). The same label on `nsite.lol` and `nsite.run` returned the same hash, so the URL really is portable between gateways.
- **Headers** as designed: `Content-Type: application/xml; charset=utf-8`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=30, must-revalidate`, and a strong `ETag` equal to the SHA-256 (`Last-Modified` = manifest time). `HEAD` works.
- **The filter** answered a plain-text 404 for `/`, `/index.html`, `/x.js`, `/sites`, `/search`, `/status/x`, `/feed.xml.html`, a `POST`, the root host and a foreign host. Added in the spike: gateway error responses (4xx/5xx) are replaced by a plain-text body with the same status, so the gateway's HTML 404 page never passes through.
- **Freshness** (local relay, throwaway key, local blob server): with `RLEAY_SYNC_INTERVAL=live` a republished manifest was served on the first poll, 0.1 s after publishing (3 runs). Without `live` (default 600 s sync, `MANIFEST_STALE_TIME=60`) the old feed kept being served for 53.7–53.8 s. So `live` is required.
- **Cold first request** for a site the gateway has not served since start: 10–11 s with full hydration, about 22 s without it or with the one-day lookback, and about 30 s for the repo image on a fresh cache (about 11 s after a restart with the `/data` volume, which keeps the caches); even against a local relay that answers at once it took about 10 s. Likely cause, not confirmed: the test key had no kind 10002 or 10063 event, and the gateway waits out a lookup timeout for them; the MSP key may have none either, so an author with both may be faster. Warm requests: 2–5 ms. MSP's settle step (poll until the new hash is served) also warms the cache, so Podcast Index's fetch after a publish is warm; the cold case remains for old feeds after a restart. Upstream issue candidate if it matters.
- **Memory:** about 300 MiB with full hydration of the four MSP relays; about 68 MiB with `RELAY_SYNC_LOOKBACK=86400`; about 58–60 MiB with no `NOSTR_RELAYS`. Idle CPU 0–4 % of one core. With the lookback, memory grows slowly as the live subscription collects new manifests (126 a day on these relays at the time); a redeploy resets it. Set the container limit at 512 MiB.
- **Other sites:** a non-MSP feed whose manifest names its server without a scheme (`blossom.primal.net`) returned 502 — an upstream/publisher issue, not the filter's.
- **Cost estimate** (Railway usage prices from railway.com/pricing, 2026-11-30: memory about $10 per GB-month, CPU about $20 per vCPU-month, volume about $0.15 per GB-month, egress $0.05 per GB; Chad's plan was not checked):

  | Setting | Memory | Cold first request | Estimate |
  |---|---|---|---|
  | `RELAY_SYNC_LOOKBACK=86400` (chosen) | about 68 MiB | 22–30 s fresh, about 11 s after a restart with the volume | about $1–2 a month |
  | Full hydration (no lookback) | about 300 MiB | 10–11 s | about $3–4 a month |

  Switching is one variable: unset `RELAY_SYNC_LOOKBACK` on the host. Both include ≈ 0.02 vCPU (≈ $0.40) and cents for the volume and egress at today's traffic.
- **Not tested in the spike:** TLS and the wildcard domain, Squarespace DNS, what a Railway container can reach (the SSRF probe), a restart with a persistent volume on Railway, and any MSP code change.

## Rollout and Chad's gates

1. ~~Agent: measure the stock image in the sandbox~~ — done 2026-11-30, see "Spike results" (estimate: about $1–2 a month).
2. ~~**Chad: yes to the repo**~~ — Chad said yes on 2026-11-30. `ChadFarrow/msp-nsite-gateway` (public, MIT) holds the Dockerfile, `entrypoint.sh`, `Caddyfile`, `railway.json`, the Railway steps in its README, `tools/smoke.sh` (CI) and the test tools. Its first commit passed CI and, in the sandbox, `tools/smoke.sh` and `tools/check.sh`: the known MSP feed was served with its manifest hash; a cold first request took about 30 s on a fresh cache and about 11 s after a restart with the `/data` volume; memory about 68 MiB. Found in that run: upstream refuses a blob cache directory that is not private (0700), so the entrypoint must not create it.
3. Chad sets up the Railway project when he has time (his words: "I can set one up on Railway when I get a chance"), following the repo README. No hard usage limit; an email alert if Railway offers one.
4. **Chad: DNS** — adds the three records at Squarespace with the values Railway shows. If Squarespace refuses a wildcard CNAME, stop and bring the options back to Chad (a separate DNS host for `nsite.musicsideproject.com` by NS delegation, or a different domain).
5. Agent: the after-deploy checks.
6. Agent: the MSP PR (dev-only changes above), through the review gate.
7. **Chad: the live test** with one hidden feed.
8. Later, Chad's decision: beta for the nsite save mode, musicians' own domains, opening the filter to full sites.

Strange Love can be the first real band, but only with the band's own Nostr login: the manifest is signed by the publisher's key. A copy under Chad's key would be a second feed with the same GUID and must stay hidden. Their audio can stay on phafe.com. Chad decides when to ask them.

## Risks and unknowns

- **Squarespace wildcard CNAME** support is untested. It decides step 4.
- **Upstream changes fast** (commit on the day of this plan). The digest pin keeps upgrades deliberate; read the changelog before each bump, and check that env names (including the `RLEAY_` spelling) still hold.
- **No rate limit and no hard spending cap.** Caddy's stock build has no rate limit, and a Railway hard limit is workspace-wide (see Railway). The feed-only filter and the 4 MiB cap bound the damage; a rate-limit module (custom Caddy build) is the later option if a flood ever shows in the usage.
- **Hydration off means the manifest must be findable on demand.** Without `NOSTR_RELAYS`, the gateway looks only in the author's kind 10002 relays. MSP publishes to `NSITE_RELAYS`, which may not be in a musician's 10002 list. If the builder turns hydration off for cost, `NOSTR_RELAYS` can still be set with a short `RELAY_SYNC_LOOKBACK` (on-demand lookups ignore the lookback), so the lists still meet.
- **SSRF residue on Railway.** The gateway fetches any server an event names. A separate project leaves no other service on its private network; what else a Railway container can reach (for example link-local addresses) is unknown — the builder probes it from a shell in the container (see Tests).
- **Hydration memory** is measured (see "Spike results"); with the one-day lookback it grows slowly between redeploys — watch it in Railway's usage view.
- **The relay lists** in `nsite.ts` and the gateway's `NOSTR_RELAYS` can drift apart. The README and `hosting-and-indexing.md` both say to change them together.
- **`.xml` Content-Type** from upstream is unknown; the Caddy header makes it moot.
- **Permanence.** Once a URL is in Podcast Index, the domain, the Railway domain setup and the label format must not change. Moving hosts later means pointing the same DNS name at the new host.

## Left to the builder

Settled in `ChadFarrow/msp-nsite-gateway` (2026-11-30):

- The Caddyfile and entrypoint. `/health` stays public: it is the gateway's own JSON (version, uptime, site and author counts), and Railway's health check needs it.
- Dependabot is on for the Docker digests and the Actions.
- `RELAY_SYNC_LOOKBACK=86400` and a 512 MB memory limit, from measurement.
- The republish test: `scsibug/nostr-rs-relay` and a static file server, on a local Docker network (the repo README).
- No `checks.sh` for now; CI runs `tools/smoke.sh`.

Still open:

- Whether Dependabot can follow the ghcr `:master` digest (shows at its first monthly run).
- The Railway network probe after the first deploy (see Risks).
- Exact settle-step timing and copy in `SaveModal.tsx`.

## Sources

- `hzrd149/nsite-gateway` at commit `6f5ad1aaace210c771bfa66bb15b506d19c8c124` (2026-11-30): `docs/deployment.md`, `docs/configuration.md`, `docs/caching.md`, `docs/routing.md`, `docker-compose.yml`.
- NIP-5A: https://github.com/nostr-protocol/nips/blob/master/5A.md
- Railway docs, read 2026-11-30: https://docs.railway.com/networking/domains (wildcards, records, plan limits) and https://docs.railway.com/reference/volumes.
- MSP-2.0 at `f937d48`: `src/utils/nsite.ts`, `src/components/modals/SaveModal.tsx`, `api/feed/[npub]/[guid].ts`, `api/hosted/[feedId].ts`, `api/_utils/feedUtils.ts`, `src/utils/urlValidation.ts`, `docs/claude/save-modal-and-beta.md`.
- `ChadFarrow/msp-podping-service`: `CLAUDE.md`, `Caddyfile.template`, `README.md` (the Railway pattern).
