# Changelog

All notable changes to this project will be documented in this file.

## [0.3.1] — 2027-01-01

### Fixed

- **On Linux, a text that something else overlaps at its edge could be given a ratio that is too low.** Chrome smooths letters there in red, green and blue apart, so the edge of a neighboring label can cover the red of a pixel and leave its blue clear. Such pixels were counted as the text itself (9.03:1 where 11.55:1 is right). The three are now judged apart. No text passed because of this.

## [0.3.0] — 2027-01-01

Results change in this version: some texts that passed now fail, and some that failed now pass. Pages with text over pictures, gradients or layers are worth auditing again.

### Fixed

- **Text faded by something other than its color passed when it should have failed.** The text color came from the style sheet, so opacity (its own or a parent's), a filter, a blend or a pale layer in front was not seen: text drawn at 2.8:1 was reported at about 21:1. The color is now read from the page as it is drawn.
- **A narrow dark or pale band behind the words could be missed.** Fifteen points stood for the whole background. Every pixel behind the words is now compared, and the lowest ratio counts.
- **Background beside the words counted as if it were behind them.** In a wide box with a gradient, the far end could fail a short text that does not reach it. Only what lies behind the words counts now.
- An outline or a shadow around the letters is compared with the letters too.
- A half-transparent text color was measured as if it were solid.

### Changed

- **No color is suggested for a faded text,** because the new color would be faded too. A `note` gives the color in the style sheet and the color drawn.
- Text whose colors cannot be read (covered, cut off, no one color, or a background that moves) is counted under `skipped`; `element` reports an error. It used to be given a ratio.
- The note about a varying background says that the ratio is the lowest of all its pixels.

## [0.2.3] — 2026-12-23

### Fixed

- **Chart labels were reported as failures when they were readable.** Text in an SVG is painted with `fill`, but contrastcap read `color` (black unless a page sets it) and, because it hid text by `color` too, photographed the label's own glyphs as its background. A `#666666` label on white (5.74:1, a pass) came out as black on `#6f6f6f` at 4.18:1. SVG text is now measured by its `fill`, and its fill and stroke are hidden while the background is sampled. Text with no fill, or filled with a gradient or pattern, is reported as not measured.

## [0.2.2] — 2026-12-14

### Fixed

- **Tailwind v4 (and any modern CSS color) no longer breaks the audit.** `getComputedStyle()` reports colors in the space they were written in, and Tailwind v4's palette is `oklch()`, so `contrastcap element` failed with `Invalid rgb string` and `page` / `summary` silently counted every such element as *skipped*, leaving "needs review" items unresolved. Text colors are now converted to sRGB in the browser (painted onto a 1×1 canvas and read back), which handles `oklch()`, `oklab()`, `lab()`, `color(display-p3 …)` and `color-mix()` exactly as drawn. The parser also gained a Node-side fallback for modern `rgb(r g b / a)`, `color(srgb …)`, `oklab()` and `oklch()`. On a Tailwind v4 test page: 6 skipped → 0.
- **A child with its own text color was sampled as the parent's background.** Only the element's own text was hidden before the background screenshot, so in `<h1>White <span class="text-blue-400">blue</span></h1>` the blue glyphs were read as background: a white headline on near-black was reported at 3.23:1 (marginal) instead of 18.09:1. The text of every descendant is now hidden too (`color` and `-webkit-text-fill-color`, restored exactly afterward).

## [0.2.1] — 2026-11-17

### Changed

- **axe-core `^4.10.0` → `^4.14.1`** (the lockfile had pinned 4.11.2), matching `@icjia/axecap`. Results on the regression page are unchanged: the same counts, ratios and hex suggestions, and identical MCP `tools/list` and tool output.

## [0.2.0] — 2026-11-17

### Added

- **CLI parity with the MCP server**, so Claude can run contrast audits through Bash without the MCP server installed. `summary`, `page` and `element` return the same JSON as the corresponding MCP tools, and `status` matches `get_status`.
- **`install-cli.sh`** (macOS + Linux): checks for Node 20+, installs dependencies with pnpm (npm fallback), downloads Chromium, adds a `contrastcap` alias to `~/.zshrc` (and `~/.bashrc` when present or bash is the login shell) inside a marked block that re-runs replace, symlinks `~/.local/bin/contrastcap` so non-interactive shells (including Claude Code's Bash tool) find it, and runs a test audit against a throwaway localhost page. `--uninstall` removes the alias and symlink.
- **og:image** (`docs/og-image.png`, 1200×630, with its HTML source) at the top of the README, with npm / license / "MCP server + CLI" badges underneath.
- README: "MCP or CLI?" (why the CLI exists, a feature-parity table, known differences), "How language models use the CLI", and hand setup for the alias in zsh and bash.
- **`publish.sh` 2FA support:** `./publish.sh patch 123456` passes the code to npm and skips the confirmation prompt. A code that isn't 6–8 digits stops the script before anything changes, and a `CHANGELOG.md` entry for the new version is now required.

### Fixed

- **`contrastcap --verbose page <url>` (or `--quiet` before any command) started the MCP server instead of running the command.** Global flags are now handled in any position before dispatch. `contrastcap --verbose` / `--quiet` on their own still start the server, as MCP configs expect.
- **`postinstall` never downloaded Chromium under pnpm.** Newer Playwright releases don't export `playwright/cli.js`, so the lookup threw `ERR_PACKAGE_PATH_NOT_EXPORTED`, and the `playwright-core` fallback isn't resolvable under pnpm. The script now finds each package's `package.json` (always exported) and runs the `cli.js` beside it.

### Changed

- Running bare `contrastcap` at an interactive terminal now prints help (exit 0) instead of silently starting the MCP server and waiting for input. MCP clients always pipe stdin, so they still get the server. The help header shows the contrastcap and axe-core versions and ends with examples and the global flags.
- `contrastcap --version` / `-V` now prints both versions: `contrastcap v0.2.0 (axe-core v4.x.x)`.
- `src/cli.js` is now marked executable in git, so the symlink runs directly.
- The MCP server itself is unchanged. Verified by an MCP handshake against v0.1.7: identical `tools/list`, `get_contrast_summary`, `check_page_contrast` (AAA) and `check_element_contrast` responses.

## [0.1.7] — 2026-07-17

### Fixed
- **AAA audits under-reported.** axe was always run with the `color-contrast`
  rule, which checks WCAG AA (1.4.3) thresholds only — elements passing AA
  but failing AAA (e.g. `#767676` on white, 4.54:1 against a 7:1 bar) were
  trusted as passes. `level: "AAA"` now runs axe's `color-contrast-enhanced`
  rule (1.4.6). Relatedly, the enhanced rule files elements whose background
  it cannot determine under `passes` with `contrastRatio: null` (the AA rule
  marks the same elements `incomplete`); ratio-less passes are no longer
  trusted and go through pixel resolution like any needs-review node.
- **CLI lingered up to 120 s after printing results.** The audit-timeout and
  per-element timers raced via `Promise.race` were never cleared, pinning the
  event loop until they fired. New `raceWithTimeout()` clears the timer as
  soon as either side settles; the process now exits as soon as output is
  flushed.

### Tests
- e2e now covers AAA: the 4.54:1 element must fail at 7:1 and the gradient
  element must be pixel-resolved to a failure at AAA.
- New process-level regression test asserts a child that awaits
  `withAuditTimeout(Promise.resolve())` exits on its own. 98 tests, all
  passing.

## [0.1.6] — 2026-07-17

### Fixed
- **Audits crashed on any page with a definite axe violation.** axe-core
  reports violation colors as hex strings (`Color.toHexString()` →
  `"#999999"`), but the failure formatter parsed them with the `rgb()`-only
  parser, which throws `Invalid rgb string` — and the violations loop had no
  error isolation, so a single definite violation aborted the whole audit
  with `Audit failed`. Since most real pages have at least one definite
  contrast violation, `check_page_contrast` and `get_contrast_summary`
  failed on most real-world input. The pixel-sampling path for
  "needs review" nodes reads colors from `getComputedStyle` (`rgb()` form)
  and was unaffected — which is why gradient-focused testing missed it.
  **Fix:** new `cssColorToHex()` accepts both hex and `rgb()`/`rgba()`
  forms at every point colors enter the pipeline, and a malformed violation
  node now counts as `skipped` instead of killing the audit.
- **CSP-hardened pages.** axe-core is injected via CDP `Runtime.evaluate`
  instead of a DOM `<script>` tag, so a page CSP (`script-src` without
  `unsafe-inline`) can no longer block the audit. (Committed after 0.1.5;
  first shipped in this release.)

### Tests
- New Chromium-backed e2e regression test (`test/auditPage.e2e.test.js`):
  serves a fixture with a definite violation + a gradient "needs review"
  element and asserts the audit completes and reports both. 95 tests, all
  passing.

## [0.1.5] — 2026-07-01

### Fixed
- **Server failed to start under `npx` (MCP SDK prerelease drift).** `npx -y @icjia/contrastcap` crashed on startup with `SyntaxError: The requested module '@modelcontextprotocol/server' does not provide an export named 'StdioServerTransport'`, surfacing in Claude Code as `Failed to reconnect to contrastcap: -32000`. The dependency was pinned with a caret on a **prerelease** (`"@modelcontextprotocol/server": "^2.0.0-alpha.2"`) and the published tarball ships no lockfile, so every fresh `npx` install re-resolved that range to the newest matching prerelease. `2.0.0-alpha.3` moved `StdioServerTransport` from the package root to the `@modelcontextprotocol/server/stdio` subpath, so `src/server.js`'s root import stopped resolving. **Fix:** pin the SDK to exactly `2.0.0-alpha.2` (never range a prerelease). Existing npx installs must clear the cache to pick this up: `rm -rf ~/.npm/_npx`.

## [0.1.4] — 2026-04-13

Security audit (red/blue team) and hardening pass. No exploitable issues
were found in the published code, but several attack surfaces were
tightened. `pnpm audit`: 0 vulnerabilities.

### Security
- **SSRF: CIDR-based IP classification.** Replaced the prefix-string IP
  denylist with proper CIDR classification (`net.isIP` + range checks).
  Always-blocked categories now include IPv4 link-local (`169.254.0.0/16`,
  catches all of AWS IMDS, not just the literal address), IPv6 link-local
  (`fe80::/10`), IPv6 multicast (`ff00::/8`), IPv4 multicast/reserved
  (`224.0.0.0/4`+), and unspecified (`0.0.0.0`, `::`). IPv4-mapped IPv6
  addresses (`::ffff:169.254.169.254`) are unwrapped before classification
  so they cannot bypass the link-local check. Closes the SSRF gap an
  attacker-controlled HTTP redirect could otherwise exploit
  (`http://evil/` → `http://[::ffff:169.254.169.254]/`).
- **SSRF: opt-in private/loopback blocking.** New `CONTRASTCAP_BLOCK_PRIVATE=1`
  env flag blocks RFC1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT
  (`100.64/10`), loopback (`127/8`, `::1`), and IPv6 ULA (`fc00::/7`). Off
  by default to preserve the documented dev-server workflow; recommended
  on when running the server in a trusted internal network.
- **Selector hardening.** `check_element_contrast` now rejects Playwright
  engine prefixes (`xpath=`, `text=`, `role=`, `internal:*`, `_react=`,
  `_vue=`, etc.) and chain operators (`>>`/`>>>`). Prevents a malicious
  caller from using a selector to pivot from CSS into XPath /
  text-content matching to exfiltrate DOM text via the returned
  `text:` field.
- **Postinstall hardening.** Replaced the inline `node -e
  execSync('playwright install chromium') ... process.exit(0)` with
  `scripts/postinstall.mjs`, which (1) resolves Playwright's CLI via
  `require.resolve('playwright/cli.js')` instead of `$PATH` (closes the
  shadowed-binary hijack vector), (2) honors
  `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, and (3) emits actionable error
  messages on failure instead of a silent broken install.
- **Runtime browser preflight.** `getBrowser()` now translates
  Playwright's "Executable doesn't exist" error into a one-line
  remediation message pointing at `npx playwright install chromium`
  rather than a Playwright-internal stack trace.

### Documentation
- README **Security** section rewritten with explicit threat model,
  control catalog, and a pointer to the audit history.
- Three new env vars documented (`CONTRASTCAP_BLOCK_PRIVATE`,
  `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD`, `PLAYWRIGHT_DOWNLOAD_HOST`).

### Tests
- `test/urlValidate.test.js` rewritten to cover the full CIDR matrix
  (RFC1918 boundaries, CGNAT, IPv4-mapped IPv6, IPv6 link-local /
  multicast, IPv4 multicast) and both default and
  `CONTRASTCAP_BLOCK_PRIVATE=1` policies.
- New `test/selectorValidate.test.js` covers Playwright engine-prefix
  rejection plus a positive set of plain-CSS selectors that must keep
  working (including the CSS child combinator `>`).
- 89 tests, all passing.

## [0.1.2] — 2026-04-13

Skipped — superseded by 0.1.3 before publish (`publish.sh` auto-bumped
after the pre-bump to 0.1.2).

## [0.1.3] — 2026-04-13

### Fixed
- `get_status` now reports accurate `axe-core` and `playwright` versions regardless of install layout (flat npm, pnpm, npx cache). Previously reported `vunknown` when installed via `npx`. Uses `createRequire` + `require.resolve` to locate each dependency's `package.json` through Node's module resolver rather than a hardcoded relative path.

## [0.1.1] — 2026-04-13

First installable release. Functionally identical to the un-published 0.1.0 — version bumped only because `0.1.0` was reserved on the registry.

## [0.1.0] — 2026-04-13

Initial release.

### Added
- `get_contrast_summary` — counts-only audit (pass / fail / warning / skipped), lowest token cost.
- `check_page_contrast` — full page audit with failure/warning detail and hex color suggestions.
- `check_element_contrast` — single-element check for verifying fixes.
- `get_status` — server/axe-core/Playwright versions + npm update check.
- Pixel-level background sampling for axe-core `incomplete` (needs-review) nodes via text-transparent screenshot + sharp.
- Worst-case sampling over high-variance backgrounds (gradients, images).
- HSL-lightness binary-search color suggestion engine (16 iterations each direction; preserves hue/saturation).
- WCAG AA default; AAA opt-in via `level: "AAA"`.
- URL validation with scheme allowlist, cloud-metadata denylist, DNS-resolved IP-prefix denylist.
- Post-navigation SSRF re-check.
- Per-element (5s) + total-audit (120s) + navigation (30s) timeouts.
- Concurrency cap (2 audits per process).
- CLI: `contrastcap summary|page|element|status <url>`.
- Test suite via `node --test`: contrast math, color-suggest engine, large-text detection, URL validation.
