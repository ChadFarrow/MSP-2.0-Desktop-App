# Browser testing

Read before you test a UI change. This repo has no DOM tests (Vitest runs in node), so a component's wiring — refs, paste handlers, a lookup that lands after a collapse — is only proven by driving the dev server in a real browser.

## Server

- `npx vite --port 5173 --strictPort` (any free port). Stop it with `lsof -ti:5173 -sTCP:LISTEN | xargs kill`.
- **`/api` proxies to production** (`vite.config.ts`). Never drive anything that writes: Host on MSP, Submit to PodcastIndex and Podping go through it to the live services, and Nostr publishing reaches live relays without it. Import, edit and View Feed are safe.

## Driver

Either works with the installed Chrome:

- **Playwright** is not a dependency here. On the Mac mini, import it from the Desktop App checkout (`~/Vibe/MSP-2.0-Desktop-App/node_modules/playwright/index.mjs`, after `npm ci` there if `node_modules` is gone) and launch `chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })`; the cached Playwright Chromium is older than that Playwright wants.
- **Raw CDP** needs nothing installed: start headless Chrome with `--mute-audio --remote-debugging-port=<port>`, open a target with `PUT /json/new`, and talk to its `webSocketDebuggerUrl` with Node's global `WebSocket` (`Runtime.evaluate` with `awaitPromise` and `returnByValue`). Return plain values from `evaluate`, never a DOM node.
- Follow the global rules for headless Chrome (session profile dir, `--mute-audio`, `--disable-features=MacAppCodeSignClone`, quit with `Browser.close`, delete the profile).
- Keep test scripts in a scratch directory: `scripts/` is gitignored and `tools/` is for committed tooling.

## Handles

- Welcome modal: a fresh profile gets `.welcome-modal` on its first load of `/`, over everything else, and the load itself writes `localStorage` `msp2-welcome-seen`. To skip it, load `/`, set that key (any value), and load again; to see it again, remove the key and reload.
- Import: `button[title="Import"]` → the `.modal select` set to `paste` → `.modal textarea` → the "Import Feed" button. Template import: `button[title^="New"]` → "Use Template" → the same modal and button (only its title changes).
- Generated XML: `button[title="View Feed"]` opens a modal; the XML is in its `pre`.
- Track rows: `.track-list > .repeatable-item`; a click on a row's header toggles its collapse.
- Feed check panel: `.feed-check`; the "Updated by MSP when you save" group is folded behind `.feed-check-toggle`.
- React-controlled inputs: set `value` through the prototype's native setter, then dispatch `input` (or `change` for a `select`).
- Paste handlers read `e.clipboardData`, which Playwright's `fill()` never fires. Dispatch `new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })` with a `DataTransfer` holding `text/plain`.
- `confirm()` dialogs (non-music medium, unsaved changes): accept them via `Page.javascriptDialogOpening` → `Page.handleJavaScriptDialog`, or Playwright's `page.on('dialog')`.

## Techniques

- **Late lookups:** to prove a slow size/height lookup lands after a collapse or reorder, serve the file from a local node server that answers `HEAD` after a delay with `Access-Control-Allow-Origin: *`. For a real CORS-open video, MDN's `https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4` works; a host without CORS leaves File Size empty while Height still fills in.
- Count requests (`page.on('request')` or CDP `Network`) when the point is that something is *not* fetched.
- **Phone layout:** use CDP `Emulation.setDeviceMetricsOverride` with `mobile: true`, never `--window-size` (a cropped screenshot looks like overflow that isn't there). Measure `document.documentElement.scrollWidth` against `clientWidth`, and check touch targets against WCAG 2.5.8 (24×24 CSS px). The `.info-icon-wrapper` overhang a layout check reports at ≤768 px is its invisible 12 px touch padding, not overflow.
- Look at the screenshot as well as the numbers.
- In the PR body, list what you verified in the browser and what you did not, with the reason for each gap.

## Keyboard and screen reader

`src/components/accessibleParts.test.tsx` pins the roles, names and states of the shared parts, and `useDialogFocus.test.ts` the Tab trap. The keys themselves need a browser (CDP `Input.dispatchKeyEvent`):

- After a change to a dialog: open it by key, check that the focus is on the `[role=dialog]`, Tab and Shift+Tab past both ends, close it with Escape, and check that the focus is back on the control that opened it. With two open (Save → its "i"), Escape closes the front one only.
- `Accessibility.getPartialAXTree` of `document.activeElement` gives the role, name and state that a screen reader gets.
- "Save Destination" is a select-only combobox: the focus stays on the button, and `aria-activedescendant` names the option that the arrows are on.
- Publish on MSP and the catalog search have no test here (no DOM setup; the Desktop fork has `PublishSection.test.tsx` and `CatalogFeedsSection.test.tsx`). After a change, put a stand-in for `/api` in the page and check:
  - Publish with a 500 answer, then switch "Add publisher references" off and on: "Host publisher feed" stays "Failed".
  - Search with one result, then Add, and again with Close: the "Feed URL to submit" field is there, "No feeds found" is not, and after a press by key the focus is in the search field. With two results, Add by key puts the focus on the next Add. A held Enter (`autoRepeat: true`) adds one feed only, and a held Tab goes past the Add buttons.
- Run axe-core over the editor and each dialog, dark and light. Load `axe.min.js` from outside the repo: it is no dependency here.
- Color: CDP `Emulation.setEmulatedVisionDeficiency` (`deuteranopia`, `achromatopsia`), then look at the picture.

## Review gate screenshots

A review-gate job with `UI: yes` (vibe-kit skill `review-gate`, step 3) hands screenshots to reviewer-ui and reviewer-ux. They open no browser, so these files are all they see, and a changed page with no shot gets `VERDICT: CHANGES`.

1. **Server.** In the job's worktree, pick a free port in 5100–5199 (`lsof -iTCP:<port> -sTCP:LISTEN` prints nothing; in the sandbox, where `hostname` is `sandbox`, use 4000–4099) and start `./node_modules/.bin/vite --host 127.0.0.1 --port <port> --strictPort` in the background.
2. **Shots.** `node tools/review-screens.mjs --url http://127.0.0.1:<port> --out <job>/round-<N>/screens 'name|/path|what changed' ...`. The paths are `/`, `/whats-new`, `/charts`, `/admin` and `/auth/verify`; everything else is a state of `/`. For each page it saves `<name>-phone.png` (390×844, deviceScaleFactor 3, `Emulation.setDeviceMetricsOverride` with `mobile: true`) and `<name>-desktop.png` (1280×800), and writes `notes.md`: the URL, what changed, `scrollWidth` against `clientWidth`, every visible control under 24×24 CSS px, and the console errors.
3. **States.** `--setup <file.js>` runs a script body in the page after each load, with `await` allowed: switch the header dropdown to Publisher, import a feed through the Import modal, open View Feed or Save, expand a section. Use the handles above, and `throw` when one is missing so the run fails instead of shooting the wrong state. For a second state, run the script again with other page names and the same `--out`; it appends to `notes.md`. `--target '<css>'` scrolls the first match into view and measures every match; `--light` adds `-light` shots (the app is dark by default, `localStorage` `msp-theme`); `--full` shoots the whole page height. Each load marks the first-visit welcome modal seen, so it covers no shot; `--welcome` clears the flag instead, to shoot the modal itself.
4. **Safety.** `/api` proxies to production. The script fails every `/api` request that is not GET, HEAD or OPTIONS and names it in `notes.md`, so a setup cannot host, submit to Podcast Index or podping. It does not see WebSockets: never connect a signer or publish to Nostr in a setup. It runs signed out on a fresh profile, so a state that needs a sign-in (Save to MSP hosting, `/admin`, `/charts`) is not shot: say so in `notes.md` under the page.
5. **Chrome.** The script starts headless Chrome with `--mute-audio --disable-features=MacAppCodeSignClone` on `$TMPDIR/chrome-$CLAUDE_CODE_SESSION_ID-review`, quits it with `Browser.close` and deletes the profile, also after an error. `CHROME=<path>` picks another binary.
6. **Stop.** `lsof -ti:<port> -sTCP:LISTEN | xargs kill`. Look at each screenshot before the reviewers do.
