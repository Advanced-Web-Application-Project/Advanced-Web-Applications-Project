# Five-film homepage showcase

Administrators choose five existing films in **Films → Homepage showcase** (or
`/showcase`). Selection order is display order. Search, select five and save;
there are no trailer URLs or provider settings in the staff workflow. A sixth
selection is disabled. The top **Your five films** section contains numbered poster
cards with titles and per-film Remove controls, plus Save and save-recovery feedback.
Selected films leave the available poster grid; removing one returns it to that grid.
Removal keeps focus on a neighbouring selected card, or the selected count when
empty, and restores the current viewport without jumping to available films.
Keyboard focus never follows the removed film down to the available grid. Archived/unavailable selections
can be removed and replaced.
Cashiers cannot read or change the configuration.

On the customer homepage, the showcase displays the selected active films in
staff order, including films whose showtimes are not scheduled yet. City, date
and title filters affect the catalogue below, not the curated showcase. View
showtimes preserves public search context; the film page shows an empty schedule
when no matching showtimes exist. With no configured active selection, the normal
catalogue introduction appears. This does not change seat selection, pricing,
checkout ownership, payment or receipt behavior.

## Milestones and boundaries

1. Backend: additive schema, administrator selection, automatic lookup/cache and
   permission/concurrency tests.
2. Staff: five-film selection, same-session draft and explicit save recovery.
3. Customer: showcase, native embedded player, controls and fallback.
4. Integration: real local workflows, provider checks, responsive/keyboard review,
   documentation and acceptance evidence.

Local acceptance is recorded in
[movie-showcase.json](../database/verification/movie-showcase.json). Shared schema
adoption, deployment and hosted acceptance remain separate release work. Film
importing, automatic release discovery, arbitrary video hosts, trailer uploads and
downloading/rehosting videos are outside this feature.

## Automatic trailer discovery

The backend reuses the optional server-only `TMDB_API_READ_ACCESS_TOKEN`. The
customer receives validated references, never the token. Known `tmdb:<id>` film
identities use TMDB movie videos directly. A film without that identity gets a
conservative title search: one exact normalized title match, an untruncated result
and matching retained runtime within two minutes. Ambiguous matches use a poster.

Only official YouTube **Trailer** entries with valid 11-character video keys are
eligible. English entries come first, then newest publication; references are
deduplicated and capped at three per film. Staff choices and retained film/poster
metadata are never overwritten by trailer lookup.

The request returns retained data immediately and queues enrichment independently.
Each process runs at most two lookups with at most five pending films; PostgreSQL
leases coordinate replicas. Runtime lookups use a three-second timeout per TMDB
request with no retry (separate from the importer CLI's timeout settings). A manual
film can require search, details and video requests. Cache policy:

| Outcome | Next lookup |
| --- | --- |
| Eligible references | 24 hours |
| Successful lookup with no confident trailer | 6 hours |
| Provider failure | 15 minutes; keep previous same-identity references |
| In-progress lease | 2 minutes |

The identity hash includes provider identity, title and runtime. Old identity data
is not exposed after a metadata change. Attempt IDs prevent an expired worker from
overwriting a newer result. Reads and selection saves trigger due work; there is
no cron, overnight importer or guarantee of refresh while the application is idle.
Without a token, configuration and catalogue still work, cached references remain
usable and missing references use posters.

## Customer playback

The homepage uses a full-width cinema spotlight with a dark, decorative collage
of the five retained posters, a large central trailer and side navigation arrows.
Film title, synopsis and the showtime action sit below the player; a numbered
film rail shows the active choice. Narrow screens put the arrows below the player
and scroll only the film rail. The rail hides its native scrollbar while retaining
wheel/touch scrolling and keyboard access. The catalogue keeps its normal content width.
The poster wall uses width-based geometry, so longer captions and playback states
do not reposition its posters. Decorative artwork is hidden from assistive
technology; film changes have a short polite announcement without moving focus. There is no automatic slide rotation.

One native YouTube iframe plays the active film. It starts muted when more than
half visible. The full video area is RIO's keyboard-accessible play/pause button;
a gold triangle appears when paused and no playback icon appears while playing.
The gold mute control sits inside the upper-right corner, appears on hover or
keyboard focus, and remains visible on touch devices without hover. It operates
independently of the playback button. Routine playback text is visually hidden
but remains available to assistive technology.

The native toolbar is disabled using YouTube's supported `controls=0` parameter.
Pointer events and tab focus go to the RIO controls instead of the iframe. This
prevents pointer hover from triggering native controls; it does not guarantee a
brand-free player. YouTube can still show title/channel, branding and paused-video
overlays. The iframe is not cropped, its content is not edited, and no videos
are downloaded or rehosted. Manual film buttons replace the player; there is no
timed carousel. Players are destroyed on film change or navigation.

Playback pauses offscreen or in a hidden tab. A deliberate pause, including a
native YouTube pause, survives tab return. Reduced motion waits for explicit Play;
browser-blocked autoplay also offers Play. Returning to a visible player resumes
only when the viewer has not deliberately paused it.

| State | RIO behavior |
| --- | --- |
| Loading | Disabled playback/mute controls, busy player and accessible loading status; showtimes remain available. |
| Ready | Explicit Play prompt when playback has not started yet; readiness is distinct from a deliberate pause. |
| Playing | Muted initially; full-area pause has no visible icon; upper-right mute remains keyboard accessible. |
| Buffering | Accessible buffering status with usable pause/mute controls; a visible stream stalled for 12 seconds uses bounded alternate/fallback recovery. |
| Paused | Gold play triangle and accessible paused status; a deliberate pause survives tab return. |
| Finished | Destroy the completed iframe and return to the poster with Replay; no automatic replay or film advance. Replay starts a fresh muted player. |
| Autoplay blocked | Offer explicit Play without repeatedly trying automatically. |
| Reduced motion | Wait for explicit Play; explicit Replay also works. |
| No trailer / provider failure | Retain poster, film details and showtimes. Known failed references have explicit retry. |
| SDK / readiness timeout | Fall back after the existing SDK deadline or 12-second player readiness deadline; retry is explicit. |
| Film switch / navigation | Destroy the old player; the new film starts muted. Late terminal callbacks cannot resurrect its controls. |

The provider's completed slate is removed by disposing the finished player, not
by overlaying or editing it. Original film selection remains unchanged. Toolbar
configuration follows [YouTube's documented player parameters](https://developers.google.com/youtube/player_parameters#controls);
deprecated branding/title switches are not used.

Unavailable/private/embedding-blocked clips try bounded alternatives, then retain
the RIO poster, details and showtimes. SDK loading/readiness timeouts also fall
back; Try trailer again is explicit recovery. A valid TMDB reference does not
guarantee playback for every region, network, browser or provider session.

The official SDK and iframe contact YouTube directly; movie discovery stays on
the server. No booking/contact/account proof is passed to the embed. Embedding
uses the page origin and the browser's normal cross-origin referrer policy;
provider privacy, availability and applicable deployment policy require review.
The required origin referrer is retained. The custom pointer-control surface does
not remove provider overlays; hosted adoption needs separate provider-policy
review. The player remains at least 200×200 pixels on narrow screens. Existing TMDB movie-data credits remain in both sites.

## HTTP contracts

All success responses use `{success:true,data:...}` and `Cache-Control: no-store`.

| Route | Authorization | Data |
| --- | --- | --- |
| `GET /api/showcase` | Public | `{films:[{id,title,description,runtimeMinutes,artworkUrl,trailers:[{provider:"youtube",key,name}]}],pending:boolean}` |
| `GET /api/staff/showcase` | Current administrator session | `{version,filmIds,films:[{id,title,artworkUrl}]}`; choices exclude archived films |
| `PUT /api/staff/showcase` | Current administrator session, approved origin and CSRF | Request `{filmIds:[five unique positive integer IDs],expectedVersion}`; response `{version,filmIds}` |

The initial configuration is empty at version one. The public response excludes
archived films, audit identities and internal cache fields. `pending` requests a
short client recheck while enrichment is due/in progress. The client checks every
five seconds while pending, otherwise every minute, skips hidden-tab reads and
retains the last good response after a read failure. Failed public reads return
503 `SHOWCASE_UNAVAILABLE`; catalogue browsing remains available.

Writes reject unknown fields/invalid selections with 400 `INVALID_SHOWCASE`,
stale versions with 409 `SHOWCASE_CONFLICT`, and missing/archived choices with
409 `SHOWCASE_FILM_UNAVAILABLE`. Existing staff session/origin/CSRF failures apply.
The save transaction locks scheduling and the singleton, rechecks the current
enabled administrator/session version, validates active films, replaces slots,
increments the version and appends the actor event atomically. Audit failure
rolls back the save. Two saves using the same revision cannot both succeed.

After an unsuccessful or unverified save, the UI disables replay and offers
**Review current selection**. That explicit read replaces the editor with server
truth before another save. Quiet session verification preserves an existing
same-identity draft; identity replacement keeps existing staff privacy boundaries.

## Schema and release

`0028_movie_showcase.sql` adds `movie_showcase`, `movie_showcase_films`,
`movie_showcase_events` and `movie_trailer_cache`; it does not rewrite films,
screenings, bookings, tickets or earlier migration files. The canonical chain is
27 files through 0028; optional local rehearsal 0025 remains absent.

Apply the current chain only to an explicitly authorized target using the
[database procedure](../database/README.md). Local tests cover a 0027→0028 upgrade,
preserved booking history, immutable ledger entries and a no-op rerun. They do
not authorize a retained/shared migration. Release matching backend and frontends
only after reviewed schema/runtime adoption; the automatic release baseline must
be reviewed separately, never weakened to make this change deploy.

For deployment, keep the TMDB token in a backend Secret, never in `VITE_*`, build
arguments or frontend bundles. Permit HTTPS egress to TMDB from the backend and
the supported YouTube SDK/embed/media hosts from customer browsers. Any CSP or
referrer policy must be checked with actual playback at the deployed origin.
No production configuration, migration or deployment is included here.

### Retained local adoption — 13 December 2026

Migration 0028 was subsequently applied to the configured retained local
development database after a consistent backup, disposable restore and upgrade
rehearsal. Existing rows, sequence values and migration history were preserved;
a repeated run applied nothing. The local public showcase read returns HTTP 200
with an empty selection, ready for administrator configuration. This records local
adoption only; shared schema, deployment and hosted playback remain separate.

## Poster and scrolling follow-up — 14 December 2026

[UI review follow-up evidence](../database/verification/ui-review-followup.json)
supersedes the selected-title-list presentation and removal-focus description in
the earlier polish checkpoint. Real desktop/mobile browser checks cover managed
selected posters, viewport preservation through the final removal, and hidden
film-strip scrollbars with wheel/keyboard navigation. Provider playback behavior
is unchanged; this follow-up does not repeat external YouTube playback checks.

## UI polish acceptance — 14 December 2026

[The UI polish report](../database/verification/showcase-ui-polish.json) records
456 passing frontend tests (customer 33 unit/174 component; staff 64 unit/185
component), both apps' lint/format/build checks, ten local Playwright checks and a
separate actual YouTube muted-progress/pause/unmute check. Browser workflows used
production builds, real Express/auth/PostgreSQL and managed synthetic artwork in
a disposable database. Primary player events and TMDB references were controlled;
that test path is distinct from the actual YouTube context. No new real TMDB
lookup, hosted acceptance or payment-provider result is claimed by this report.

The checkout's installed tooling stalled, so component/lint/build checks ran in
a temporary copy verified against 254 source/config/fixture file hashes, with fresh
offline installation from the unchanged lockfiles. Unit checks ran in the checkout.
No dependency or build configuration change was required.

## Verification

Run the existing backend `npm run test:postgres` against an explicitly isolated
loopback PostgreSQL source and run `npm test`, `npm run lint`,
`npm run format:check`, `npm run build` in each frontend. Backend coverage includes
real HTTP/SQL permission, origin/CSRF, five-film validation, revision races, audit
rollback, migration preservation and cache lease/identity/provider failures.
Frontend component tests use simulated provider events and controlled transports.

The local Playwright workflow uses built independent apps, a real Express server
and a uniquely generated database from `createProgrammeLifecycleFixture`. It
selects five synthetic film records through the administrator UI, waits for real
TMDB references, and separately checks actual native YouTube playback advancing
while muted plus pause/unmute. Separate controlled-SDK contexts cover deterministic
visibility, reduced motion, unavailable embeds, player replacement and fallback.
They are not evidence of actual video playback. Browser checks also cover 390/1280
layouts, keyboard selection, uncertain-save review and showcase→showtime→seats→
unpaid guest hold→release. No provider payment, mail or hosted result is implied.

Provider references checked 13 December 2026:
[TMDB movie videos](https://developer.themoviedb.org/reference/movie-videos),
[YouTube iframe API](https://developers.google.com/youtube/iframe_api_reference),
[embedded player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality).
