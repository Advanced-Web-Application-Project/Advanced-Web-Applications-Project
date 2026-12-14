# Dedicated staff film pages

This staff UI milestone separates the existing catalogue and film editor. It
reuses the established [film administration](FILM-ADMINISTRATION.md) and
[poster upload](POSTER-STORAGE.md) contracts. It does not complete or take over
#59's backend/media/import/storage/persistence acceptance.

| Route | Responsibility |
| --- | --- |
| `/films` | Searchable retained catalogue, quiet automatic updates, New film and Edit links. |
| `/films/imports` | Administrator-only saved discovery/import history. |
| `/films/imports/:kind/:runId` | Paginated read-only coverage and outcome review. |
| `/films/new` | Dedicated metadata creation form. |
| `/films/:filmId/edit` | Dedicated metadata editor and explicit poster upload. |

`FilmList`, `FilmEditor` and `FilmEditorPage` replace the combined
`AdminFilmsView`. Pages compose feature services; backend validation, permissions,
revision checks, runtime/scheduling safeguards and media processing remain
unchanged. Cashier and invalid-ID routes do not load an editor; a missing record
has read-error/retry behavior and never becomes a creation form.

See [film import review](STAFF-FILM-IMPORT-REVIEW.md) for run states, permissions and
acceptance. This adds visibility only; CLI execution and identity resolution remain
separate. Existing catalogue/editor drafts and poster selection are unchanged.

## Drafts, sessions and poster selection

A same-tab, memory-only store retains each create/edit draft, its original film
revision, selected File and save-recovery state. Back/reopen and same-session
checks preserve them. Explicit Cancel edit/Discard draft, changed account, role,
city/session, sign-out or failed authentication checks clear them. Late responses
cannot restore a discarded draft or another identity's data. No draft, File,
contact or credential is put in browser storage.

The native file input stays mounted while a same-session check hides the editor,
including when its chooser changes window focus. Across route navigation the
selected File object is retained; the native input may be remounted empty, so an
explicit selected-poster filename identifies the file that Upload poster will
send. A full reload loses unsaved text/files and reads saved edit data again.

Film creation remains metadata first. A confirmed create opens that film's edit
route; poster selection/upload is then available. No poster upload happens
automatically. Upload saves only the poster, advances the confirmed film revision,
keeps unsaved title/runtime/description, and clears the selected File only after
confirmed success. A metadata save keeps a separately selected poster unsent.

Stale or unconfirmed writes block further saves/uploads. A truncated nominally
successful response is unconfirmed too. Explicit Reload latest film replaces
unsaved metadata with server data for review, keeps the selected File and uses
the actual returned revision; it does not submit. Unknown creation outcomes need
explicit catalogue review before another create, never title-based matching or an
automatic retry. Navigation and reauthentication do not replay writes.

## Search and return to scheduling

Catalogue search uses bounded public `q` context. Scheduling's Manage films link
carries one validated `returnTo` screening list/new/detail/edit route plus its
existing city/screen/date filters. Catalogue, editor and sign-in navigation retain
that context. External destinations, control characters, fragments, invalid IDs,
duplicate/unknown fields and nested return chains are rejected.

Return to scheduling refreshes available film choices while preserving the
screening draft, original edit revision, date/time and selected film. Newly
created or edited films are available for explicit selection. Returning never
changes the selected film or saves a screening automatically.

## Local acceptance and boundaries

[Sanitized verification evidence](../database/verification/staff-film-pages.json)
separates controlled tests from real local workflows. **53 staff unit/transport and 101 component checks passed**, alongside lint,
formatting and production build. **22 targeted local browser checks passed**. Playwright
uses the production staff build, real Express and disposable PostgreSQL/media.
Checks include create/edit, native chooser/session recovery, Back/search/reopen,
actual poster upload/rendering, scheduling return, full reload, stale save,
lost committed creation response, SQL corroboration, role restrictions, keyboard
focus and desktop/390px layout.

Backend/media services, migrations, dependencies, retained/shared data and
provider/deployment acceptance remain unchanged. No external provider, container
or Rahti verification is claimed. Synthetic paid fixture records only exercise
existing allocation protection. Seats/Bookings views and assisted-reservation
page restructuring remain follow-on work.
