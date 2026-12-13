# Staff film administration — #59 correctness milestone

[Film archiving](PROGRAMME-LIFECYCLE.md) adds an explicit administrator archive
action and Active/Archived catalogue views. Active upcoming/still-occupied
screenings block it. Public/new-screening choices exclude archived films; staff,
receipt, poster and provider-identity history remain retained. Earlier archive
deferral is superseded only for this feature; permanent deletion and import
redesign remain separate from #59 media acceptance.

> Current staff page composition: [dedicated film create/edit pages](STAFF-FILM-PAGES.md).
> The UI restructuring reuses the contracts below; it does not change #59 backend/media scope.

## Scope and current behaviour

PR #129 supplied the administrator film list/search/create/edit UI and API.
This follow-up repairs that implementation; it does not replace it or claim
completion of the persistent-media requirements in #59.

Staff reads use `GET /api/staff/films` and `GET /api/staff/films/:id`.
Writes remain `POST /api/films` and `PUT /api/films/:id`, using the existing
staff session, approved origin and CSRF checks. Public film reads keep their
existing projection and IDs; private audit/media-storage fields stay private.

Title is required (up to 200 characters), runtime is 1–1000 whole minutes,
description is optional (up to 2000 characters), and artwork accepts a local
root-relative path or HTTP(S) URL without credentials. URLs are stored, not
fetched by these forms. Runtime and expected edit version accept integer numbers
or decimal-digit strings, rejecting arrays, booleans, objects, fractions and
exponent/hexadecimal strings. Backend validation remains authoritative.

## Authorization, audit and concurrent edits

Each write starts a transaction, locks the current enabled administrator user
row and compares the authenticated session version. Revocation/role/reset
changes cannot race past the write check. Audit email comes from that locked
row, never a request field. Database failures propagate instead of silently
falling back to unverified audit data.

Creates/updates mark text as staff-managed and insert a `film_change_events`
record in the same transaction. Updates lock the film, compare expectedVersion,
and return the database-generated version/time. Concurrent saves with the same
version produce one success and one `409 STALE_FILM_EDIT`; rejected writes
create no edit event. The UI uses the confirmed server record and preserves
input on failure. An invalid save response requires reloading the actual film
list before retrying; it never invents a successful record/version.

The TMDB importer preserves staff-managed title, description and artwork,
including intentionally cleared optional fields. It also preserves managed
poster references. Imported identities remain unique, known/manual runtime is preserved,
existing edit history is retained, and provider-only films can still refresh.
The [runtime importer/backfill](TMDB-IMPORT.md) can now fill safe missing runtime
for provider-managed films without future screenings. An importer refresh can advance the film version, so an already-open edit must
reload instead of overwriting it. Provider lookup failures remain distinct from
real provider verification; automated importer tests use simulated responses.

## Runtime contract and scheduling dependency

The original correction retained 0015's conservative future-screening guard.
The subsequent [#60 scheduling contract](STAFF-SCHEDULING.md) supersedes it in
migration 0023: administrator runtime changes serialize with creation/editing,
reject active customer allocations and validate runtime + 30 minutes against all
affected future or still-occupied screenings. Conflict-free CEO-only screenings permit a runtime
change. A conflict returns 409 SCREENING_RUNTIME_CONFLICT without changing film
fields, revision or edit history. Same-runtime text/artwork edits remain allowed.
Provider runtime backfill retains its documented conservative future-screening
skip policy. This is separate from staff manual runtime maintenance.

## Schema and setup

The original correction needed no new migration and used existing 0014/0015
columns, triggers and event table; applied migrations are unchanged. Use the
current complete migration chain for a new isolated development/test database.
The retained alternate-0014 history remains supported by the explicit
[film reconciliation procedure](FILM-RECONCILIATION.md). No shared database reset
or retained-local upgrade is part of this milestone.

Start Express with `npm run dev` in `backend/` and the staff application with
`npm run dev` in `admin-frontend/`, using the existing private database/session
configuration and CLI-provisioned accounts. See [staff setup](STAFF-APP.md).

## Verification

Focused backend checks: from `backend/`, with TEST_DATABASE_URL pointing to a
guarded disposable PostgreSQL 18 database whose role can create test databases:

```bash
node --test --test-concurrency=1 tests/films.test.js tests/films.postgres.test.js tests/tmdbImport.postgres.test.js
```

The PostgreSQL tests create/drop separate test databases and exercise real HTTP
staff login, anonymous/cashier rejection, create/edit, stale and simultaneous
edits, runtime conflict rejection, stored audit events, revoked actors,
TMDB refresh preservation and public retained-film reads. They are skipped when
TEST_DATABASE_URL is absent; a skipped test is not integration evidence.

From `admin-frontend/`: `npm test`, `npm run lint`, `npm run format:check`,
and `npm run build`. Component tests cover preserving form input and requiring
reload after an unconfirmed save. Run the existing customer regression checks
because both applications read the same films.

## Remaining #59 acceptance

The [poster milestone](POSTER-STORAGE.md) adds manual upload/replacement,
configured TMDB downloads/backfill, validated persistent local files and RIO URLs.
Remaining acceptance includes full external-host-blocked fresh-browser workflows,
cache refresh/purge operations and actual Rahti persistence. Missing artwork now
has a bundled local placeholder. This correctness document's results below are
historical; current poster evidence is recorded separately.

## Verified result — 8 December 2026

- Complete backend suite: 251 passed, zero failures/skips, using disposable
  PostgreSQL 18 databases. This includes real film HTTP/SQL checks; TMDB responses
  are test doubles, not live-provider verification.
- Staff: 43 unit and 64 React component tests passed. Customer: 27 unit and 111
  React component tests passed. Frontend suites used a temporary source copy with
  fresh `npm ci` dependencies after source-worktree Vitest workers timed out
  before running tests. No application workaround or lockfile change was made.
- Staff lint and production build passed. Changed-file formatting passed. The
  whole staff format check flags the unchanged `tests/session.test.js`; that
  pre-existing formatting discrepancy is deliberately left outside this change.
- A real local browser signed into a disposable administrator account, created a
  film, edited it, reloaded it, and opened two concurrent editors. The winning
  edit persisted; the stale edit retained its input and required a reload.
  PostgreSQL retained exactly three successful audit revisions. The public film
  endpoint returned the final title without audit fields.
- No applied migration, retained development/shared database, provider account,
  or deployment was changed during those original checks. They did not cover
  persistent media or #60; current status is in the poster/storage and scheduling guides.

See the secret-free [workflow evidence](../database/verification/film-administration.json).

See the [current acceptance audit](FILM-ACCEPTANCE.md) and
[deployment verification handoff](FILM-RAHTI-HANDOFF.md) for what still prevents #59 closure.
