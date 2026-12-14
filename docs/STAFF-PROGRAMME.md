# Staff screening programme

[Programme lifecycle](PROGRAMME-LIFECYCLE.md) adds explicit administrator removal
of unused future screenings and cancellation of eligible unpaid ones. Archive
includes distinct Removed/Cancelled history alongside finished screenings. These
persisted states free the schedule slot; automatic finished classification below
remains read-only. Paid/invoiced/unresolved-payment cancellation is excluded.

## Page flow

Screenings follows screen -> scheduled date -> chronological poster/showtime rows.
Administrators see OULU 1, OULU 2, TAMPERE 1 and TAMPERE 2; cashiers see their
own city's two screens. Numbers are presentation ordinals, not replacement IDs.
Rows show runtime, start/end, screen-ready time and schedule-derived status, with
Seats/Bookings and future administrator editing. Descriptions and occupancy totals
remain in their dedicated film/operational views. Repeated films retain their
individual positions in start-time order.

Programme and Archive are separate views. Switching keeps the chosen screen and
returns to its date list. All scheduled dates remain accessible, with no Apply
filters step or hidden date/row cutoff in programme metadata. Existing bounded
occupancy-list API limits remain unchanged. Reload/deep links and operational
return links retain screen/date/archive context.

All screens and All dates use the existing secondary button appearance while
remaining navigation links. Routine Refresh controls are absent from Programme,
Dashboard, Films, Seats and Bookings. Visible read-only workspaces update quietly
every 30 seconds without resetting navigation/search/inspection focus. Failures
still offer Try again. Editor conflict reloads and uncertain mutation recovery
remain deliberate; a periodic read never saves or retries a write. Active
reservation drafts retain their frozen quote/request safeguards.

Add screening carries its screen/date into the dedicated form. One named screen
selector derives its city. A selected date suggests a visible 18:00 start for
review; otherwise the start stays empty. An existing unsaved draft takes precedence
over URL defaults. Film selection previews poster/runtime and, for unambiguous
times, end/ready times. No navigation or selection saves automatically. Successful
create/edit offers Return to programme for the actual saved screen/day.

## Detail posters and actions — 14 December 2026

Screening details reuse FilmPoster with the nullable `film_artwork_url` from the
protected staff detail response. Missing/failed artwork uses the standard RIO
placeholder. The existing occupancy snapshot supplies the retained film URL;
public seat/availability responses remain unchanged. The staff reservation summary
uses the same poster presentation through its selection/review/confirmation steps;
see [reservation UI](STAFF-RESERVATION-UI.md).

Future administrator Edit and available Remove/Cancel actions share a compact
control row. The former standalone Manage screening panel is removed from this
view. The same lifecycle component still owns blockers, version review, reason,
explicit confirmation and uncertain-outcome recovery. Cashier scope, edit gates,
paid/invoiced blockers and protected CEO allocation rules are unchanged.

Desktop/mobile checks and real PostgreSQL lifecycle/public-seat coverage are in
[UI review follow-up evidence](../database/verification/ui-review-followup.json).

## Automatic archive

The backend uses one database timestamp per programme read:

| State | Boundary |
| --- | --- |
| Scheduled | Before the exact start. |
| In progress | Start reached, before runtime-based end. |
| Turnaround | End reached, before the additional 30 minutes ends. |
| Archived | Runtime plus 30-minute turnaround reached. |
| Runtime needed | Usable runtime missing; no end is guessed. |

These are scheduled times, not projector playback confirmation. Midnight/DST use
exact instants. Classification is derived on reads, so downtime requires no catch-up
job or migration. The visible page refreshes quietly every 30 seconds. Unknown-runtime
historical entries remain available for repair. Timing uses the retained film runtime;
this milestone does not add a per-screening historical runtime snapshot.

Archive never deletes or changes screening/booking/ticket records or charged amounts.
History retains Seats/Bookings. Started screenings hide editing; new reservations
are suppressed outside the existing eligibility window, retaining pending recovery.
Existing server permissions, overlap/turnaround rules, DST choice, revision checks,
allocation protections and same-session draft/uncertain-save recovery remain.

## API

`GET /api/staff/screening-programme` requires the existing staff session and returns
`Cache-Control: no-store`. Optional `cityId`/`screenId` are strict positive IDs;
unknown/duplicate/array parameters fail. Foreign cashier scope is denied, and the
repository independently scopes results. Response: `as_of`, permitted `cities` and
`screens`, and screening metadata with IDs, title, managed artwork URL, runtime,
exact start/end/occupied-until and `status` (`scheduled`, `showing`, `turnaround`,
`archived`, `runtime_missing`). There are no contacts, credentials or per-place
occupancy payloads. Staff detail adds `screen_name` and timing/status; public seat
responses do not gain these staff fields.

## Scope and evidence

Film discovery/import, publish/approval, paid cancellation/refunds, recurring scheduling
and physical screen administration are separate work. Future film discovery may
check nightly and begin with a recent-month release import; territory, exact window
and provider/update rules remain undefined. No importer or automation was scheduled.

See [local acceptance evidence](../database/verification/staff-screening-programme.json).
The later [staff cleanup verification](../database/verification/staff-ui-cleanup.json)
records fresh automatic-update/navigation acceptance for the current source.
Component tests use controlled responses. Browser checks use production React,
actual Express, managed fixture artwork and generated PostgreSQL databases, including
real create/edit and a real-clock automatic archive transition. External providers
and hosted deployment are not verified by these checks.
