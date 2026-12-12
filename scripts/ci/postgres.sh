#!/usr/bin/env bash
# Disposable runner-only PostgreSQL. Never accepts a database URL/shared target.
set -euo pipefail
: "${RUNNER_TEMP:?RUNNER_TEMP is required}"
if [[ "${GITHUB_ACTIONS:-}" != true || "$RUNNER_TEMP" != /* || "$RUNNER_TEMP" == / ]]; then
  echo 'Use only a disposable Actions runner (or an explicitly isolated rehearsal).' >&2
  exit 1
fi
rio_pg_bin="${RIO_CI_PG_BIN:-/usr/lib/postgresql/18/bin}"
rio_pg_data="$RUNNER_TEMP/rio-ci-postgres"
case "${1:-}" in
  install)
    [[ "${RUNNER_OS:-}" == Linux ]]
    sudo install -d /usr/share/postgresql-common/pgdg
    sudo curl --fail --silent --show-error --location \
      https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      --output /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
    gpg --show-keys --with-colons /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc | \
      awk -F: '$1 == "fpr" { print $10 }' | grep -Fx B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8
    echo 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main' | \
      sudo tee /etc/apt/sources.list.d/rio-pgdg.list > /dev/null
    sudo apt-get update
    sudo apt-get install --yes --no-install-recommends postgresql-18
    ;;
  start)
    [[ ! -e "$rio_pg_data" ]]
    "$rio_pg_bin/postgres" --version | grep -E '^postgres \(PostgreSQL\) 18\.'
    "$rio_pg_bin/initdb" -D "$rio_pg_data" --username=rio_ci \
      --auth-local=trust --auth-host=trust --no-locale --encoding=UTF8
    "$rio_pg_bin/pg_ctl" -D "$rio_pg_data" -l "$RUNNER_TEMP/rio-ci-postgres.log" \
      -o "-h 127.0.0.1 -p 55439 -k $RUNNER_TEMP" -w start
    "$rio_pg_bin/createdb" -h 127.0.0.1 -p 55439 -U rio_ci rio_test_ci
    ;;
  stop)
    if [[ -f "$rio_pg_data/postmaster.pid" ]]; then
      "$rio_pg_bin/pg_ctl" -D "$rio_pg_data" -m fast -w stop
    fi
    ;;
  *) echo 'Usage: postgres.sh install|start|stop' >&2; exit 1 ;;
esac
