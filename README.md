# OS Translate

> **Unofficial, community-maintained.** Not produced, endorsed, or
> supported by OneSignal Inc.
>
> "OneSignal" is a trademark of OneSignal Inc. The name is used here
> under the doctrine of nominative fair use — solely to identify the
> dashboard this extension is designed to translate. No association,
> sponsorship, or endorsement by OneSignal Inc. is implied or
> claimed.

A Manifest V3 Chrome/Edge extension that translates the OneSignal admin
dashboard (`https://dashboard.onesignal.com`) into non-English languages.
Ships with **Japanese, Spanish, Portuguese (BR), Korean, French, Turkish,
Simplified Chinese, Traditional Chinese (Hong Kong), Indonesian, and
Malay** out of the box — each at full coverage of the same ~2,900
dashboard strings.

The extension only runs on the OneSignal dashboard — no other sites are
touched and no browsing data is collected.

## Install (Load Unpacked)

1. Get the source onto your machine. Pick whichever option you're
   comfortable with:

   **Option A — Download ZIP (no git required).**
   On the GitHub repo page, click the green **Code** button →
   **Download ZIP**. Unzip the file somewhere you'll remember (e.g.
   `~/Downloads/os-translate-main`). The folder you point Chrome at
   in step 4 is the unzipped folder.

   **Option B — Clone with git.**
   ```sh
   git clone <repo-url>
   ```

2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode** (toggle in the top-right).
4. Click **Load unpacked** and point at the unzipped folder (Option A)
   or the cloned repo root (Option B).
5. Visit <https://dashboard.onesignal.com>. The dashboard stays in
   English until you pick a language.
6. Click the extension icon and choose your language from the dropdown.

> **Updating later:** if you used Option A, download a fresh ZIP and
> repeat — Chrome will pick up the new files after you click the
> reload icon on the extension card. If you used Option B, run
> `git pull` then click reload.

## Supported Languages

Language codes follow ISO 639-1.

| Code | Language       | Coverage                                  |
| ---- | -------------- | ----------------------------------------- |
| `en` | English        | Passthrough (no changes)                  |
| `ja` | Japanese       | 2,906 terms + 206 patterns                 |
| `es` | Spanish        | 2,906 terms + 206 patterns (LATAM-neutral) |
| `pt` | Portuguese     | 2,906 terms + 206 patterns (BR — pt-BR)    |
| `ko` | Korean         | 2,906 terms + 206 patterns                 |
| `fr` | French         | 2,906 terms + 206 patterns (vous, infinitive buttons) |
| `tr` | Turkish        | 2,906 terms + 206 patterns (siz, 2nd-person imperative buttons) |
| `zh-CN` | Simplified Chinese | 2,906 terms + 206 patterns (Mainland, drop pronouns or 您, bare-verb buttons) |
| `zh-TW` | Traditional Chinese | 2,906 terms + 206 patterns (書面語, HK-leaning lexicon per reviewer — 儲存/設定/搜尋) |
| `id` | Indonesian | 2,906 terms + 206 patterns (native reviewer feedback applied; Anda formal address, bare-verb buttons, Latin for product features) |
| `ms` | Malay (Bahasa Melayu) | 2,906 terms + 206 patterns (core terms approved by native reviewer; Anda formal address, Latin for product features, divergent vocabulary from id — `Padam`/`Tetapan`/`Hantar`/`Butang`/`Akaun`) |

Each language ships with terminology locked to a glossary (see below) and
register conventions documented in `style/<lang>.md`.

## How Persistence Works

Your language choice is stored with `chrome.storage.sync`. This is a small
key-value store provided by the browser, scoped to this extension's ID.

When you pick a language in the popup, `popup.js` writes
`{ language: '<code>' }` to `chrome.storage.sync`. On every subsequent page
load — new tab, new window, browser restart, or a different computer signed
into the same Chrome/Edge profile — `content.js` reads that same value
before running its first translation pass. **Set it once and it sticks.**

`storage.sync` also emits a `chrome.storage.onChanged` event, which
`content.js` listens to. If you change the language while the dashboard is
already open, the popup triggers a full page reload (after confirming —
see below) so the translation starts from a known-clean DOM.

## Reload Confirmation

Switching languages reloads the active dashboard tab so every string
re-renders from scratch. Before reloading, the popup shows a `confirm()`
dialog warning you that unsaved work (drafts, segment builders, open
editors) will be lost. Click **Cancel** to keep your current language and
preserve in-flight edits.

## Reporting Translation Issues

The audience for this extension is marketers, PMs, and CRM ops — not
developers. Feedback opens a **pre-filled Google Form** in a new tab.
No account besides Google, no signup, no GitHub required, and every
response lands in a Sheet you control.

Two paths:

1. **Right-click a specific string.** Select any text on the dashboard,
   right-click, and choose the localized **Suggest a better translation
   for "…"** entry (the menu CTA matches whatever language the user has
   selected). The form opens pre-filled with the user's current
   language and the selected text — they just write the suggested
   replacement and submit.
2. **General feedback.** Click the extension icon and hit **Report a
   translation issue** at the bottom of the popup. Same form, with
   only the language pre-filled (no specific selection).

### Pointing it at your own form (forks only)

The repo ships pointing at a hosted form already. If you fork the
extension and want feedback to land in *your* Sheet instead, swap the
URL and entry IDs:

1. **Create the form.** Open [Google Forms](https://forms.google.com)
   and add at least these two questions (you can add more for users
   to fill in manually — suggested replacement, notes, etc.):
   - **Multiple choice — "Which language?"** with one option per
     supported language. The option labels must match `FORM_LANG_LABEL`
     in `background.js` / `popup.js` exactly (`Spanish`,
     `Portuguese (BR)`, `Simplified Chinese`, `Japanese`, `Turkish`,
     `Korean`, `French`).
   - **Paragraph — "Current Translation"** for the right-click flow's
     selected text.

2. **Get a pre-filled link.** ⋮ menu in the form editor → **Get
   pre-filled link** → fill in any placeholder values → **Get link**
   → copy the URL.

3. **Extract URL + entry IDs.** The pre-filled URL looks like
   `…/viewform?usp=pp_url&entry.111=Spanish&entry.222=xxx`. The base
   URL up to `viewform` is your `FEEDBACK_FORM_URL`. The two
   `entry.NNNNN` numbers map to language and selected-text in the
   order you added them.

4. **Plug them in.** Replace `FEEDBACK_FORM_URL` and the two
   `FORM_ENTRY` values in **both** `background.js` and `popup.js`
   (top of each file). If you add or rename language options, update
   `FORM_LANG_LABEL` in both files too.

5. **Reload the extension** from `chrome://extensions` and test.

If `FEEDBACK_FORM_URL` is empty, the right-click menu item still
appears (and is still localized) but clicking it logs a warning to
the console; the popup button shows "Feedback form not configured"
inline.

### Localized right-click CTA

The context-menu title is one of seven hand-translated strings (one per
supported language) chosen at runtime based on the popup's current
language setting. Switching languages in the popup re-creates the menu
so the CTA always matches the active language.

Adding a new language? Drop an entry into `MENU_TITLES` in
`background.js` alongside the other dictionary additions. If you skip
it, the menu falls back to the English string — non-blocking.

## Dictionary Shape & Maintenance

`languages.json` is **keyed by English term**, with every language nested
inside one block per term:

```json
{
  "languages": {
    "ja": "日本語 — Japanese",
    "es": "Español — Spanish"
  },
  "translations": {
    "Settings": { "ja": "設定", "es": "Ajustes" },
    "Segments": { "ja": "セグメント", "es": "Segmentos" }
  }
}
```

This shape is optimized for maintenance:

- **Adding a term** = one new line. Add `"Save changes": { "ja": "変更を保存" }`
  and you're done — fill in other languages later. Missing codes fall
  through to English silently.
- **Adding a language** = add one line to the top-level `languages` map
  (e.g. `"fr": "Français — French"`) and start sprinkling `"fr": "..."`
  into the term blocks you care about. The popup dropdown and content
  script both read the registry at load — **no JS or HTML edits.**
- **Reviewing coverage** = scan a column. One glance at `"Settings"`
  shows every language that has translated it.

### Adding a New Language (step-by-step)

1. Add the code + display label to `languages` in `languages.json`:
   ```json
   "languages": { "fr": "Français — French", ... }
   ```
2. In the `translations` object, add `"fr": "..."` to whichever terms
   you want to translate. Leave the rest — those show English.
3. Add `"fr": "..."` entries to each term in `glossary.json` so locked
   terminology applies to the new language too.
4. Drop a `style/fr.md` addendum covering register, punctuation,
   length budgets, and right-vs-wrong examples per UI role. Use one
   of the existing addenda as a template.
5. Reload the extension from `chrome://extensions`. The popup dropdown
   picks up the new language automatically.
6. Run `./validate.py` to confirm 0 blocking violations.

### Adding a New Term

One edit, one file:

```json
"translations": {
  "Save changes": { "ja": "変更を保存", "es": "Guardar cambios" }
}
```

If the new term contains a glossary-locked English word (Journey,
Segment, Send, etc.), the locked translation **must** appear in the
target — `./validate.py` enforces this. If you're introducing a term
that's likely to recur, add it to `glossary.json` in the same commit.

You don't need separate entries for capitalization variants. "Data
feeds" falls back to the existing "Data Feeds" entry (see "Lookup
normalization" below). Add a separate entry only when the variant needs a
different translation, or when it's lowercase-initial or ALL-CAPS — the
fallback deliberately skips both.

## Regex Patterns (for dynamic strings)

Exact-match handles fixed UI copy. For strings with a variable portion —
"Sent 1,234 messages", "Last 7 days", "3 segments selected" — use a
pattern. Same file, sibling array:

```json
"patterns": [
  {
    "match": "^Sent (\\d+) messages?$",
    "translations": {
      "ja": "{1}件のメッセージを送信しました",
      "es": "Enviados {1} mensajes"
    }
  }
]
```

**Authoring rules:**

- `match` is a JavaScript regex source string. Escape backslashes for JSON
  (`\\d`, `\\s`, etc.).
- **You are responsible for anchors** (`^…$`). Unanchored patterns will
  substring-match and may catch more than you intended. Start with `^…$`.
- `{1}`, `{2}`, … in each translation refer to the first, second, … capture
  group. `{0}` is the full match.
- Patterns are tried **after** exact-match, the case-insensitive
  fallback, and the trailing-colon fallback (`Impressions:` reuses the
  `Impressions` entry, so colon variants don't need their own keys), in
  array order. First match wins. Keep more specific
  patterns higher up.
- Missing languages fall through to English for that pattern, same as
  exact-match.
- If a `match` regex is invalid, it's skipped with a `console.warn` — it
  won't break the translator.

## Crowdsourced Missed-String Ledger

The extension notices every English string it sees on the dashboard that
it can't translate (neither exact-match nor pattern), counts how often
each one appears, and — if the user opts in — sends a daily anonymized
batch to a Google Sheet you own. You harvest the highest-count entries
and add them to `languages.json`.

This replaces the "maintainer has to hand-audit the live dashboard"
workflow. Actual users of the translated dashboard surface the gaps for
free.

### What gets sent (and what doesn't)

**Sent:**

- Active language code (`ja` / `es` / `pt` / `ko`).
- The English string itself.
- How many times it was seen on this install.
- URL **pathname only**, with any segment that looks like an ID
  (16+ chars) replaced by `:id`. Example:
  `/apps/6d9b1f09-.../messages/push/new` → `/apps/:id/messages/push/new`.

**Filtered before queuing** (see `content.js:couldBeUI`):

- Anything containing `@`, `http(s)://`, long digit runs, or base64-
  shaped tokens (PII signal).
- UUIDs (including truncated `f4ce18c4-…` / `0247cf5b-91fa-4b53-8…` cells), IPv6 addresses
  (any group width), ISO/slash timestamps, timezone identifiers, bare
  2-letter country codes.
- Snake_case / kebab-case attribute names (`user_id`, `tag-name`).
- Markdown links (`[text](url)`).
- Strings shorter than 3 or longer than 200 characters.
- Highcharts metadata: tooltip dates ("Mon, Apr 7", "Fri Apr 10 (UTC)"),
  data labels (anything starting `Apr 1, 2026, …`), full dates with
  year, "Line chart with N bars", "End of interactive chart",
  per-point screen-reader labels ("Email, 0. Total."), etc.
- Stat values with a count (`12.4% (1.4k)`, `18.69% (-1.8k)`), hex
  colors (`#051B2C`), and format hints that read the same in every
  language (`#RRGGBB`, `(UTC)`).
- Opaque random IDs and push tokens (16+ chars mixing upper, lower and
  digits, no spaces).
- Text already in a CJK script (Hangul, kana, Han) — e.g. AI-assistant
  replies in the user's language.
- Browser-tab titles shown in tooltips (`Journeys · OneSignal`).
- Liquid template fragments (`{{ user.id }}`, `{% if %}`).
- Device-version names (`macOS (26.2)`, `Simulator iPhone (26.2)`) and
  bare device models (`iPhone 14 Pro Max`, `Samsung Galaxy S24 Ultra`,
  `sdk_gphone64_arm64 (15)`, `Xiaomi Xiaomi 15`, `OnePlus8Pro`,
  `iPad Pro 11 inch 4th Gen (WiFi)`).
- Font-picker preview text (`abc def ghi jkl …`), 1-3 character
  ellipsis stubs (`De…`), and raw FCM permission errors.
- Chart volume labels (`40.0k`, `(45.9k)`) and SMTP bounce responses
  (`5.5.0 Requested action not taken: …`).
- `External ID: <value>` and `OneSignal ID: <value>` labels.
- File sizes (`2.63 MB /`), compact durations (`1h 49s`), verbose and
  `Date.toString()` timestamps, country picker rows (`Japan (JP)`, `Korea, Republic of (KR)`), A/B
  split labels (`A: 50%`), and stray JS values (`undefined`).
- 3rd-party widget chrome (`Intercom`, `_hjSafeContext`).
- Strings the translator already wrote (own-write feedback loop guard).

**Context-aware filters** (separate from `couldBeUI`):

- **Left in English on purpose — OneSignal AI and promo cards:** the AI
  side panel, full-page chat, conversation history, top-bar AI button,
  the Home composer/starter prompts/disclaimer footer, the
  "Open/Close OneSignal AI" tooltips, and every `PromoBanner` card plus
  the Home MCP callout are skipped entirely — no translation, no ledger.
  Promo copy changes too often to keep translated. The Home greeting
  and Recommendations card still translate. Selectors live in
  `EXCLUDED_SURFACE_SELECTOR` in `content.js`.
- **Composer previews and template cards:** device previews
  (`NotificationPresentation__`), review-table values
  (`DetailTable__Value`), and template picker cards (`ImageCard__`)
  show the customer's own content; ledger reporting is suppressed.
- **Chrome's built-in Google Translate:** while it's active on the page
  (`html.translated-ltr` / `translated-rtl`), nothing is reported — the
  text is Google's output, not dashboard English.
- **Charts (SVG):** text inside any `<svg>` subtree is skipped entirely
  — no translation attempt, no ledger reporting. The Highcharts
  legend (`.highcharts-legend`) is the only exception. See "Known
  Limitations".
- **`<textarea>` contents:** whatever the user is typing (the AI
  assistant prompt box, message editors) is never translated and
  never reported.
- **Code blocks:** text inside `pre` / `code` (JSON payloads and API
  snippets in AI-assistant answers) isn't reported to the ledger.
- **`/super-user/*` paths:** the OneSignal-internal admin tool is
  ignored entirely — no translation, no ledger.
- **Name / Title / ID / Label column cells:** when a `<table>`'s
  headers identify a "Name", "Title", "ID", "Identifier", or
  "Label" column (in any active-language translation), text inside
  *that column's data cells* is no longer reported to the ledger.
  Translation still runs, so structured subtext like "User Tag X
  is activated" or "Last Session greater than 168 hours ago" still
  translates via patterns; the prominent UGC name in the cell
  stops polluting the ledger.
- **Breadcrumb trail and app/account switcher chrome:** matched
  via styled-component class prefixes (`BreadcrumbTrail__`,
  `BreadcrumbItem__`, `CleanSidebar__AppSwitcher`,
  `AppAccountDropdown`). These render on every page-load and
  surface the same org names, app names, and signed-in emails over
  and over. Translation continues to run; only ledger reporting
  is suppressed.
- **/apps selector page:** strings on the org/app picker
  (`/apps`) are UGC app names; translation still attempted (no
  effect, no dictionary match), ledger reporting suppressed.

**Never sent:**

- Full URLs, query strings, hashes.
- User IDs, install IDs, cookies, auth headers.

Users can view the full pending queue in a bundled page — popup →
**View what's queued →** — to see exactly what would be sent, and can
clear it or flip opt-in off at any time.

### Backend Setup (Google Apps Script, once)

Zero-infrastructure receiver. ~5 minutes end-to-end.

1. Create a new Google Sheet. Name the first tab `ledger`. Add a header
   row: `timestamp | lang | path | string | count | installId | extensionVersion`.
2. **Extensions → Apps Script.** Paste this into `Code.gs`:

   ```javascript
   function doPost(e) {
     const sheet = SpreadsheetApp.getActive().getSheetByName("ledger");
     const body = JSON.parse(e.postData.contents);
     const now = new Date();
     // installId and extensionVersion are payload-level (one value per
     // POST, applies to all entries) — copy across each row so the sheet
     // can be pivoted by either.
     const installId = body.installId || "";
     const extensionVersion = body.extensionVersion || "";
     const rows = (body.entries || []).map((en) => [
       now,
       en.lang || "",
       en.path || "",
       en.string || "",
       en.count || 0,
       installId,
       extensionVersion,
     ]);
     if (rows.length) {
       sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
     }
     return ContentService
       .createTextOutput(JSON.stringify({ ok: true, received: rows.length }))
       .setMimeType(ContentService.MimeType.JSON);
   }
   ```

   `extensionVersion` was added in 1.8.0 — it lets you separate ledger
   noise from stale unpacked installs (running a build that doesn't yet
   have the current filter/pattern) from genuine regressions on the
   latest build. Pivot by extension version to confirm. Older installs
   POST without the field; the Apps Script substitutes `""` and old
   rows show blank in that column.

   Since 1.13.3, the version is the build that **saw** each string, not
   the build that sent the batch. `content.js` records it with each queued
   string, and `background.js` sends one POST per version. Strings still
   queued from before an update are labeled with the version being
   replaced. Before 1.13.3, the first batch after an update was labeled
   with the new version even though the old build had recorded it. The
   payload format is unchanged, so the Apps Script needs no update.

3. **Deploy → New deployment → Type: Web app.**
   - Execute as: **Me**.
   - Who has access: **Anyone** (the URL itself is the secret).
   - Click **Deploy**, grant permissions, and copy the
     `https://script.google.com/macros/s/.../exec` URL.

4. Paste that URL into `background.js` at the top:

   ```javascript
   const LEDGER_ENDPOINT = "https://script.google.com/macros/s/.../exec";
   ```

5. Reload the extension from `chrome://extensions`.

After a day of use on any install, new rows will appear in the sheet.
Sort by `count` descending, skim the top entries, and fold anything real
into `languages.json`.

### Harvesting workflow

The weekly review is scripted. See
[`tools/WEEKLY_REVIEW.md`](./tools/WEEKLY_REVIEW.md) for the full procedure
(a scheduled Claude task runs it Friday mornings). The core loop:

- `node tools/triage.js <rollup>` runs every ledger string through the
  current engine and separates rows the code already handles from rows
  that need a decision.
- `node tools/regress.js` confirms every existing entry still resolves to
  its own translation after a change.

By hand:

- Sort the sheet by `count` descending.
- Ignore anything that looks like user-generated content (app names,
  segment names, custom data values). These are the false positives the
  PII filter can't catch.
- For each legitimate UI string: add it to `translations` (exact-match)
  or — if it has a `\d+` / variable portion — add a new entry to
  `patterns`.
- Release a new version. Users pull your update and those strings stop
  appearing in future batches.

### Quotas & scaling

Apps Script gives you 20k executions/day per script. At 1 POST per
install per day, that's 20k daily active installs before you need to
think about it. When/if that limit becomes real, the client is written
to be endpoint-agnostic — point `LEDGER_ENDPOINT` at a tiny serverless
function on any host.

### Privacy surface

- Default: **on**. The first time the popup opens after install, a
  one-time banner explains what's shared and links to the queue viewer.
- One checkbox in the popup flips it off. Opting out stops future POSTs
  immediately; the local queue is preserved until manually cleared
  (useful if the user wants to review what would have been sent).
- Local ledger lives in `chrome.storage.local` and never syncs to Google
  account storage.

## How Translation Works (and Why It's Safe With React)

OneSignal's dashboard is a React single-page app. Naive translation
approaches (overwriting `innerHTML` or `element.textContent`) break React
because they invalidate the virtual-DOM diff and often detach event
listeners.

This extension mutates two narrow surfaces:

1. **Text node `nodeValue`.** A `TreeWalker` filtered to `SHOW_TEXT` visits
   every text node in the subtree; if the trimmed content exactly matches a
   key in the active dictionary, we rewrite just the text. Element nodes
   and React-owned event handlers are never touched.
2. **An attribute allowlist.** `placeholder`, `title`, `aria-label`,
   `aria-placeholder`, `aria-description`, and `alt` are translated in
   place via `setAttribute`. This covers form placeholders, tooltips,
   screen-reader labels, and the ARIA surfaces that inline validation /
   error messages ride on. Structural attributes (`class`, `id`, `data-*`,
   event handlers) are left alone.

A `MutationObserver` watches `childList`, `characterData`, and attribute
changes filtered to the allowlist. When React re-renders, new nodes and
changed attributes are re-translated automatically. Bursts of mutations
are batched with `requestAnimationFrame` so we don't thrash during rapid
re-renders.

**Lookup normalization** (`content.js:normalizeKey`). Before lookup, the
trimmed string is normalized, and dictionary keys get the same treatment
when the dictionary loads, so formatting quirks on either side can't cause
a miss:

- **Quotes:** `‘ ’ ʼ` → `'` and `“ ”` → `"`. "what's" with U+2019 hits the
  key "what's" with U+0027, and vice versa.
- **Whitespace:** any run of spaces, NBSPs, or newlines collapses to one
  space. Highcharts pads single-digit days (`Aug  1`, two spaces); this
  is what lets them match the date patterns.

Output keeps the user-visible original surroundings (we splice the
translated value back into the un-normalized raw). The missed-string
ledger records the normalized form, so whitespace and quote variants of
one string share a row.

**Case-insensitive fallback.** If there's no exact match, lookup retries
ignoring case, so "Data feeds" uses the "Data Feeds" entry. OneSignal
periodically moves UI copy between Title Case and sentence case, and this
keeps existing entries working through those changes. Two guards:

- **ALL-CAPS strings never fold.** SMS protocol keywords (`STOP`,
  `CANCEL`, `YES`, `HELP`, `START`) stay English while their Title Case
  twins translate.
- **Lowercase-initial strings never fold.** They're usually mid-sentence
  fragments, where a capitalized translation would read wrong.

Order of resolution: exact match → case-insensitive match → patterns.

**Extension-context guard.** When Chrome reloads the extension (load-
unpacked refresh, version bump, browser update), content scripts on
already-loaded pages keep running but every `chrome.*` call throws
`"Extension context invalidated"`. The script detects this via
`chrome.runtime.id` and tears itself down — disconnects the observer,
clears pending timers, drops queued nodes — so the page doesn't error-
spam. Page reload restores fresh translation.

## Translation Engineering

Translation work in this repo is governed by four artifacts:

- **`STYLE_GUIDE.md`** — the global rules. Resolves the most common
  tension (consistency vs UI-role-aware variation) explicitly: same
  English source + same UI role = same translation. Defines the role
  taxonomy (button / label / heading / tooltip / status / empty-state /
  nav / a11y / placeholder).
- **`glossary.json`** — locked English-to-target mappings for ~68
  high-frequency terms (Journey, Segment, Subscription, Notification,
  Save/Send/Delete/etc., status states, channel names). Values can be
  a single string or an array of acceptable forms — the array form
  covers grammatical variants like Spanish `Filtrar` (verb) /
  `Filtro` (noun) both being correct for "Filter" depending on
  context. Per-term `_skip_keys` lists exempt specific source strings
  where the term appears in a different sense (e.g. Twilio Segment
  the company vs OneSignal Segment the feature).
- **`style/<lang>.md`** — per-language addenda. Each one codifies the
  language-specific decisions the global guide defers:
  - `style/ja.md`: 体言止め for buttons / labels / status; です／ます
    for tooltips and full sentences. 全角 punctuation rules. Length
    budgets.
  - `style/es.md`: LATAM-neutral lexicon. tú (never usted, never vos).
    Buttons in infinitive form. Required `¿` / `¡` opening punctuation.
  - `style/pt.md`: pt-BR (never pt-PT). você (never tu). Salvar /
    Excluir / Configurações (BR; not Guardar / Apagar / Ajustes).
  - `style/ko.md`: 합쇼체 for tooltips and long copy. 명사형 for
    buttons. Never 해요체. Length budgets target ≤ 6 chars for
    button labels.
- **`CLAUDE.md`** — always-loaded project instructions for AI-assisted
  edits. Routes future sessions to the style guide and glossary
  before they touch `languages.json`.

### Validator

`./validate.py` checks four mechanical rules:

1. **Glossary** — every entry whose English source contains a glossary
   term must have at least one of the locked target form(s) in every
   language's translation (case-insensitive substring).
2. **Pattern regex** — each pattern's `match` compiles as valid regex.
3. **Pattern capture** — every `{N}` in a pattern template points to a
   real capture group in the regex.
4. **Curly quotes** — output translation values use ASCII straight
   quotes (the dashboard side is normalized at lookup; the dict stays
   ASCII for portability).

Plus an informational `untranslated` report — entries where target ==
English source. Often intentional for brand names (`API`, `Android`,
`A/B`) but worth a glance.

```sh
./validate.py             # full output, exits non-zero on violations
./validate.py --quiet     # totals only
./validate.py --limit 0   # print every violation, no truncation
```

**Required to pass before commit:** `Blocking: 0 violation(s)`.

## File Map

```
manifest.json    Manifest V3 config, scoped to dashboard.onesignal.com
languages.json   Exact-match dictionary + regex patterns, per language
content.js       Text-node walker, attribute allowlist, MutationObserver, missed-string tracker
background.js    Service worker: localized right-click menu, pre-filled Google Form, daily ledger batch POST
popup.html       Extension popup: language picker, ledger opt-in, queue link
popup.js         Saves language, manages opt-in, first-run disclosure
queue.html       Full-page viewer for the local missed-string queue
queue.js         Reads chrome.storage.local, renders by lang/path, manual send/clear
styles.css       CJK-friendly typography (line-height, font stack)

CLAUDE.md        Always-loaded instructions for AI-assisted edits
STYLE_GUIDE.md   Global translation rules (UI roles, quotes, brand handling)
glossary.json    Locked English-to-target term mappings (with grammatical alts)
style/<lang>.md  Per-language addenda (register, punctuation, length budgets)
validate.py      Mechanical conformance check; must report 0 blocking violations
CHANGELOG.md     Per-version release notes
PRIVACY.md       Public privacy policy linked from the Chrome Web Store listing
_locales/        Chrome i18n short strings for the manifest name + description (one dir per browser locale)
store-listing/   Long-form Chrome Web Store marketing description, one .md per locale, paste-ready for the Developer Dashboard
tools/           Weekly ledger review: triage.js, regress.js, engine.js (runs content.js outside the browser), WEEKLY_REVIEW.md
.gitattributes   Keeps dev-only files out of GitHub's "Download ZIP" (the Web Store package)
```

Everything below the blank line in the map is development-only. GitHub's
**Download ZIP** leaves those files out (`export-ignore` in
`.gitattributes`), so the zip contains only what the extension loads at
runtime and can be uploaded to the Chrome Web Store as-is. When you add a
new dev-only file or folder, add it to `.gitattributes`.

## Versioning

Releases ship through the Chrome Web Store. The maintainer uploads the
Download ZIP, and the new version goes live for every user as soon as
Google approves it. Store installs update automatically. The `version`
field in `manifest.json` and `CHANGELOG.md` record what each release
changed. We follow semver — see [CLAUDE.md](./CLAUDE.md#versioning) for
the bump rules and changelog conventions.

For local development, Chrome doesn't auto-update unpacked extensions.
After pulling new code, reload the extension at `chrome://extensions`; the
version number on the extension card tells you which build is loaded.

## Known Limitations

- **Exact-match + regex patterns only** (with case- and
  whitespace-insensitive matching — see "Lookup normalization"). "Settings"
  is translated, but "Project Settings" is not unless you add it as its
  own key. This
  prevents partial-substring corruption (e.g. translating "Settings"
  inside a URL fragment). Dynamic strings (`Sent 1234 messages`) need a
  regex pattern — see the patterns section above.
- **Short strings may collide.** A key like "Send" will translate every
  standalone "Send" in the DOM — including attributes. Prefer longer,
  context-specific keys where possible.
- **Browser-native validation messages are not translated.** Messages
  produced by the browser itself (e.g. the default tooltip on a `required`
  field) are controlled by the browser locale, not the DOM, so the
  extension cannot reach them. App-rendered error text is covered.
- **Free-form product copy** (long paragraphs, marketing text) is out of
  scope for exact-match / regex and isn't covered. Post-V1 roadmap may
  add an LLM fallback, but the ledger should tell us whether that's
  actually worth the cost.
- **Charts (SVG) are mostly not translated.** Highcharts (and any
  other `<svg>`-based chart library) replaces its DOM subtree on
  re-render in ways the MutationObserver races inconsistently —
  partial translation reads worse than consistent English. The
  translator skips the entire `<svg>` subtree *with one exception*:
  Highcharts legend text inside `.highcharts-legend` continues to
  translate, because the legend is stable (toggling series visibility
  only restyles, doesn't replace the text). Net effect: chart axis
  labels, tooltips, and accessibility metadata stay in English; the
  legend keeps translating.
- **`/super-user/*` paths are ignored.** The OneSignal-internal admin
  tool isn't customer-facing and contains only UGC (org names, customer
  emails, account metadata). Translation and ledger reporting are both
  disabled on those paths.

## Development

No build step. Edit source files, then click the reload icon on the
extension card in `chrome://extensions`.

## License

MIT.
