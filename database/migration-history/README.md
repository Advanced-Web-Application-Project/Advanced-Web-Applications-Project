# Preserved alternate film migration

`0014_film_administration.sql` is the original immutable migration published on
`feature/59-film-administration` (commit b70812f). Its SHA-256 is:

`8b3720a0efdabc586c9b934505652945ba6c83596efff8fe9658703abc1957a9`

Main separately published `0014_film_run_time_and_media.sql` in PR #116. Only
main's version belongs in the active ordered migration directory. This archive
preserves the alternate file's exact bytes, name and checksum; its existing
ledger entry is never renamed, deleted or replaced.

The explicit local reconciliation command recognizes only that exact historical
entry, validates its schema and every canonical ledger entry, then actually runs
canonical 0014 and 0015 atomically. Later migration runs validate the retained
entry and its archived source alongside the canonical chain. Unknown histories
remain errors. See [procedure and evidence](../../docs/FILM-RECONCILIATION.md).
