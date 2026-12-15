#!/bin/sh
# Purges Umami data older than UMAMI_RETENTION_DAYS once a day, retrying hourly after a failure.
case "$UMAMI_RETENTION_DAYS" in
  ''|*[!0-9]*|0*) echo 'UMAMI_RETENTION_DAYS must be a positive whole number.' >&2; exit 1 ;;
esac
while :; do
  if psql --quiet --set days="$UMAMI_RETENTION_DAYS" --file /setup/retention.sql; then
    echo "Purged analytics data older than $UMAMI_RETENTION_DAYS days."
    sleep 86400
  else
    sleep 3600
  fi
done
