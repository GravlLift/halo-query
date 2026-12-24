<div align="center">
	<h1>Halo Query</h1>
	<p><strong>Explore Halo Infinite player data, matches, leaderboards, and telemetry with a fast Next.js 15 app.</strong></p>
	<p>
		Built with Next.js App Router, TypeScript, Chakra UI, Application Insights, OpenTelemetry, and the <code>halo-infinite-api</code> & internal helper libraries.
	</p>
</div>

## Overview

Halo Query is a standalone Next.js application that provides an interactive UI for:

- Looking up player profiles and match history.
- Viewing detailed match pages (per‑match breakdowns, participants, outcomes).
- Browsing ranked leaderboards using cached + live data.
- Performing OAuth2 flows for authenticated calls to Halo / Xbox Live.
- Proxying specific Halo Waypoint & Xbox Live profile endpoints (with required headers) safely from the server side.
- Surfacing news / FAQ content and experimental features.
- Collecting performance & usage telemetry via Azure Monitor / Application Insights instrumentation.

This repository contains everything needed to run the web app on its own. It depends on the public `halo-infinite-api` package and companion GravlLift helper libraries.

## Key Features

- **Player Search & Profile**: Navigate to `/players/[gamertag]` to view profile details and gamerpic.
- **Match Browser**: `/matches` lists recent matches; drill into `/matches/[matchId]` for full match analysis.
- **Leaderboard**: `/leaderboard` shows ranked entries using helper cache + queue mechanisms.
- **MMR Research**: `/mmr-research` accepts multiple [OpenSpartan/mmr](https://github.com/OpenSpartan/mmr) match exports with schema validation and per-file upload results.
- **OAuth2 Flow**: `/oauth2/callback` and `/oauth2/logout` implement access token acquisition and session clearing.
- **Proxy Endpoints**: Under `/proxy/` a structured set of routes wraps external Halo/XBL services (e.g. Waypoint profile, Xbox Live batch settings, XSTS authorization) with proper request shaping.
- **Telemetry & Monitoring**: `instrumentation.ts` conditionally registers server-side Application Insights + OpenTelemetry exporters when running in the Node.js runtime.
- **Custom Middleware**: `middleware.ts` injects a required User-Agent header for the Spartan token endpoint.
- **Theme & UI**: Chakra UI + Framer Motion + Lucide icons, dark/light theme via `next-themes`.
- **Client Data Caching**: IndexedDB (`dexie`) + Redis/Upstash for hybrid caching strategies.
- **Query Builder (Experimental)**: Uses `@react-awesome-query-builder` to enable advanced filters (future expansion).

## Tech Stack

| Layer         | Tools                                                                                  |
| ------------- | -------------------------------------------------------------------------------------- |
| Framework     | Next.js 15 (App Router), React 18                                                      |
| Styling/UI    | Chakra UI, Emotion, Framer Motion, CSS Modules                                         |
| Data / API    | `halo-infinite-api`, GravlLift helper libraries, `@upstash/redis`                      |
| Observability | Azure Monitor OpenTelemetry, Application Insights Web & React SDK                      |
| Auth          | MSAL (browser) + custom OAuth2 token acquisition via Halo endpoints + XSTS proxy flows |
| Charts        | Chart.js + react-chartjs-2 + zoom/annotation plugins                                   |
| Utilities     | Lodash, Luxon, Immutable.js, Dexie                                                     |

## Project structure

```
app/                      # App Router pages/routes (players, matches, leaderboard, oauth2, proxy, etc.)
components/               # Reusable UI components (loading, menus, modals, icons, etc.)
lib/                      # Client/server utilities (auth contexts, caching, application insights setup)
public/                   # Static assets (icons, images)
instrumentation.ts        # OpenTelemetry / Application Insights registration
middleware.ts             # Header adjustments for specific proxy endpoints
next.config.js            # Next.js configuration
package.json              # Scripts and dependencies
```

## Getting Started

### Prerequisites

- Node.js 18+ (align with Next.js 15 requirements) & npm 9+.
- (Optional) Azure Application Insights resource for telemetry.
- Upstash Redis credentials for server-side caching.

### Install

From this repository’s root:

```bash
npm install
```

### Development

Run the dev server:

```bash
npm run dev
```

Then open: http://localhost:3000

### Build & Start

```bash
npm run build
npm run start
```

## Replay Media Configurations

The replay media panel's download button exports a self-contained ZIP bundle with
local video/audio recordings and a JSON manifest containing the match ID, media
order, Twitch VOD URLs, offsets, enabled audio sources, and master volume.
Before archiving, overlapping recordings are trimmed to the match using a lossless
remux when possible. Keyframe and audio packet boundaries can retain extra media;
exported offsets are adjusted to preserve sync, including negative offsets for
recordings that start late. If lossless trimming cannot preserve every track, the
browser attempts re-encoding and reports it; if trimming fails or temporary browser
storage is unavailable, the original recording is included and a warning is shown.
Original media files are never modified. Twitch VODs remain online references.
Trimmed MKV recordings are remuxed as MP4 (or M4A for audio-only files) to avoid
Firefox playback freezes; filenames and MIME types in the bundle reflect the new
container. If all tracks cannot be preserved, export falls back to the original.
ZIPs exported before this change still contain their previous media and must be
re-exported to get the Firefox-compatible remux.

Export is available once all media offsets initialize. A collapsible control in the
bottom-right shows trimming, ZIP creation, finalization, and the history of export
requests until the page session ends, including across in-app navigation. For the
browser download path, "Download started" means the archive was handed to the
browser; the browser controls the download and reports its completion separately.
Export failures also appear as dismissible error toasts. Trimming uses temporary
origin-private browser storage and may require substantial free space. ZIP entries
are stored without compression. Large exports may take time and are subject to
browser storage/memory limits.

Files in the ZIP's `media/` folder use their recording filenames (including the
updated extension for remuxed media), so they can be extracted and opened directly.
Names that collide are numbered, and unsafe filename characters are replaced. Older
index-named ZIP exports remain importable.

On browsers with `showSaveFilePicker` (such as Chrome and Edge), Export opens a
save dialog and streams ZIP bytes directly to the chosen file as they are generated.
The file is committed only after the archive finishes; failed writes are aborted
and reported by toast. Cancelling the save dialog does not start an export.
Firefox, the VS Code integrated browser, and other unsupported browsers use the
Blob-based download: archive generation completes first, followed by the browser's
download to disk. The integrated browser skips the native save picker because its
file handles cannot be opened for writing, avoiding a second save dialog.
Browsers that expose the save picker but deny destination access also fall back
to this download path. Errors after streaming starts do not trigger another export.
Completed exports are cached while the match panel remains open, so a cancelled
download can be retried without rebuilding the archive. Changing media, order,
offsets, enabled audio, or volume discards the cache. Streamed exports reuse the
saved file, which must remain accessible and unchanged for a retry.

Open Add Media on the same match and drop or select the ZIP using the same upload
control as video and audio. Once every source is ready, the configuration is applied
automatically and the modal closes, even in a new session with no recordings
attached. Twitch VODs remain online references and are not downloaded into the bundle.
Video, audio, and configuration files can also be dropped directly on the Add Media
button; clicking the button still opens the media picker.

Stored recordings are restored as ZIP-backed file slices without reading or copying
their full contents. Import checks the manifest checksum, local headers, sizes,
entry ranges, and match ID; it does not scan recording payload checksums. Payload
corruption may therefore surface only during playback. Keep the ZIP unchanged
while its recordings are in use. Compressed or encrypted recordings are unsupported.

Importing replaces the file/Twitch pickers with byte progress and a Cancel control.
Cancel stops import, discards pending media, and restores the pickers without
changing existing media; read errors also restore the pickers for retry.

Older reference-only JSON configurations are still accepted. Those require local
recordings already attached, supplied together with the JSON, or selected during
import; unlike new ZIP exports, they do not embed recording contents.

## Environment Variables

Use the provided `.env.template` in this repo as the source of truth. Copy it to `.env` (for local dev) or configure the same keys in your hosting provider.

Required/optional variables:

| Variable                                            | Required                                                                             | Purpose                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_CLIENT_ID`                             | Yes                                                                                  | MSAL Public Client ID used for the Live login OIDC flow in the browser.                                                             |
| `NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING` | Yes                                                                                  | Application Insights connection string used by both server and client telemetry.                                                    |
| `NEXT_PUBLIC_TELEMETRY_LEVEL`                       | Optional                                                                             | `0`: no dependencies/spans (default); `1`: local dependencies/spans; `2`: failures; `3`: all; `4`: sampled successes plus failures. |
| `NEXT_PUBLIC_TELEMETRY_SUCCESS_SAMPLE_RATE`         | Optional                                                                             | Success sampling probability from `0` to `1`; defaults to `0.1` in level `4`.                                                       |
| `NEXT_PUBLIC_TELEMETRY_PLATFORM`                    | Optional                                                                             | Build-time deployment label; set to `fly` in the Fly Docker build.                                                                  |
| `NEXT_PUBLIC_TELEMETRY_RELEASE`                     | Optional                                                                             | Build-time release label; set to the Halo Query submodule commit by the Fly workflow.                                               |
| `UPSTASH_REDIS_REST_URL`                            |
| Yes                                                 | Upstash Redis REST URL used for server-side caching (gamertags, user lookups, etc.). |
| `UPSTASH_REDIS_REST_TOKEN`                          | Yes                                                                                  | Upstash Redis REST token paired with the URL above.                                                                                 |
| `AZURE_STORAGE_CONNECTION_STRING`                   | Optional                                                                             | Server-only Azure Blob connection for the XSTS blacklist and MMR research uploads. Required for research contributions.             |
| `AZURE_STORAGE_CONTAINER_NAME`                      | Optional                                                                             | Blob container name that holds `blacklist.json`.                                                                                    |
| `AZURE_MMR_STORAGE_CONTAINER_NAME`                  | Optional                                                                             | Separate research container; defaults to `mmr-research`.                                                                            |
| `TWITCH_CLIENT_ID`                                  | Optional                                                                             | Twitch app client ID used by `/api/twitch-video` to align replay Twitch VODs by broadcast time.                                     |
| `TWITCH_CLIENT_SECRET`                              | Optional                                                                             | Twitch app client secret paired with the ID above. Without both, Twitch VODs fall back to URL `t=` alignment.                       |

### Request Limits And Upstream Throttling

Fly requests use shared Upstash Redis sliding-window budgets keyed by a SHA-256
digest of `Fly-Client-IP`. This assumes public requests arrive directly through
Fly Proxy; `X-Forwarded-For` and browser-reported account identity are not trusted
for enforcement. Fly supplies `FLY_APP_NAME`; without it, or without the client IP
or Redis credentials, the limiter fails open. Redis errors and a 500 ms timeout
also fail open, with an `unavailable` response diagnostic and rate-limited warning.
No Redis calls are made for health checks, static assets, or CORS preflights.

| Runtime Variable              | Default                    | Purpose                                                                                          |
| ----------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `RATE_LIMIT_MODE`             | `observe`                  | `observe` records excess traffic without blocking; `enforce` returns 429; `off` disables checks. |
| `RATE_LIMIT_PREFIX`           | `halo-query:rate-limit:v1` | Shared Redis namespace; use a different prefix for staging or smoke tests.                       |
| `RATE_LIMIT_PAGES_PER_MINUTE` | `60`                       | Per-IP minute budget for non-proxy dynamic requests, including API routes.                       |
| `RATE_LIMIT_PAGES_PER_HOUR`   | `1000`                     | Per-IP hourly budget for non-proxy dynamic requests.                                             |
| `RATE_LIMIT_PROXY_PER_MINUTE` | `2000`                     | Separate per-IP minute budget for `/proxy/*`.                                                    |
| `RATE_LIMIT_PROXY_PER_HOUR`   | `10000`                    | Separate per-IP hourly budget for `/proxy/*`.                                                    |

The budgets are provisional. Observe normal traffic and shared-IP usage before
setting `RATE_LIMIT_MODE=enforce` in Fly's runtime configuration. Both windows
are checked for each eligible request, so account for Redis latency and usage
costs. Counters are shared across machines and are not cleared by switching modes.
This is application-level protection, not an edge DDoS filter. Fly concurrency
settings still control per-machine load independently. Fly health checks use
`GET /healthz` instead of consuming the root page's budget.

Responses expose `X-HaloQuery-RateLimit-Mode`, `X-HaloQuery-RateLimit-Outcome`, and
`X-HaloQuery-RateLimit-Bucket`; successful checks also include `X-RateLimit-*`
budget headers. Enforced 429s are non-cacheable, include `Retry-After` in seconds,
and provide a JSON message and `repository` URL pointing bulk users to
https://github.com/GravlLift/halo-query to run their own instance. Self-hosting does
not remove upstream Halo/Xbox API limits.

The browser fetcher allows eight concurrent requests and 128 queued requests per
upstream host in each tab or worker. Known self and other-player match-history
requests have separate cooldowns; other targets share a host-wide cooldown. If
the caller's XUID is unavailable, match history uses the host-wide cooldown too.
A 429 pauses its cooldown bucket for the `Retry-After` interval (seconds or HTTP
date), including zero. Without a usable hint, the delay starts at one second and
doubles up to 30 seconds, plus up to 25% jitter. After the delay and outstanding
requests in that bucket finish, one queued request tests recovery. Another 429
extends the pause; a non-429 response restores normal concurrency for that bucket.
The shared request policy retries a throttled operation at most three times,
including MSAL network requests. Aborted requests leave the queue, and queue
overflow returns a local 429.

When server telemetry is enabled (level 2, 3, or 4), limiter outcomes `would-block`,
`blocked`, and `unavailable` are retained even on otherwise successful or
unsampled requests. For example:

```kusto
requests
| where timestamp > ago(24h)
| where tostring(customDimensions['deployment.platform']) == 'fly'
| extend Outcome = tostring(customDimensions['haloquery.ratelimit.outcome']),
		 Bucket = tostring(customDimensions['haloquery.ratelimit.bucket'])
| where Outcome in ('would-block', 'blocked', 'unavailable')
| summarize Requests = count() by bin(timestamp, 1h), Bucket, Outcome
```

### Waypoint Throttling Telemetry

At telemetry levels 2-4, the browser fetcher emits `WaypointThrottled` for each
Waypoint HTTP 429 and `WaypointRecovered` for the next matching 2xx request
started after the last 429. Neither event uses success sampling. No extra requests
are sent to Waypoint. Local queue overflows and requests outside this fetcher are
not counted. `source` uses the proxy's limiter outcome: `halo-query` for a local
block, `upstream` for a forwarded request, `unknown` without a recognized marker.
`relationship` compares the cached Xbox XUID with explicit request targets;
missing identity, gamertag-only and untargeted requests are `unknown`.

Matching uses the method, exact URL, source and cached caller in memory only
(128 episodes, ten minutes, per fetcher). The event payload adds no raw headers,
URLs or player IDs. Standard SDK user/session context still applies. `queueMs`
measures fetcher wait and `networkMs` measures time to response headers, including
the proxy. `recoveryMs` includes client backoff and idle time from the first 429;
it is not a server reset time. Unretried requests may never record a recovery.
`usable` means a nonnegative parsed wait, not a guarantee the next request succeeds.

```kusto
customEvents
| where timestamp > ago(7d) and name in ('WaypointThrottled', 'WaypointRecovered')
| extend Source=tostring(customDimensions.source), Endpoint=tostring(customDimensions.endpoint),
		 Relationship=tostring(customDimensions.relationship), Hint=tostring(customDimensions.retryAfter)
| summarize Responses429=countif(name == 'WaypointThrottled'), Usable=countif(Hint == 'usable'),
			Missing=countif(Hint == 'missing'), Invalid=countif(Hint == 'invalid'),
			Recoveries=countif(name == 'WaypointRecovered'),
			MedianRecoveryMs=percentile(todouble(customMeasurements.recoveryMs), 50)
  by Source, Endpoint, Relationship
| order by Responses429 desc
```

### Telemetry Deployment

Next.js embeds public telemetry settings at build time; changing them requires a
rebuild. The Fly Docker build defaults to level `4` and a `0.1` success sample
rate. The workflow accepts the optional GitHub Actions variable
`HALO_QUERY_TELEMETRY_SUCCESS_SAMPLE_RATE` and records the Halo Query submodule
commit as the release.
The installed Application Insights Node SDK requires Node `22.23.4` or newer
on the Node 22 release line. The parent repository documents its temporary HTTP
instrumentation security override.

Level `4` keeps page views and unexpected failures, and selects successful server
spans by trace ID and successful browser dependencies and events by browser page
session. Browser failures include up to 30 recent in-memory breadcrumbs, at most
10 minutes old, containing only route categories, allowlisted action names,
HTTP methods, status codes, and fixed dependency categories. The buffer does not survive a page reload or
join across browser workers. HTTP bodies and headers are not captured by the
application's dependency instrumentation. Other SDK fields and manually tracked
events can still contain identifiers or error details; review them separately.
The browser SDK also polls Microsoft's service-notification configuration by
default; this is separate from application telemetry and remains enabled.

The browser persists its sanitized gamertag in the Application Insights
`ai_authUser` first-party cookie. Incoming server request spans map it to
`user_AuthenticatedId`, and child spans inherit it through request context.
Attribution starts on subsequent requests after the browser establishes the
identity, and clearing the browser's authenticated telemetry context removes the
cookie. The cookie is stripped before proxy forwarding. These spans include
`haloquery.identity.source=client-cookie` and `haloquery.identity.verified=false`:
this is spoofable diagnostic attribution, not proof of authentication, and is
never used for quotas or authorization. Existing manual server telemetry clients
do not automatically inherit this span attribution.

Leaderboard worker failures include an allowlisted operation, worker attempt
count, call ID, and restart count. IndexedDB failures include an allowlisted
error category and failure phase (`database-open`, `transaction`, or
`table-operation`); table and mode are included when known. Only recognized
transaction messages and generated bundle locations are retained; arbitrary
error text and method arguments are not.
Page render errors on matches, player, and leaderboard routes include a React
component stack when React supplies one. Recoverable root hydration errors are
captured before React starts and include a route category, filter presence,
column/page-size context, viewport size, and a non-sensitive matches configuration
signature. Recoverable root hydration errors are not necessarily caught by page
error boundaries.

To resolve a generated browser stack frame, obtain the exact JavaScript asset
or source map for the telemetry's `service.version` and run, from the repo root:

```sh
npm run telemetry:symbolicate -w halo-query -- <asset.js-or-map> <line> <column>
```

Line and column are the one-based values from the browser stack. HTTP(S) asset
URLs retain their query parameters when locating the map. Source maps are
publicly served by the current Next.js configuration; retain matching build
artifacts for older releases and avoid placing credentials in command arguments.

Server success sampling is applied when spans end. An unsampled failed trace can
therefore contain the failure without the successful spans that preceded it;
browser breadcrumbs help but are not a full distributed trace. Sampling rates
are recorded as attributes, not SDK sampling weights. Do not compare raw sampled
request counts, error rates, or percentiles as population statistics. Use
independent HTTP metrics or hosting metrics for counts and latency, and verify
their availability and deployment labels on both hosts. Server metrics cover
only traffic reaching that server; browser-direct and edge-rewritten traffic
may not appear there. Server telemetry uses a cloud role named
`halo-query-<platform>`; check that each host and release is labeled correctly
before drawing conclusions. OpenTelemetry sampler environment variables override the
SDK sampler and may discard failures before the processor sees them.

Telemetry level filtering applies to dependency telemetry and server spans, not
all browser page views, exceptions, custom events, or manual server events.
Check Application Insights ingestion by telemetry type and apply a budget alert;
a daily cap can discard data and invalidate a comparison.

### MMR Research Uploads

The page accepts up to 100 JSON files per queue, each at most 1 MB, from `%LOCALAPPDATA%\hi-mmr\matches`.
Users must consent to contributing player gamertags, Xbox user IDs, and ratings. Files are validated in the browser and again by `POST /api/mmr-research` before storage.
The server uses the existing Azure connection string and creates the research container, with no public access, if absent. The credential needs container-create and blob-read/write permissions. Do not enable public access on this container or expose the connection string with a `NEXT_PUBLIC_` prefix.

Original JSON is preserved. Identical JSON under the same filename is skipped (whitespace and object key order are ignored). Different contents are stored as `name (2).json`, then `name (3).json`, and so on. Existing versions are checked for identical content too. Conditional writes prevent concurrent uploads from overwriting each other. Invalid exports never reach storage, and failed uploads can be retried individually by removing other queued files or together using the upload button.

The contribution endpoint is intentionally public and bounds individual request sizes. Configure hosting-level rate limiting or bot protection before exposing it broadly. It does not accept raw captures or unknown export fields. No Azure credentials are sent to the browser.

Storage SDK reference: https://learn.microsoft.com/en-us/azure/storage/blobs/storage-blob-upload-javascript

## Contributing

1. Fork / clone the repo.
2. Create a feature branch.
3. Run lint & tests locally.
4. Update this README if adding new env vars or routes.
5. Open a PR describing changes + screenshots for UI updates.

## License

MIT © GravlLift
