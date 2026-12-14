import { randomUUID } from "node:crypto";

// Synthetic run metadata only, for a disposable database created by the caller.
export async function seedFilmImportReview(pool, filmId) {
  const ids = {
    incomplete: randomUUID(),
    complete: randomUUID(),
    stale: randomUUID(),
    interrupted: randomUUID(),
    import: randomUUID(),
  };
  async function discovery(id, status, age, complete = false) {
    await pool.query(
      `INSERT INTO tmdb_discovery_runs(id,target_database,target_oid,window_from,window_through,status,created_at,completed_at) VALUES($1,current_database(),(SELECT oid FROM pg_database WHERE datname=current_database()),'2026-11-15','2027-01-13',$2,clock_timestamp()-$3::interval,CASE WHEN $4 THEN clock_timestamp() ELSE NULL END)`,
      [id, status, age, complete],
    );
    await pool.query(
      `INSERT INTO tmdb_discovery_days(run_id,release_date,status,error_code) SELECT $1,d::date,CASE WHEN d::date='2026-12-22' AND NOT $2 THEN 'failed' ELSE 'complete' END,CASE WHEN d::date='2026-12-22' AND NOT $2 THEN 'INCOMPLETE_PROVIDER_TRAVERSAL' END FROM generate_series('2026-11-15'::date,'2027-01-13'::date,'1 day') d`,
      [id, complete],
    );
    await pool.query(
      `INSERT INTO tmdb_discovery_candidates(run_id,tmdb_id,title,adult,video,status,reason) SELECT $1,n,'Review film '||n,false,false,CASE WHEN $2 THEN CASE WHEN n%2=0 THEN 'included' ELSE 'excluded' END ELSE 'pending' END,CASE WHEN $2 AND n%2=1 THEN 'NO_THEATRICAL_RELEASE_IN_WINDOW' END FROM generate_series(1,31) n`,
      [id, complete],
    );
  }
  await discovery(ids.incomplete, "failed", "1 minute");
  await discovery(ids.complete, "complete", "2 minutes", true);
  await discovery(ids.stale, "running", "25 hours");
  await discovery(ids.interrupted, "running", "3 minutes");
  // More than one history page, including identical creation timestamps.
  for (let n = 0; n < 21; n++) {
    const id = randomUUID();
    await discovery(id, "complete", "2 hours", true);
    await pool.query(
      "UPDATE tmdb_discovery_runs SET created_at='2026-12-14T01:00:00.123456Z' WHERE id=$1",
      [id],
    );
  }
  await pool.query(
    `INSERT INTO tmdb_import_runs(id,target_database,target_oid,manifest_sha256,window_from,window_through,batch_size,status) VALUES($1,current_database(),(SELECT oid FROM pg_database WHERE datname=current_database()),repeat('a',64),'2026-11-15','2027-01-13',10,'running')`,
    [ids.import],
  );
  const statuses = [
    "inserted",
    "updated",
    "skipped",
    "needs-review",
    "failed",
    "pending",
  ];
  for (let n = 1; n <= 31; n++) {
    const status = statuses[(n - 1) % statuses.length];
    await pool.query(
      "INSERT INTO tmdb_import_items(run_id,tmdb_id,preview_title,status,reason,film_id) VALUES($1,$2,$3,$4,$5,$6)",
      [
        ids.import,
        n,
        `Imported preview ${n}`,
        status,
        status === "needs-review"
          ? "MANUAL_FILM_MATCH"
          : status === "skipped"
            ? "ARCHIVED_FILM"
            : status === "failed"
              ? "PROVIDER_UNAVAILABLE"
              : null,
        ["inserted", "updated"].includes(status) ? filmId : null,
      ],
    );
  }
  return ids;
}
