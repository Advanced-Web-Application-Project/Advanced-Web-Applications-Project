# Known film-history reconciliation and customer setup

## Approved local upgrade — 4 December 2026

The retained local database had `0014_film_administration.sql`, while main and
this worktree had immutable `0014_film_run_time_and_media.sql`. On 4 December the
user explicitly chose to reconcile and upgrade that retained local database.

This work reuses only the schema/history reconciliation already prepared in the
other #59 worktree: archived alternate 0014, exact checksum/schema preflight,
explicit CLI and forward 0015. It does not port that branch's film/UI services or
modify its pending source work. Canonical 0014 and archived alternate 0014 remain
byte-for-byte unchanged. Customer accounts now use **0016**, renamed while
unapplied to leave 0015 for reconciliation.

## Procedure and supported paths

1. Inspect the actual local target/ledger and every applied checksum. Retain a
   private full backup; restore it into an isolated copy and rehearse the upgrade.
2. Canonical history uses `npm run db:migrate:dev` from `backend/`.
3. The exact known alternate 0014 uses `npm run db:reconcile:film:dev` with the
   existing isolated-development, loopback, database-name and connected-target
   guards. Unknown checksums, unrelated drift or disabled guards stop the process.
4. Compare original business/audit fields and original ledger entries after
   upgrading. Run the normal command again to verify no pending migrations.

The explicit command actually executes canonical 0014, forward 0015 and customer 0016
in one transaction. It never renames/deletes the alternate ledger row or claims
canonical SQL was applied without executing it. Later normal runs validate the
archived source and the canonical chain. This local database now has 17 ledger
rows: 16 canonical migrations plus the retained alternate 0014. The active migration
directory contains only unique version numbers.

0015 preserves existing title, description, runtime, revision, timestamps, media
references, IDs and film-change events. It adds the remaining film schema/guards
on canonical databases. Previously manual canonical films become staff-managed
without inventing edit events. Scheduling/overlap and persistent posters remain
separate features; this reconciliation does not complete #59.

## Historical local result and limits — 4 December 2026

A private custom-format backup restored successfully and upgraded on an isolated
copy before the approved retained-local write. Original field fingerprints,
original ledger entries, 149 bookings, 159 tickets, 12 films, five film-change events
and seven staff-auth events were retained. A normal rerun applies nothing.
The backup and private evidence are in ignored `.local/backups/`; never commit
or expose them. Customer secret/origin are configured in ignored `backend/.env`.
No default account was created; SMTP is still unconfigured.

The migration/rollback/schema/account checks pass. The complete backend suite
still reports the two pre-existing public-film contract failures and their parent
suites in #59. No shared/CSC/deployed adoption is authorized by this local command.
Older worktrees without 0016 will reject the newer ledger until their migration
set is integrated. Do not remove ledger entries or run their older migration
runner as a workaround. See [account evidence](CUSTOMER-ACCOUNTS-VERIFICATION.md).

## Later implementation

The results above describe the 4 December upgrade, not the current runtime or
configuration. Later customer migrations and SMTP verification are recorded in
their respective feature documents. The #59 correctness follow-up is documented
in [staff film administration](FILM-ADMINISTRATION.md); it preserves the applied
migration chain and existing reconciliation path.
