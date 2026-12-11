# Local rehearsal programme — December 2026

Migration `0025_local_rehearsal_programme.sql` adds 16 screenings on 14–15 December
2026 at 16:00 and 20:00 Helsinki time, across Oulu/Tampere 100/200-seat screens.
These future dates are intended for the 12 December local UI rehearsal.

This is date-bounded optional demo data, not a production programme. It executes
only on TCP loopback databases named `rio_dev` or `rio_dev_<suffix>`; other targets
receive a no-op notice. It also skips an empty development installation without
four configured screens and four known-runtime films. A recorded skip is not
proof of installed demo data; the versioned migration does not run again later.

It chooses four existing 60–180-minute films, preferring managed posters, and
retains their existing metadata/runtime. Exact existing slots are preserved.
Conflicts roll back the entire migration transaction. Unknown legacy runtimes
are conservatively bounded at the schema's 1000-minute maximum plus turnaround
for this additive import; ordinary scheduling services retain their stricter
unknown-runtime rejection. No triggers are disabled. The normal insert trigger
creates each protected CEO booking and ticket. No customer accounts, purchases,
reservations, paid states, payment events, prices or posters are fabricated.

## Local verification

A private native PostgreSQL backup was restored into a disposable local clone.
The ordinary migration runner applied prerequisite0024 and0025 there; replaying
0025 added no duplicates. The same runner then applied both to the explicitly
authorized retained local database. All pre-existing row fields matched the saved
baseline;16 new screenings each had exactly one protected CEO booking. The
verification clone was removed. No hosted/shared database was changed.

See [sanitized results](../database/verification/rehearsal-programme.json). This
is database verification, not a new browser/provider/deployment acceptance run.
Use catalogue date filters for14–15 December; existing12–13 December listings
include unknown-runtime films and are not changed by this migration.

Prerequisite0024 supplies owned-purchase schema support. Existing local accounts
and provider/email configuration remain independently required for their flows.
Do not publish database dumps, account details or private baseline snapshots.
