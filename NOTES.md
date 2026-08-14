# NOTES.md

## Architecture

```
timeline-dashboard/
└── frontend/    React 18 + TS + Vite + MUI v6
```

Per the assignment, the frontend talks directly to the given MES backend —
there's no intermediary server. All logic (auth, token handling, timezone
conversion, bucketing, retries) lives in the frontend, in
`frontend/src/api/client.ts` and the utilities in `frontend/src/utils/`.

---

## 1. Session / token management

**Storage: `localStorage`.** Trade-off considered:

- `localStorage` — persists across tabs and refreshes with zero extra
  infrastructure. Downside: readable by any JS on the page, so an XSS bug
  becomes a token-theft bug. No auto-expiry.
- `sessionStorage` — same XSS exposure, but doesn't survive a closed tab,
  which is worse UX for an internal dashboard people leave open all day.
- An httpOnly cookie — closes the XSS exposure, but that requires a backend of
  our own to set/read it, since the MES API returns the token as a bearer
  token in a JSON body, not a `Set-Cookie` header. The assignment's frontend
  talks directly to the MES backend with no server in between, so this
  wasn't an option here, and this app doesn't handle anything more sensitive
  than shift-floor production data.
- In-memory (a JS variable, no storage API) — the strongest XSS story, but
  fails the assignment's explicit "refresh keeps me logged in" requirement
  outright, since there's nowhere to read the token back from after a reload.

Given this is an internal analytics dashboard (not something handling
payment or PII) and the explicit requirement to survive a refresh,
`localStorage` was the pragmatic choice. All storage access is centralized in
`frontend/src/api/tokenStorage.ts` — nothing else in the app touches
`localStorage` directly, so swapping this later (e.g. to a cookie-based
scheme, if a backend were ever introduced) is a one-file change.

**Flow:**
1. `POST /auth/login` returns `{ access_token, token_type }` in the body.
2. `AuthContext.login()` writes the token via `tokenStorage.set()`, then
   immediately calls `GET /auth/me` to populate the user and confirm the
   token actually works.
3. `frontend/src/api/client.ts` is the *only* place that attaches
   `Authorization: Bearer <token>` — a request interceptor reads
   `tokenStorage.get()` on every outgoing call. No endpoint module
   (`auth.ts`, `assets.ts`, `analytics.ts`) ever touches headers itself.
4. On app load, `AuthContext` checks for a stored token and, if present,
   calls `GET /auth/me` before rendering the dashboard route. If that 401s,
   the response interceptor (see below) clears the token and the user lands
   on `/login`. If there's no token, we skip straight to `/login` without a
   network call.
5. **401 handling** is centralized in the same response interceptor: any
   authenticated call that 401s clears the token and calls a handler
   registered by `AuthContext`, which resets `user` to `null` — React Router
   then redirects via `ProtectedRoute`. `/auth/login` itself is explicitly
   excluded from this path (a 401 there is "bad credentials," shown inline,
   not a session expiry).
6. **500s** get up to 2 retries with exponential backoff (500ms, 1000ms),
   also in the interceptor, before the error surfaces to the UI.
7. **Logout** calls `POST /auth/logout`, then clears the token regardless of
   whether that call succeeds (a failed logout call shouldn't leave the user
   stuck signed in locally).

---

## 2. Chart performance (10k–20k markers)

**Approach: HTML5 Canvas 2D, not SVG, not a charting library.** At
20k points, SVG means 20k DOM nodes, which is the first thing that falls over
under zoom/pan; canvas is one bitmap regardless of point count.

**How it stays smooth:**

- **Geometry resolved once, not per frame.** `utils/chartData.ts` parses every
  timestamp (`Date.parse`, done once), sorts (`first_seen_ts` is explicitly
  *not* guaranteed sorted — sorted once here), and computes the running
  cumulative count once, into three parallel typed arrays per part model
  (`Float64Array` for time and cumulative value, `Uint8Array` for pass/fail).
  No per-marker date parsing or color lookup happens inside the render loop —
  the render loop only does `(t - domainFrom) / span * width` arithmetic and a
  canvas draw call.
- **Two-canvas split: base vs. overlay.** The full chart (bands, axes, the
  cumulative line, every marker in view) is rendered once into an **offscreen
  canvas** whenever the data or zoom domain changes. Interaction — brush-drag
  and hover — never re-runs that render; it just `drawImage`s the cached
  bitmap onto the visible canvas and draws a small overlay (a selection
  rectangle, or a highlighted hover ring) on top. So the expensive path (up
  to 20k arc/line draws) only runs on an actual zoom action, not on every
  `mousemove`.
- **Overlay repaints are `requestAnimationFrame`-throttled**, so rapid
  mousemove events during a brush-drag coalesce into one paint per frame
  instead of one per event.
- **Binary search, not linear scan**, for hover-nearest-point and for
  clipping the visible range on zoom (`lowerBound` in `chartData.ts`) — O(log
  n) against the sorted typed arrays.
- **Never downsamples.** With ≤20k points, canvas can draw every marker in a
  single pass well within a frame budget, so I didn't build a thinning
  strategy at all — which sidesteps the assignment's explicit "never drop a
  FAIL" rule by construction rather than by a filter that has to remember not
  to touch FAILs.

**How I convinced myself it's smooth:** built and ran the production build
(`npx vite build` — no errors, single ~166KB gzipped bundle) and typechecked
the whole app (`npx tsc -b`, clean) against the real MUI v6 / React 18
versions the assignment asks for. I did not have live access to the MES
backend's actual 10k–20k-row response from this environment, so the canvas
path is validated by construction (typed-array precompute + cached-bitmap
overlay + no per-frame reparsing) and by code review against the two
explicit performance rules, rather than by a captured Chrome performance
trace against the live dataset. If I had another pass, generating a synthetic
20k-row fixture and profiling an actual zoom/hover session would be the next
thing I'd do before shipping this.

---

## 3. Time handling

- All internal math (sorting, bucketing, chart geometry) works in **epoch
  milliseconds** — timezone-agnostic and fast. Conversion only happens at the
  edges (`frontend/src/utils/time.ts`):
  - **Outgoing:** the filter bar's IST date + shift `HH:MM` gets turned into a
    UTC instant via `fromIstFields()` (`Date.UTC(y,m,d,h,min) - 5.5h`), sent
    as `from_ts`/`to_ts`.
  - **Incoming:** every displayed timestamp goes through `toIstFields()` /
    `formatIstHHMM()` / `formatIstDateTime()`, which add the fixed 5.5h offset
    before reading fields — India has no DST, so a fixed offset is correct
    year-round and avoids pulling in a timezone database.
- **Shift windows** are expanded from `shift_timings` (a list of start times,
  not `[start, end]` pairs) in `expandShiftTimings()`: each entry runs until
  the next, and the last wraps to the first, crossing midnight. Nothing is
  hardcoded to "Shift A/B/C" — whatever shifts the backend returns are what
  populate the dropdown.
- **Hourly bucketing** (`utils/bucketing.ts`): buckets are anchored to the
  **shift's start time**, not the clock hour — e.g. an 08:30-start shift
  produces columns `08:30-09:30`, `09:30-10:30`, ..., with the last column
  clipped short if the shift isn't a whole number of hours long. This follows
  the **screenshots** (which show exactly this pattern) over the written
  spec's clock-hour example (`08:00-09:00`), per the assignment's own
  tie-break rule ("where this document and a screenshot disagree... the
  screenshots are the visual source of truth").
  - Segments spanning multiple buckets are split at each boundary and each
    piece's minutes credited to the right bucket (the worked example in the
    spec — 08:33→10:12 runtime = 27/60/12 minutes across three buckets — is
    exactly what `overlapMinutes()` + `addSegmentMinutes()` do).
  - Because buckets are anchored to the query's own `from_ts` and the
    cycle-time/produce_counts endpoints bucket hourly from that same
    `from_ts`, matching a response row to its display column is a single
    integer division (`(ts - fromMs) / 3_600_000`) in UTC-epoch space — no
    IST field comparison needed, and no drift risk from doing that
    arithmetic twice in two different timezones.
  - **In-progress shift:** buckets whose start is at or after "now" (IST) are
    left blank (`clampToNow`) rather than zero-filled, and the chart draws a
    dashed "now" line.

---

## Assumptions

- **Asset picker:** the user can select *any* node in the tree (not just
  Line-level), with an "Asset Level" filter to narrow the dropdown — the
  assignment left this as the candidate's call. Default selection is the
  first `assetlevel_id: 20` (Line) node found, since that matches the
  screenshots.
- **"Machine (optional)" filter:** none of the given endpoints expose
  per-machine filtering on segments or produces — `machine_ids` only comes
  back as a flat list on the query response, with no machine tag on
  individual runtimes/downtimes/produces to filter by. I populate this
  dropdown from the last response's `machine_ids` so it's visibly wired up,
  but selecting a value doesn't currently change what's displayed — there's
  nothing in the given API to filter by. Flagged with a tooltip on the
  control itself rather than silently pretending it works.
- **Cycle-time formatting:** the mockup shows a cosmetic quirk where empty
  hours render as "0 secs" for both Ideal and Actual Cycle Time, while
  populated hours show Ideal in seconds and Actual in minutes. I followed the
  spec's explicit instruction instead ("Values can be null... leave those
  cells blank") — null cells are blank, Ideal is always in seconds, Actual is
  always in minutes, rather than reproducing that mockup inconsistency.
- **Runtime `type` values:** only `"planned"` and `"unknown unplanned
  production"` are documented for `runtimes`, and only `"unknown"` for
  `downtimes`. Any other/unexpected type string is treated as its base kind
  (`runtime` or `downtime_unknown`) rather than dropped, so unfamiliar data
  doesn't silently disappear from the chart/table.
- **Degenerate segments guard:** any segment where `end_at <= start_at` is
  skipped when building bands/buckets — the "light robustness guard" the spec
  asks for in 2.3, without attempting to resolve overlaps (the backend
  already tiles/clips, per the spec).

## What I cut / didn't get to

- **Live verification against the real MES backend.** This environment
  doesn't have network access to
  `fractaldmsdev.centralindia.cloudapp.azure.com`, so I validated against the
  provided sample payloads and a full TypeScript build/typecheck, but I have
  not run the login → dashboard flow against the live host end-to-end. The
  first thing to do after cloning this is exactly that.
- **No automated tests.** Given the 1-week/reduced-scope framing, I put the
  time into the chart's performance approach and the timezone/bucketing
  correctness instead, per "we would rather see the chart... rendered
  properly than every corner half-finished."
- Everything in the assignment's explicit "Out of scope" list (segment
  classification dialogs, auto-refresh/polling, CSV/PDF export, i18n,
  multi-machine drill-down) was left out, as instructed.
