// React-safety: mutate only Text nodes' nodeValue and a narrow allowlist of
// user-facing attributes (placeholder, title, aria-label, aria-placeholder,
// alt). Never touch innerHTML, element.textContent, event handlers, or
// structural attributes — React owns those and will clobber us or detach
// event listeners. The allowlist covers placeholders, tooltips, and the ARIA
// surfaces that screen-reader-announced error messages ride on.

(() => {
  const DEFAULT_LANG = "en";
  // TEXTAREA: its text node is whatever the user typed (the AI assistant
  // prompt box, message body editors). Never translate it, and never
  // report it to the ledger.
  const SKIP_PARENT_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA"]);

  // Surfaces the extension deliberately leaves in English: no translation,
  // no ledger reporting.
  //   - OneSignal AI: the side panel, the full-page chat, the history
  //     dropdown (portaled outside the panel), the top-bar AI button, and
  //     the composer + starter prompts + disclaimer footer on Home. The
  //     Home greeting and Recommendations card are NOT in here — they're
  //     ordinary page copy and stay translated.
  //   - Promo cards (PromoBanner) and the Home MCP callout strip:
  //     short-lived marketing copy that OneSignal rewrites and A/B tests
  //     constantly, so translating it is a treadmill.
  // Styled-component class prefixes (and one data-testid) set by the
  // dashboard's app code, so closest() is stable across builds.
  const EXCLUDED_SURFACE_SELECTOR = [
    "[data-testid='chat-agent-panel']",
    "[class*='ChatPage__']",
    "[class*='ChatConversation__']",
    "[class*='ChatHistoryDropdown__']",
    "[class*='ChatTriggerButton__']",
    "[class*='ChatDisclaimerFooter__']",
    "[class*='HomePage__ComposerShell']",
    "[class*='HomePage__ComposerActionsColumn']",
    "[class*='McpConnectorCallout__']",
    "[class*='PromoBanner__']",
  ].join(",");
  // The AI button's hover tooltips render in a portal with no AI-specific
  // ancestor, so they're matched by exact text instead.
  const EXCLUDED_STRINGS = new Set(["Open OneSignal AI", "Close OneSignal AI"]);
  function isInExcludedSurface(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(EXCLUDED_SURFACE_SELECTOR);
  }
  const TRANSLATABLE_ATTRS = [
    "placeholder",
    "title",
    "aria-label",
    "aria-placeholder",
    "aria-description",
    "alt",
  ];

  let dictionaries = {};
  let activeLang = DEFAULT_LANG;
  let lookup = new Map();
  // Lowercased key -> translation, for the case-insensitive fallback in
  // translateString. Only holds keys that pass isCaseFoldable.
  let lookupCaseFolded = new Map();
  let compiledPatterns = [];
  let observer = null;
  let pendingNodes = new Set();
  let rafId = 0;

  // Missed-string ledger: records English strings the translator couldn't
  // resolve (neither exact-match nor pattern). Kept locally regardless of
  // opt-in; background.js gates whether it leaves the machine.
  const missedSession = new Map();
  // Strings we successfully translated this session — don't re-log them as
  // missed when the MutationObserver fires on our own DOM writes.
  const recentTranslations = new Set();
  const MISSED_SEEN_THRESHOLD = 1;
  const MISSED_FLUSH_DEBOUNCE_MS = 5000;
  const MISSED_MIN_LEN = 3;
  const MISSED_MAX_LEN = 200;
  const MISSED_PII_RE = /@|\/\/|[0-9]{6,}|[A-Za-z0-9+/=]{32,}/;
  // Full UUIDs, plus the truncated forms tables and tooltips show with an
  // ellipsis, cut anywhere after the first group:
  // 'f4ce18c4-629d-4ae0-88f8-af01cd...', '0247cf5b-91fa-4b53-8...'.
  const MISSED_UUID_RE = /^[0-9a-f]{8}-([0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|[0-9a-f-]{0,27}(\.\.\.|…)$)/i;
  // Slash-style timestamps with optional time component: '4/28/26, 4:24:40 PM',
  // '4/28/2026, 4:24:40 PM', plus ISO 8601.
  const MISSED_TIMESTAMP_RE = /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d|^\d{4}-\d{2}-\d{2}T\d{2}:/;
  const MISSED_TIMEZONE_RE = /^[A-Z][a-zA-Z_]+\/[A-Z]/;
  const MISSED_COUNTRY_RE = /^[A-Z]{2}$/;
  // Snake_case / kebab customer attribute names: cupon_code, new_user, etc.
  const MISSED_ATTR_NAME_RE = /^[a-z][a-z0-9]*([_-][a-z0-9]+)+$/;
  // IPv6 addresses: 2600:1700:2990:f630:..., including groups shorter than
  // four digits ('2804:18:7899:...') and '::' compression.
  const MISSED_IPV6_RE = /^[0-9a-f]{1,4}:[0-9a-f]{0,4}:[0-9a-f]{0,4}:/i;
  // Markdown link: [text](url)
  const MISSED_MARKDOWN_LINK_RE = /^\[.+\]\(.+\)$/;
  // OS + subscriber count: 'macOS (145)', 'Windows (147)', 'Linux x86_64 (129)'
  const MISSED_OS_COUNT_RE = /^(macOS|Windows|iOS|Android|Linux\b.*)\s*\(\d+\)$/;
  // Day-of-week-prefixed chart labels: 'Mon, Apr 7', 'Fri Apr 10 (UTC)',
  // and 'Wed Apr 22 (UTC):' (Highcharts series tooltips often include a
  // trailing colon before the value list).
  const MISSED_CHART_TOOLTIP_RE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(,\s|\s\w+\s\d+\s\(UTC\):?$)/;
  // Anything starting 'Apr 1, 2026' (full ISO-style date with year) — covers
  // bare dates, 'Apr 1, 2026 - Apr 30, 2026' ranges, 'Apr 23, 2026 1:04 PM'
  // timestamps, and 'Apr 1, 884. Total subscribed.' Highcharts data labels.
  const MISSED_CHART_DATA_RE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d+,\s\d{2,4}/;
  // Bare 'Month Day' chart axis labels (no year, no day-of-week prefix):
  // 'May 8', 'Apr 28', 'January 14'. Highcharts emits these as x-axis
  // ticks. Distinct from MISSED_CHART_DATA_RE which requires the year.
  const MISSED_BARE_MONTH_DAY_RE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|January|February|March|April|May|June|July|August|September|October|November|December)\s\d{1,2}$/;
  // Last alternative: Highcharts per-point screen-reader labels shaped
  // '<category>, <value>. <series>.' — 'Email, 0. Total.'
  const MISSED_CHART_META_RE = /^(Line chart with|Bar chart with \d+ data series?\.$|The chart has \d|Created with Highcharts|Chart\. Highcharts|Toggle series visibility|End of interactive chart\.|Interactive chart$|Empty chart$|Chart with \d+ data points?\.$|.+, line \d+ of \d+ with \d+ data points\.|.+, bar series \d+ of \d+ with \d+ bars?\.|[^,]{1,40}, [\d,.]+[kKMB]?\. [A-Z][^.]{0,40}\.$)/;
  // Chart y-axis numeric labels with magnitude suffix: '40.0k', '1.6M',
  // '500.0k', '7.0k'. Always digits + optional decimals + k/M/B. Not UGC
  // and not translatable copy — pure chart chrome. Also the parenthesized
  // form provider tables use for volumes: '(70k)', '(45.9k)'.
  const MISSED_METRIC_MAGNITUDE_RE = /^(\d+(\.\d+)?[kKmMbB]|\(\d+(\.\d+)?[kKmMbB]\))$/;
  // Percentage with a parenthetical count: '12.4% (1.4k)', '3% (27)'.
  // Stat-card values, not copy.
  // Also the signed trend form: '18.69% (-1.8k)', '4% (+120)'.
  const MISSED_PERCENT_METRIC_RE = /^\d+(\.\d+)?% \([+-]?[\d.,]+[kKmMbB]?\)$/;
  // Hex color values shown in the in-app message detail table: '#FFF',
  // '#051B2C', '#424D57FF'.
  const MISSED_HEX_COLOR_RE = /^#([0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;
  // Opaque random IDs and push tokens: 'eHcFq7s2WFFT9KsUpPyz',
  // '4Sqk3s_sSZhirBTDYoFw', FCM tokens ('egc2…:APA91b…'). No spaces,
  // 16+ chars, mixing upper, lower, and digits — no UI string looks
  // like that.
  const MISSED_RANDOM_ID_RE = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9_:-]{16,}$/;
  // Text already in a CJK script (Hangul, kana, Han). Mostly AI-assistant
  // replies written in the user's language, which contain enough Latin
  // ('Journey', 'Braze') to pass the [A-Za-z] check. Never an English
  // source string.
  const MISSED_CJK_RE = /[぀-ヿ㐀-䶿一-鿿가-힯]/;
  // Browser-tab titles shown in tooltips: 'Journeys · OneSignal',
  // 'Home · <app name>'. The page name half is already translated
  // where it appears on its own.
  const MISSED_PAGE_TITLE_RE = /^[^·]{1,80} · [^·]{1,80}$/;
  // Input format hints that read the same in every language: the
  // '#RRGGBB' color-picker placeholder and a bare '(UTC)' suffix.
  const MISSED_FORMAT_HINT_RE = /^(#R{1,2}G{1,2}B{1,2}(A{1,2})?|\((UTC|GMT)\))$/;
  const MISSED_FULL_DATE_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d+,\s+\d{4}$/;
  // JS Date.toString() output as it appears verbatim in some dashboards:
  // 'Wed Jun 03 2026', 'Sat May 30 2026', 'Mon May 11 2026'. Day-of-week
  // prefix + month abbreviation + zero-padded day + 4-digit year.
  const MISSED_DAY_MONTH_DATE_RE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{1,2}\s\d{4}$/;
  // Verbose timestamp with ordinal day + AM/PM: 'December 18th 2025, 1:14 pm',
  // 'June 1st 2026, 10:30 AM'. Appears on activity / audit-log timestamp
  // cells in some surfaces.
  // Also the 24-hour / with-seconds variants: 'November 24th 2026, 14:50:29',
  // 'December 3rd 2026 5:05:01 pm'.
  const MISSED_VERBOSE_TIMESTAMP_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(st|nd|rd|th)\s+\d{4},?\s+\d{1,2}:\d{2}(:\d{2})?\s*(am|pm|AM|PM)?$/;
  // JavaScript Date.toString() leaking into the UI:
  // 'Mon Nov 30 2026 17:20:11 GMT+0800'.
  const MISSED_JS_DATE_RE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{1,2}\s\d{4}\s\d{2}:\d{2}:\d{2}\sGMT[+-]\d{4}/;
  // File sizes from the CSV importer and uploaders: '2.63 MB /', '96.9 KB',
  // '0.00B /'.
  const MISSED_FILE_SIZE_RE = /^[\d.,]+\s?(B|KB|MB|GB)(\s\/)?$/;
  // Compact durations in tables: '36s', '1h 49s', '2m 5s'.
  const MISSED_DURATION_RE = /^(\d+h\s)?(\d+m\s)?\d+s$/;
  // Country picker rows: 'Japan (JP)', 'Dominican Republic (DO)', plus the
  // ISO long forms with commas, accents and inner parentheses:
  // 'Korea, Republic of (KR)', 'Côte d'Ivoire (CI)', 'Åland Islands (AX)',
  // 'Cocos (Keeling) Islands (CC)'.
  const MISSED_COUNTRY_OPTION_RE = /^\p{Lu}[\p{L} .,'()-]{1,60} \([A-Z]{2}\)$/u;
  // A/B split labels ('A: 50%') and JS values rendered by mistake.
  const MISSED_VALUE_NOISE_RE = /^([A-Z]: \d{1,3}%|undefined|null|NaN|\[object Object\]|chartMetric|Button-\d+)$/;
  // Bare timezone offsets and 'Local (GMT-N):' labels emitted by chart
  // tooltips. Not translatable — pure metadata for date axis context.
  const MISSED_GMT_OFFSET_RE = /^(Local\s\()?GMT[+-]\d{1,2}(\):?$|$)/;
  // Mobile device names with parenthetical OS version digits:
  // 'Samsung Galaxy Tab A8 (14)', 'Redmi Note 14 (15)', 'Motorola moto g05 (15)'.
  // Distinct from MISSED_DEVICE_VERSION_RE which requires multi-part versions.
  // These are pulled from analytics user-agent fingerprints, never UI strings.
  // Also catches bare vendor model codes with no brand-name prefix:
  // 'SM-S948B (16)' (Samsung), 'CPH2451 (14)' (OPPO), 'V2312A (15)' (vivo).
  // Shape: 1-3 uppercase letters, optional hyphen, then alphanumerics —
  // matched case-sensitively inside the alternation so ordinary
  // capitalized words ('Home (3)') don't qualify.
  const MISSED_MOBILE_DEVICE_RE = /^(?:(?:[Ss]amsung|[Rr]edmi|[Xx]iaomi|[Mm]otorola|[Gg]oogle|[Aa]pple|[Oo]ne[Pp]lus|[Rr]ealme|[Oo]ppo|[Vv]ivo|[Hh]uawei|[Nn]okia|[Ss]ony|LG)\s.+|[A-Z]{1,3}-?[A-Z0-9]*[0-9][A-Z0-9]*)\s\(\d{1,3}\)$/;
  // Bare device model names with no OS-version suffix, from the
  // subscription and test-device tables: 'iPhone 14 Pro Max', 'iPhone XR',
  // 'Samsung Galaxy S24 Ultra', 'Google Pixel 7a', and Android emulator
  // builds like 'sdk_gphone64_arm64 (15)'.
  const MISSED_DEVICE_MODEL_RE = /^(?:(?:iPhone|iPad|iPod)(?: (?:[0-9A-Z][0-9a-zA-Z]{0,3}|mini))*|(?:Samsung Galaxy|Google Pixel)(?: [0-9A-Za-z+]{1,8})+|sdk_g?phone\w*(?: \(\d{1,3}\))?)$/;
  // Device names the two filters above miss: brand-doubled Android
  // fingerprints ('Xiaomi Xiaomi 15', 'Redmi Redmi Note 13', 'Honor HONOR
  // X6a', 'LGE LG G8 ThinQ™'), brands glued to the model ('OnePlus8Pro',
  // 'OnePlus8Pro (11)'), other OEMs ('Infinix SMART Series'), Apple
  // marketing names ('iPad Pro 11 inch 4th Gen (WiFi)', 'iPad (2017)') and
  // a bare 'Simulator iPhone'. The brand list leaves out Google, Apple and
  // Samsung so UI copy like 'Google Android (FCM) configuration' still reports.
  const MISSED_DEVICE_NAME_RE = /^(?:(?:Xiaomi|Redmi|Honor|HONOR|Infinix|LGE|OnePlus|OPPO|vivo|realme|HUAWEI|Huawei|TECNO|Tecno|itel|Motorola|motorola)(?:\s.+|[0-9A-Z]\w*(?:\s\(\d{1,3}\))?)|(?:iPad|iPhone|iPod)(?: (?:Pro|Air|mini|Plus|Max))*(?: [\d.]+[- ]inch)?(?: \d+(?:st|nd|rd|th) Gen)? \([^)]{1,30}\)|Simulator (?:iPhone|iPad))$/;
  // Font-picker preview sample text ('abc def ghi jkl mno pqr stu').
  const MISSED_FONT_SAMPLE_RE = /^abc def ghi jkl\b/;
  // 1-3 character stubs left by CSS ellipsis truncation ('De…').
  const MISSED_TRUNCATED_STUB_RE = /^\S{1,3}…$/;
  // Raw FCM API errors echoed in delivery details
  // ("Permission Denied: Permission 'cloudmessaging.messages.create'...").
  const MISSED_FCM_ERROR_RE = /^Permission Denied: Permission '/;
  // SMTP bounce responses shown on email delivery rows:
  // '5.5.0 Requested action not taken: mailbox unavailable (...)'.
  const MISSED_SMTP_RESPONSE_RE = /^[245]\.\d{1,3}\.\d{1,3}\s.*\b(mailbox|action|recipient|rejected|blocked|denied|unavailable|quota)\b/i;
  // Integration-marketplace descriptions: marketing copy describing each
  // 3rd-party data source. Always starts with the brand name and includes
  // 'is a/an' or 'provides' / 'offers' / 'turns' / 'helps' — verbose copy
  // that changes frequently upstream and isn't worth ledger churn.
  // Length-gated to avoid catching short UI labels with similar verbs.
  // The brand part also allows '/' ('Google Cloud Pub/Sub') and one
  // trailing parenthetical ('PostgreSQL (often referred to as Postgres)').
  const MISSED_INTEGRATION_BLURB_RE = /^[A-Z][\w &.()/]{1,40}(\s\([^)]{1,40}\))?\s(is\s(an?\s)?|provides\s|offers\s|turns\s|helps\s).+\.$/;
  // Liquid template syntax leaking through DOM: '{{ user.external_id }}',
  // 'Hi {{ first_name | default: "there" }}', '{% if x %}'.
  const MISSED_LIQUID_RE = /\{\{|\}\}|\{%|%\}/;
  // Device names with parenthetical multi-part version: 'Simulator iPhone
  // (26.2)', 'macOS (26.2)', 'Google emulator (15.4)'. Bare 'X (N)' tab
  // counters are translated by patterns, so anything left ending in
  // '(N.M[.K])' is a UGC device label.
  const MISSED_DEVICE_VERSION_RE = /\s\(\d+(\.\d+)+\)$/;
  // External ID / OneSignal ID label with appended value:
  // 'External ID: api-jon', 'OneSignal ID: d4938515-…'.
  const MISSED_EXTERNAL_ID_RE = /^(External ID|OneSignal ID):\s/;
  // Embedded 3rd-party widget chrome we never own and shouldn't track.
  // Includes Intercom (the support chat we use), Hotjar's _hjSafeContext
  // probe, and Claude in Chrome — a browser-extension overlay that
  // injects 'Claude is active in this tab group' and 'Open chat' into
  // pages it's active on. Those aren't OneSignal UI.
  // 'Intercom ...' matches any label the widget prefixes with its brand
  // name ('Intercom Live Chat', 'Intercom live chat tour') — all of it is
  // their chrome, none of it ours to translate.
  const MISSED_THIRD_PARTY_RE = /^(Intercom\b.*|Open Intercom Messenger|_hjSafeContext|Claude is active in this tab group|Open chat)$/;
  // Bare OneSignal brand references that show up across many pages
  // (footers, links, version strings) and aren't translatable copy.
  // Compound feature names like "OneSignal AI" / "OneSignal ID" are
  // already in the dictionary so they translate; this only filters
  // exact-match standalone brand mentions.
  const MISSED_ONESIGNAL_BRAND_RE = /^OneSignal(\.com)?$/;
  // SOH separator for composite ledger keys: no UI string will contain it.
  const MISSED_KEY_SEP = "";
  // The build that saw each missed string, stored in its ledger key.
  // background.js sends the ledger in batches that can straddle an update,
  // so stamping at send time would label old-build misses with the new
  // version. Empty if the context is already gone — background.js then
  // falls back to its own version, the pre-1.13.3 behavior.
  const EXTENSION_VERSION = (() => {
    try {
      return chrome.runtime.getManifest().version || "";
    } catch (e) {
      return "";
    }
  })();
  let missedFlushTimer = 0;

  // Chrome MV3 invalidates the extension context when the extension is
  // reloaded (load-unpacked refresh, version bump, browser update). The
  // content script keeps running on already-loaded pages but every chrome.*
  // call throws "Extension context invalidated". Once that happens we
  // disconnect the observer and stop scheduling work — there's no recovery
  // without a page reload.
  function isExtensionAlive() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function isContextInvalidatedError(err) {
    return (
      err &&
      typeof err.message === "string" &&
      err.message.includes("Extension context invalidated")
    );
  }

  function teardown() {
    stopObserver();
    if (missedFlushTimer) {
      clearTimeout(missedFlushTimer);
      missedFlushTimer = 0;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    pendingNodes = new Set();
    missedSession.clear();
  }

  function isInsideSkippedSvgZone(el) {
    // True if el is inside an <svg> subtree but outside the Highcharts
    // legend allowlist. Used to skip chart axis labels and per-data-point
    // aria-labels (which re-render on filter/zoom and pollute the ledger
    // with rows like "May 2025, 7. Unsubscribed.") while keeping the
    // legend ("Delivered", "Confirmed receipt", "Clicked", etc.)
    // translatable. The legend is stable — toggling series visibility
    // only changes its text-decoration style, not its text content.
    //
    // - el == <svg> itself: false (let walks descend to find the legend)
    // - el inside .highcharts-legend (or the element itself): false
    // - el inside <svg> but not in the legend: true
    // - el outside any <svg>: false
    if (!el || !el.closest) return false;
    const svg = el.closest("svg");
    if (!svg || svg === el) return false;
    return !el.closest(".highcharts-legend");
  }

  function shouldSkip(textNode) {
    const parent = textNode.parentNode;
    if (!parent || parent.nodeType !== Node.ELEMENT_NODE) return true;
    if (SKIP_PARENT_TAGS.has(parent.tagName)) return true;
    if (parent.isContentEditable) return true;
    if (isInsideSkippedSvgZone(parent)) return true;
    if (isInExcludedSurface(parent)) return true;
    return false;
  }

  function applyPattern(trimmed) {
    for (const { re, template } of compiledPatterns) {
      const m = trimmed.match(re);
      if (m) return template.replace(/\{(\d+)\}/g, (_, i) => m[+i] ?? "");
    }
    return null;
  }

  // Normalize typographic quotes to ASCII before lookup. The dashboard
  // renders curly apostrophes/quotes ('what's ahead', "Hi there") in some
  // copy and straight ones elsewhere — without this, "what's" with U+2019
  // would miss "what's" with U+0027 in the dictionary even though the
  // strings are visually identical.
  function normalizeQuotes(s) {
    return s
      .replace(/[‘’ʼ]/g, "'")
      .replace(/[“”]/g, '"');
  }

  // Lookup-key form of a string: quotes normalized as above, plus every
  // whitespace run (double spaces, NBSP, newline + indentation) collapsed
  // to one space. Applied to BOTH dictionary keys at load and page text at
  // lookup, so formatting quirks on either side can't cause a miss.
  // Highcharts pads single-digit days ('%e' format), rendering 'Aug  1'
  // with two spaces — which slipped past both the date pattern and the
  // ledger's month-day filter before this.
  function normalizeKey(s) {
    return normalizeQuotes(s).replace(/\s+/g, " ");
  }

  // Case-insensitive fallback eligibility. OneSignal periodically moves
  // UI copy between Title Case and sentence case ('Data Feeds' -> 'Data
  // feeds'); the fallback lets an existing entry keep matching. Limited to
  // strings that start uppercase and contain a lowercase letter:
  //   - ALL-CAPS strings are excluded because SMS protocol keywords
  //     (STOP, CANCEL, YES, HELP, START) deliberately stay English while
  //     their Title Case twins translate.
  //   - Lowercase-initial strings are excluded because they're usually
  //     mid-sentence fragments, where a capitalized translation reads wrong.
  function isCaseFoldable(s) {
    return /^[A-Z]/.test(s) && /[a-z]/.test(s);
  }

  // Exact match, then the case-insensitive fallback.
  function lookupKey(key) {
    let translated = lookup.get(key);
    if (translated === undefined && isCaseFoldable(key)) {
      translated = lookupCaseFolded.get(key.toLowerCase());
    }
    return translated;
  }

  function translateString(raw, context) {
    if (typeof raw !== "string" || !raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const key = normalizeKey(trimmed);
    if (EXCLUDED_STRINGS.has(key)) return null;
    let translated = lookupKey(key);
    // Trailing-colon fallback: 'Impressions:' reuses the 'Impressions'
    // entry. The dashboard adds and drops label colons freely, and each
    // variant used to need its own dictionary key.
    if (translated === undefined && key.length > 1 && key.endsWith(":")) {
      const base = lookupKey(key.slice(0, -1).trimEnd());
      if (base !== undefined) translated = base + (/^zh/.test(activeLang) ? "：" : ":");
    }
    if (translated === undefined) translated = applyPattern(key);
    if (translated === undefined || translated === null) {
      // Context (e.g. the source text node) lets trackMissed apply
      // DOM-aware filters — skip ledger reporting for text in the
      // Name column of a table, etc. — without affecting whether we
      // attempt translation at all. Translation is unconditional;
      // ledger reporting is opinionated. Report the normalized key so
      // whitespace/quote variants of one string collapse to one row.
      trackMissed(key, context);
      return null;
    }
    recentTranslations.add(translated);
    const leading = raw.slice(0, raw.indexOf(trimmed));
    const trailing = raw.slice(raw.indexOf(trimmed) + trimmed.length);
    return leading + translated + trailing;
  }

  function couldBeUI(s) {
    if (s.length < MISSED_MIN_LEN || s.length > MISSED_MAX_LEN) return false;
    if (MISSED_PII_RE.test(s)) return false;
    if (MISSED_UUID_RE.test(s)) return false;
    if (MISSED_TIMESTAMP_RE.test(s)) return false;
    if (MISSED_TIMEZONE_RE.test(s)) return false;
    if (MISSED_COUNTRY_RE.test(s)) return false;
    if (MISSED_ATTR_NAME_RE.test(s)) return false;
    if (MISSED_IPV6_RE.test(s)) return false;
    if (MISSED_MARKDOWN_LINK_RE.test(s)) return false;
    if (MISSED_OS_COUNT_RE.test(s)) return false;
    if (MISSED_CHART_TOOLTIP_RE.test(s)) return false;
    if (MISSED_CHART_DATA_RE.test(s)) return false;
    if (MISSED_BARE_MONTH_DAY_RE.test(s)) return false;
    if (MISSED_METRIC_MAGNITUDE_RE.test(s)) return false;
    if (MISSED_PERCENT_METRIC_RE.test(s)) return false;
    if (MISSED_HEX_COLOR_RE.test(s)) return false;
    if (MISSED_RANDOM_ID_RE.test(s)) return false;
    if (MISSED_CJK_RE.test(s)) return false;
    if (MISSED_PAGE_TITLE_RE.test(s)) return false;
    if (MISSED_FORMAT_HINT_RE.test(s)) return false;
    if (MISSED_CHART_META_RE.test(s)) return false;
    if (MISSED_FULL_DATE_RE.test(s)) return false;
    if (MISSED_DAY_MONTH_DATE_RE.test(s)) return false;
    if (MISSED_VERBOSE_TIMESTAMP_RE.test(s)) return false;
    if (MISSED_JS_DATE_RE.test(s)) return false;
    if (MISSED_FILE_SIZE_RE.test(s)) return false;
    if (MISSED_DURATION_RE.test(s)) return false;
    if (MISSED_COUNTRY_OPTION_RE.test(s)) return false;
    if (MISSED_VALUE_NOISE_RE.test(s)) return false;
    if (MISSED_GMT_OFFSET_RE.test(s)) return false;
    if (MISSED_LIQUID_RE.test(s)) return false;
    if (MISSED_DEVICE_VERSION_RE.test(s)) return false;
    if (MISSED_MOBILE_DEVICE_RE.test(s)) return false;
    if (MISSED_DEVICE_MODEL_RE.test(s)) return false;
    if (MISSED_DEVICE_NAME_RE.test(s)) return false;
    if (MISSED_FONT_SAMPLE_RE.test(s)) return false;
    if (MISSED_TRUNCATED_STUB_RE.test(s)) return false;
    if (MISSED_FCM_ERROR_RE.test(s)) return false;
    if (MISSED_SMTP_RESPONSE_RE.test(s)) return false;
    if (MISSED_EXTERNAL_ID_RE.test(s)) return false;
    if (MISSED_THIRD_PARTY_RE.test(s)) return false;
    if (MISSED_ONESIGNAL_BRAND_RE.test(s)) return false;
    if (MISSED_INTEGRATION_BLURB_RE.test(s)) return false;
    if (recentTranslations.has(s)) return false;
    if (/^\d+$/.test(s)) return false;
    if (!/[A-Za-z]/.test(s)) return false;
    return true;
  }

  function onAppSelectorPage() {
    // /apps is the org/app selector — strings there are UGC app names.
    const p = window.location.pathname;
    return p === "/apps" || p === "/apps/";
  }

  // Chrome's built-in Google Translate marks <html> with translated-ltr /
  // translated-rtl and rewrites text in <font> wrappers. Everything the
  // ledger would see is then Google's output (and its own rating popup),
  // not dashboard English, so skip ledger reporting while it's active.
  function pageMachineTranslated() {
    const cl = document.documentElement && document.documentElement.classList;
    return !!cl && (cl.contains("translated-ltr") || cl.contains("translated-rtl"));
  }

  function onSuperUserPage() {
    // /super-user/* is the OneSignal-internal admin tool. It's not a
    // customer-facing surface; every text node there is UGC (org names,
    // user emails, account metadata). Skip translation AND ledger
    // reporting entirely on these paths.
    return (window.location.pathname || "").startsWith("/super-user");
  }

  // Headers (English source + active-language translations) that
  // identify a "Name / Title / ID"-style table column whose cells
  // contain user-defined record names. Built per language change.
  // Used by isInNameColumn() to suppress ledger reporting for those
  // cells — translation is still attempted (subtext patterns like
  // "Last Session greater than 168 hours ago" still translate), only
  // the missed-string ledger is filtered.
  const NAME_HEADER_SOURCE_TERMS = [
    "Name",
    "Title",
    "ID",
    "Identifier",
    "Labels",
    "External ID",
    "Email",
    "Tags",
    "Event name",
    "Destination URL",
    "Item name",
    "Key ID",
  ];
  // Header matching is case-insensitive — the same column may render as
  // "Item name" in one table and "Item Name" in another, and we don't
  // want to maintain both forms in the source list.
  let nameColumnHeaders = new Set();
  function buildNameColumnHeaders() {
    const headers = new Set();
    for (const term of NAME_HEADER_SOURCE_TERMS) {
      headers.add(term.toLowerCase());
      const translated = lookup.get(term);
      if (typeof translated === "string" && translated) {
        headers.add(translated.toLowerCase());
      }
    }
    nameColumnHeaders = headers;
  }

  // Per-table cache for "which columns are Name-style?" lookups.
  // A single table can have multiple matching columns — e.g. a Messages
  // table has both "Name" (column 0) and "Labels" (column 1), both
  // dominated by UGC. Computed from <thead> headers on first access.
  // WeakMap so entries release when React unmounts the table.
  const tableNameColumnsCache = new WeakMap();
  function findNameColumnIndices(table) {
    if (!table) return null;
    if (tableNameColumnsCache.has(table)) return tableNameColumnsCache.get(table);
    const indices = new Set();
    const headerRow = table.querySelector("thead tr") || table.querySelector("tr");
    if (headerRow) {
      const cells = headerRow.querySelectorAll("th, td");
      for (let i = 0; i < cells.length; i++) {
        const text = (cells[i].textContent || "").trim().toLowerCase();
        if (nameColumnHeaders.has(text)) {
          indices.add(i);
        }
      }
    }
    tableNameColumnsCache.set(table, indices);
    return indices;
  }

  function isInNameColumn(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    // Walk up to the nearest <td> (data cell). <th> headers don't get
    // skipped — we want column headers to translate normally.
    while (el && el.nodeType === Node.ELEMENT_NODE && el.tagName !== "TD") {
      if (el.tagName === "TABLE" || el.tagName === "TH") return false;
      el = el.parentNode;
    }
    if (!el || el.tagName !== "TD") return false;
    const cellIdx = el.cellIndex;
    if (typeof cellIdx !== "number" || cellIdx < 0) return false;
    const table = el.closest("table");
    if (!table) return false;
    const indices = findNameColumnIndices(table);
    return !!(indices && indices.has(cellIdx));
  }

  // Page chrome that's overwhelmingly UGC: the breadcrumb trail at the
  // top of every page (org name → app name → section) and the app/
  // account switcher in the top-right (app name + signed-in email).
  // Both render on essentially every page-load and dominate the ledger
  // with the same dozen org/app names per install. Translation isn't
  // suppressed — these are styled-component class prefixes from the
  // OneSignal dashboard, so the closest() match is robust to per-build
  // hash suffix changes.
  const UGC_CHROME_SELECTOR = [
    "[class*='BreadcrumbTrail__']",
    "[class*='BreadcrumbItem__']",
    "[class*='CleanSidebar__AppSwitcher']",
    "[class*='AppAccountDropdown']",
    // Device previews in the message composer render the customer's own
    // push copy, re-logged on every keystroke ('Hello w', 'Hello wo'…),
    // and the review table echoes the same values.
    "[class*='NotificationPresentation__']",
    "[class*='DetailTable__Value']",
    // Template picker cards: their aria-labels are 'Select <template
    // name>' / 'Preview <template name>'.
    "[class*='ImageCard__']",
  ].join(",");
  function isInUgcChrome(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(UGC_CHROME_SELECTOR);
  }

  // Auto-suggest popover. The dashboard renders one whenever the user
  // types into a property/tag/event-name input that suggests matches
  // from their own account data — by definition UGC. The styled-
  // component prefix `AutoSuggestPopoverMenu__` is set by the
  // dashboard's app code (so it's stable across builds), and it tags
  // both the <ul> menu container (MatchList) and each <li> option
  // (Match), so a single closest() reaches both. Translation still
  // runs through the popover; only ledger reporting is suppressed.
  const UGC_AUTOSUGGEST_SELECTOR = "[class*='AutoSuggestPopoverMenu__']";
  function isInUgcAutoSuggest(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(UGC_AUTOSUGGEST_SELECTOR);
  }

  // UGC-dominated sections — regions of the dashboard where the content
  // is overwhelmingly user-generated (template names, message names,
  // saved-segment names, etc.) and floods the ledger every time it
  // mounts. Same mental model as the table Name-column filter above:
  // a small allowlist of section identifiers (here, heading text) marks
  // the region, and everything inside is suppressed from ledger
  // reporting. Translation still runs.
  //
  // To add a new section: add the English heading text below. We match
  // against the source AND its active-language translation, so adding
  // the source to languages.json (which we already do for in-app copy)
  // is enough — no per-language entries needed here.
  const UGC_SECTION_HEADING_SOURCES = [
    "Start from a pre-built design",
  ];
  let ugcSectionHeadingTexts = new Set();
  function buildUgcSectionHeadingTexts() {
    const texts = new Set(UGC_SECTION_HEADING_SOURCES);
    for (const source of UGC_SECTION_HEADING_SOURCES) {
      const translated = lookup.get(source);
      if (typeof translated === "string" && translated) texts.add(translated);
    }
    ugcSectionHeadingTexts = texts;
  }
  // Walk up to N ancestors and at each level check whether one of the
  // section's *own direct-child* headings matches the allowlist (via
  // `:scope >`). We don't cache: the bounded walk + one direct-child
  // query per level is cheap, and not caching sidesteps any cold-cache
  // race with React's mount order. Sections in this codebase are
  // shallow; 8 levels is more than enough to reach the nearest heading.
  function isInUgcSection(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    let node = el;
    for (let i = 0; i < 8 && node && node.nodeType === Node.ELEMENT_NODE; i++) {
      if (node.querySelector) {
        const h = node.querySelector(
          ":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6",
        );
        if (h) {
          const text = (h.textContent || "").trim();
          if (ugcSectionHeadingTexts.has(text)) return true;
        }
      }
      node = node.parentElement;
    }
    return false;
  }

  // ARIA live regions render screen-reader-only announcements that get
  // dynamically injected as the user interacts with widgets — react-
  // select fires "OK, 3 of 78." / "option , selected." / "Use Up and
  // Down to choose options, press Enter…" / "Select is focused, type
  // to refine list…" etc. into hidden spans every time the focused
  // option changes. They're invisible UI, so never real UI strings
  // worth translating, and the option-name halves of those
  // announcements are UGC anyway.
  //
  // react-select uses three a11y constructs that we need to cover:
  //  - <span id="...-live-region">           (no aria-live attribute,
  //                                           changes route through it)
  //  - <span aria-live="polite" role="log">  (selection feedback)
  //  - <span id="...-input-description">     (keyboard instructions)
  // All three live inside an <span class="a11yText"> visually-hidden
  // wrapper — the [class*='a11yText'] selector is the catch-all
  // that handles any react-select a11y span we don't enumerate.
  const A11Y_LIVE_REGION_SELECTOR = [
    "[id$='-live-region']",
    "[id$='-input-description']",
    "[aria-live]",
    "[role='log']",
    "[role='status']",
    "[role='alert']",
    "[class*='a11yText']",
    // react-select announcement spans. These have stable IDs and are
    // sometimes detached from their aria-live wrapper by the time we
    // see them, so closest("[aria-live]") doesn't catch them — match
    // the IDs directly.
    "#aria-selection",
    "#aria-focused",
    "#aria-guidance",
    "#aria-context",
    "#aria-results",
  ].join(", ");
  function isInA11yLiveRegion(el) {
    if (!el || !el.closest) return false;
    return !!el.closest(A11Y_LIVE_REGION_SELECTOR);
  }

  // Filter-value picker dropdowns (Label is, Tag is, etc.) show options
  // sourced from the user's account data — UGC. The dashboard renders
  // them with react-select, and when the menu opens it portals away from
  // the popover, so we can't reach the popover via closest(). We use the
  // shared instance number `N` to walk back: the listbox `react-select-N
  // -listbox` and the input `react-select-N-input` share `N`, even when
  // portaled. From the input we walk up looking for a <label>, then check
  // its text against an explicit allowlist of UGC-picker label patterns.
  // Operator / match-mode / identifier / status filters don't have these
  // labels, so they keep reporting normally.
  //
  // To extend: add new patterns when new UGC-picker labels surface in the
  // ledger ("Tag is", "Country is", "Labels (0/10)" etc.).
  const UGC_VALUE_PICKER_LABEL_SOURCES = [
    /^Label is$/,
    /^Labels \(\d+\/\d+\)$/,
  ];
  // FilterForm rows for third-party cohort-sync sources. The user picks
  // a cohort from a react-select whose options (and currently-selected
  // singleValue) are all user-defined data — UGC. Identified by the
  // sibling FilterTitle text. Brand names per the style guide stay
  // Latin in every language, so no per-language translation needed.
  const UGC_VALUE_PICKER_FILTER_TITLE_NAMES = new Set([
    "Mixpanel",
    "Segment.com",
    "Amplitude",
  ]);
  // Source-text strings for which we'll also include the active-language
  // translations (so the rule works when the dashboard label is rendered
  // in Korean / Chinese / etc.).
  const UGC_VALUE_PICKER_LABEL_TRANSLATABLE_SOURCES = [
    { kind: "exact", source: "Label is" },
    // For "Labels (N/M)", the "Labels" word translates; the (N/M) suffix
    // stays the same. Build the regex at language-change time using
    // the active-language translation of "Labels".
    { kind: "counter-prefix", source: "Labels" },
  ];
  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  let ugcValuePickerLabelPatterns = [];
  function buildUgcValuePickerLabelPatterns() {
    const patterns = UGC_VALUE_PICKER_LABEL_SOURCES.slice();
    for (const entry of UGC_VALUE_PICKER_LABEL_TRANSLATABLE_SOURCES) {
      const translated = lookup.get(entry.source);
      if (typeof translated !== "string" || !translated) continue;
      if (entry.kind === "exact") {
        patterns.push(new RegExp("^" + escapeRegex(translated) + "$"));
      } else if (entry.kind === "counter-prefix") {
        patterns.push(
          new RegExp("^" + escapeRegex(translated) + " \\(\\d+/\\d+\\)$"),
        );
      }
    }
    ugcValuePickerLabelPatterns = patterns;
  }
  function isInUgcValuePicker(el) {
    if (!el || !el.closest) return false;
    // For listbox options the listbox is often portaled away from the
    // picker — walk back via the shared react-select-N-input so the
    // ancestor checks below see the picker's structural parent. For
    // text inside the picker control itself (e.g. css-1dimb5e-singleValue
    // showing the currently-selected value), no walk-back needed.
    let probe = el;
    const listbox = el.closest("[id^='react-select-'][id$='-listbox']");
    if (listbox) {
      const m = listbox.id.match(/^react-select-(\d+)-listbox$/);
      if (m) {
        const input = document.getElementById(
          "react-select-" + m[1] + "-input",
        );
        if (input) probe = input;
      }
    }
    // Path A: cohort-sync FilterForm row. The FilterTitle text names the
    // data source (Mixpanel / Segment.com / Amplitude); the value picker
    // and its options are all user-defined cohorts.
    const filterRow = probe.closest("[class*='FilterForm__Filter-']");
    if (filterRow) {
      const titleEl = filterRow.querySelector(
        "[class*='FilterForm__FilterTitle-']",
      );
      if (titleEl) {
        const text = (titleEl.textContent || "").trim();
        if (UGC_VALUE_PICKER_FILTER_TITLE_NAMES.has(text)) return true;
      }
    }
    // Path B: legacy <label>-tagged picker (Label is, Labels (N/M), …).
    let walk = probe.parentElement;
    for (let i = 0; i < 6 && walk; i++) {
      const label = walk.querySelector("label");
      if (label) {
        const text = (label.textContent || "").trim();
        return ugcValuePickerLabelPatterns.some((re) => re.test(text));
      }
      walk = walk.parentElement;
    }
    return false;
  }

  function pathKey() {
    // Collapse long hex/uuid-shaped segments to ":id" so we never send a
    // full app ID or resource ID to the ledger. Pathname only — no query,
    // no hash, no host.
    return (window.location.pathname || "/").replace(
      /\/[A-Za-z0-9_-]{16,}/g,
      "/:id",
    );
  }

  function trackMissed(s, context) {
    if (onAppSelectorPage()) return;
    if (onSuperUserPage()) return;
    if (pageMachineTranslated()) return;
    if (!couldBeUI(s)) return;
    // Both translation paths feed through trackMissed:
    //   - text nodes (translateTextNode) pass { textNode }
    //   - attribute walkers (translateAttributes) pass { element }
    // Same string can flow through both — e.g. <div title="x">x</div>
    // shows up via the text node AND the title attribute. The context-
    // aware filters need to apply to both, so normalize to a single
    // "where in the DOM is this string" element before checking.
    let el = null;
    if (context) {
      if (
        context.textNode &&
        context.textNode.parentNode &&
        context.textNode.parentNode.nodeType === Node.ELEMENT_NODE
      ) {
        el = context.textNode.parentNode;
      } else if (
        context.element &&
        context.element.nodeType === Node.ELEMENT_NODE
      ) {
        el = context.element;
      }
    }
    if (el) {
      // Skip ledger reporting (but not translation) for cells in the
      // "Name / Title / ID / Label"-style identifier column of any
      // table — those cells are dominated by user-generated record
      // names. Subtext patterns like "User Tag X is activated" still
      // translate because translation is gated separately upstream.
      if (isInNameColumn(el)) return;
      // Skip the breadcrumb trail and app/account switcher chrome —
      // both render on every page-load and surface org/app names +
      // emails over and over.
      if (isInUgcChrome(el)) return;
      // Skip options inside filter-value picker dropdowns ("Label is",
      // "Labels (0/5)", etc.) — those show user-defined values.
      if (isInUgcValuePicker(el)) return;
      // Skip auto-suggest popover content (property/tag/event names
      // suggested from the user's account data).
      if (isInUgcAutoSuggest(el)) return;
      // Skip sections whose heading is on the UGC allowlist (the
      // create-message template picker, etc.) — those regions are
      // dominated by user-defined content.
      if (isInUgcSection(el)) return;
      // Skip ARIA live regions — screen-reader-only announcement text
      // injected by widgets on interaction (react-select fires
      // "Crown Casino, 73 of 78." / "press Up and Down to choose…"
      // every keystroke). Invisible UI, mostly UGC fragments anyway.
      if (isInA11yLiveRegion(el)) return;
      // Skip code blocks — AI-assistant answers render JSON payloads
      // ('"external_id"', '"properties"') and API snippets in pre/code.
      if (el.closest && el.closest("pre, code")) return;
    }
    // Capture two pieces of UI context alongside the count so the
    // ledger can disambiguate same-source-different-role rows on the
    // server side (e.g. "Save" the button vs "Save" the heading). Both
    // values are best-effort — `role` defaults to "other" when no
    // signal is clear, `classChain` is empty when no styled-component
    // class is found within 3 ancestors. See PRIVACY.md for what's
    // intentionally NOT captured (sibling text, outerHTML, etc).
    const role = el ? detectMissedRole(el) : "other";
    const classChain = el ? getMissedClassChain(el) : "";
    const existing = missedSession.get(s) || {
      count: 0,
      role: "other",
      classChain: "",
    };
    existing.count++;
    // Prefer a concrete role over "other" — if a previous capture
    // returned a real role for this string in this session, keep it.
    if (role !== "other") existing.role = role;
    else if (!existing.role) existing.role = "other";
    if (classChain) existing.classChain = classChain;
    missedSession.set(s, existing);
    if (existing.count < MISSED_SEEN_THRESHOLD) return;
    if (!missedFlushTimer) {
      missedFlushTimer = setTimeout(flushMissed, MISSED_FLUSH_DEBOUNCE_MS);
    }
  }

  // Element role classifier. Walks at most 6 ancestor levels looking
  // for a clear signal. Returns one of the documented enum values or
  // "other" when nothing decisive matches. The aggregation key on the
  // server side is (lang, source, role), so being conservative here
  // matters: a wrong role splits the row, an "other" fallback merges
  // it with other ambiguous captures of the same string.
  function detectMissedRole(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return "other";
    let node = el;
    for (let i = 0; i < 6 && node && node.nodeType === Node.ELEMENT_NODE; i++) {
      const tag = node.tagName;
      if (tag === "BUTTON") return "button";
      if (tag === "TH") return "heading";
      if (tag === "TD") return "cell";
      if (tag && /^H[1-6]$/.test(tag)) return "heading";
      const role = node.getAttribute ? node.getAttribute("role") : null;
      if (role === "status" || role === "alert" || role === "log") return "status";
      if (role === "menuitem") return "menuitem";
      if (role === "option") return "option";
      if (role === "tooltip") return "tooltip";
      if (role === "heading") return "heading";
      if (role === "button") return "button";
      const cls =
        node.className && typeof node.className === "string"
          ? node.className
          : "";
      if (cls) {
        if (/(?:^|\s)(?:Badge|Status|StatusBadge)__/.test(cls)) return "status";
        if (
          /(?:^|\s)(?:Modal__Title|DialogTitle|PageTitle|SectionTitle|Heading__|PageHeader__)/.test(
            cls,
          )
        )
          return "heading";
        if (/(?:^|\s)(?:Button__|IconButton__|DismissButton__)/.test(cls))
          return "button";
        if (/__ButtonText/.test(cls)) return "button";
        if (/__LabelText|Label__/.test(cls)) return "label";
        if (/Tooltip/.test(cls)) return "tooltip";
        if (/Placeholder/.test(cls)) return "placeholder";
      }
      node = node.parentElement;
    }
    return "other";
  }

  // Class-chain extractor: collects up to 3 styled-component class
  // prefixes from `el` and its ancestors, joined with `>`, and appends
  // the final tagName. Hash suffixes are stripped (`Button__StyledButton
  // -vnAkF` -> `Button__StyledButton`). Cap at 100 chars total. Empty
  // string when no styled-component classes are found within the walk.
  function getMissedClassChain(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return "";
    const parts = [];
    let node = el;
    const finalTag = (node.tagName || "").toLowerCase();
    for (let i = 0; i < 3 && node && node.nodeType === Node.ELEMENT_NODE; i++) {
      const cls =
        node.className && typeof node.className === "string"
          ? node.className
          : "";
      const tokens = cls ? cls.split(/\s+/) : [];
      for (const t of tokens) {
        const m = t.match(/^([A-Z][A-Za-z0-9]+__[A-Za-z0-9]+)(?:-[A-Za-z0-9]+)?$/);
        if (m) {
          parts.unshift(m[1]);
          break;
        }
      }
      node = node.parentElement;
    }
    let chain = parts.length ? parts.join(">") + ">" + finalTag : "";
    if (chain.length > 100) chain = chain.slice(0, 100);
    return chain;
  }

  function flushMissed() {
    missedFlushTimer = 0;
    if (!isExtensionAlive()) return teardown();
    const promote = [];
    for (const [s, info] of missedSession.entries()) {
      if (info && info.count >= MISSED_SEEN_THRESHOLD) promote.push([s, info]);
    }
    if (promote.length === 0) return;
    const path = pathKey();
    try {
      chrome.storage.local.get({ ledger: {} }, (out) => {
        if (!isExtensionAlive()) return teardown();
        const ledger = out.ledger || {};
        for (const [s, info] of promote) {
          const keyParts = [activeLang, path, s];
          if (EXTENSION_VERSION) keyParts.push(EXTENSION_VERSION);
          const key = keyParts.join(MISSED_KEY_SEP);
          // Migration: pre-1.6 entries stored a bare number. Wrap any
          // we encounter on next write so the shape converges.
          const prev = ledger[key];
          const prevCount =
            typeof prev === "number"
              ? prev
              : prev && typeof prev.count === "number"
                ? prev.count
                : 0;
          const prevRole = prev && prev.role ? prev.role : "other";
          const prevChain = prev && prev.classChain ? prev.classChain : "";
          ledger[key] = {
            count: prevCount + info.count,
            // Most-recent capture wins for context fields, except never
            // downgrade a real role back to "other".
            role: info.role !== "other" ? info.role : prevRole,
            classChain: info.classChain || prevChain,
          };
          missedSession.delete(s);
        }
        try {
          chrome.storage.local.set({ ledger });
        } catch (err) {
          if (isContextInvalidatedError(err)) return teardown();
          throw err;
        }
      });
    } catch (err) {
      if (isContextInvalidatedError(err)) return teardown();
      throw err;
    }
  }

  function translateAttributes(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
    if (onSuperUserPage()) return;
    // Skip SVG-attribute translation outside the highcharts-legend zone.
    // Per-data-point aria-labels are accessibility metadata, not real UI.
    if (isInsideSkippedSvgZone(el)) return;
    if (isInExcludedSurface(el)) return;
    for (const attr of TRANSLATABLE_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      // Pass the attribute-bearing element as context so trackMissed's
      // context-aware filters (Name column, UGC chrome, value picker,
      // auto-suggest) apply to attribute walks too. Without this, e.g.
      // <div title="UGC value">UGC value</div> would have its text
      // suppressed correctly but its title attribute logged.
      const next = translateString(el.getAttribute(attr), { element: el });
      if (next !== null && el.getAttribute(attr) !== next) {
        el.setAttribute(attr, next);
      }
    }
  }

  function walkAttributes(root) {
    if (!root) return;
    if (onSuperUserPage()) return;
    if (root.nodeType === Node.ELEMENT_NODE) translateAttributes(root);
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    // One querySelectorAll per subtree is cheaper than a TreeWalker for
    // element-only traversal, and React's updates are usually shallow.
    const selector = TRANSLATABLE_ATTRS.map((a) => `[${a}]`).join(",");
    const els = root.querySelectorAll(selector);
    for (const el of els) translateAttributes(el);
  }

  function translateTextNode(node) {
    if (shouldSkip(node)) return;
    const next = translateString(node.nodeValue, { textNode: node });
    if (next !== null && node.nodeValue !== next) node.nodeValue = next;
  }

  function walk(root) {
    if (!root) return;
    if (onSuperUserPage()) return;
    if (root.nodeType === Node.TEXT_NODE) {
      translateTextNode(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    // Skip subtrees rooted inside an <svg> but outside the legend.
    // The <svg> element itself is allowed through so we descend into it
    // looking for the legend group; the TreeWalker's shouldSkip filter
    // will reject the non-legend text nodes leaf-by-leaf.
    if (root.nodeType === Node.ELEMENT_NODE && isInsideSkippedSvgZone(root)) return;
    if (root.nodeType === Node.ELEMENT_NODE && isInExcludedSurface(root)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (shouldSkip(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n;
    while ((n = walker.nextNode())) translateTextNode(n);
    walkAttributes(root);
  }

  function flushPending() {
    rafId = 0;
    const nodes = pendingNodes;
    pendingNodes = new Set();
    nodes.forEach(walk);
  }

  function schedule(node) {
    pendingNodes.add(node);
    if (!rafId) rafId = requestAnimationFrame(flushPending);
  }

  function buildLookup() {
    lookup = new Map();
    lookupCaseFolded = new Map();
    compiledPatterns = [];
    const translations = (dictionaries && dictionaries.translations) || {};
    // Shape: { "<English term>": { "<lang code>": "<translated>" } }
    // Missing codes fall through silently — that term stays in English.
    for (const [englishTerm, perLang] of Object.entries(translations)) {
      if (!perLang || typeof perLang !== "object") continue;
      const translated = perLang[activeLang];
      if (typeof translated === "string" && translated) {
        // Keys go through the same normalization as page text, so a
        // dictionary key typed with a curly apostrophe or a stray double
        // space still matches.
        const key = normalizeKey(englishTerm);
        lookup.set(key, translated);
        // First key wins on case collisions — 'Data Feeds' and 'Data
        // feeds' entries already agree in nearly every language.
        const folded = key.toLowerCase();
        if (isCaseFoldable(key) && !lookupCaseFolded.has(folded)) {
          lookupCaseFolded.set(folded, translated);
        }
      }
    }
    const patterns = (dictionaries && dictionaries.patterns) || [];
    for (const p of patterns) {
      if (!p || typeof p.match !== "string") continue;
      const template = p.translations && p.translations[activeLang];
      if (typeof template !== "string" || !template) continue;
      try {
        compiledPatterns.push({ re: new RegExp(p.match), template });
      } catch (err) {
        console.warn("[OS Translate] bad pattern:", p.match, err);
      }
    }
  }

  function startObserver() {
    if (observer) observer.disconnect();
    if (lookup.size === 0 && compiledPatterns.length === 0) return; // English / empty dictionary: do nothing.
    observer = new MutationObserver((mutations) => {
      if (!isExtensionAlive()) return teardown();
      for (const m of mutations) {
        if (m.type === "childList") {
          m.addedNodes.forEach((n) => schedule(n));
        } else if (m.type === "characterData") {
          schedule(m.target);
        } else if (m.type === "attributes") {
          // React re-rendered an element with a fresh placeholder/title/etc.
          // Re-translate just this element; don't re-walk the whole subtree.
          if (m.target && m.target.nodeType === Node.ELEMENT_NODE) {
            translateAttributes(m.target);
          }
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function applyLanguage(lang) {
    activeLang = lang || DEFAULT_LANG;
    buildLookup();
    buildNameColumnHeaders();
    buildUgcValuePickerLabelPatterns();
    buildUgcSectionHeadingTexts();
    if (lookup.size === 0 && compiledPatterns.length === 0) {
      // Passthrough mode (English/none). Leave the DOM alone — a full page
      // reload from the popup restores original copy.
      stopObserver();
      return;
    }
    walk(document.body);
    startObserver();
  }

  async function loadDictionaries() {
    const url = chrome.runtime.getURL("languages.json");
    const res = await fetch(url);
    const data = await res.json();
    if (!data || typeof data.translations !== "object") {
      throw new Error("languages.json missing translations object");
    }
    dictionaries = data;
  }

  function readLang() {
    return new Promise((resolve) => {
      chrome.storage.sync.get({ language: DEFAULT_LANG }, (out) => resolve(out.language));
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes.language) return;
    applyLanguage(changes.language.newValue);
  });

  (async () => {
    try {
      await loadDictionaries();
      const lang = await readLang();
      applyLanguage(lang);
    } catch (err) {
      console.warn("[OS Translate] init failed:", err);
    }
  })();
})();
