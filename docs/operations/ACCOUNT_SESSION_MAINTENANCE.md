# Account session maintenance

Runbook for the retention maintenance of [ADR-0042](../adr/0042-account-session-retention.md). It minimizes device metadata of sessions revoked more than 90 days ago and deletes sign-out boundaries that the provider confirmed more than 90 days ago. It never deletes, revokes or restores a session, never touches a pending boundary or an owner generation, and never calls Supabase Auth.

> **Irreversible.** Minimized metadata and deleted boundaries can only be restored from an authorized backup. Reverting the application does not bring them back.

## Run it

On the VPS, from the current release, after `prisma migrate deploy`:

```sh
# Dry run (the default): counts only, writes nothing.
sudo -u demi -H sh -c 'cd /srv/demi/current && /usr/bin/node --env-file=/etc/demi/demi.env scripts/account-session-cleanup.mjs --dry-run'
# Apply.
sudo -u demi -H sh -c 'cd /srv/demi/current && /usr/bin/node --env-file=/etc/demi/demi.env scripts/account-session-cleanup.mjs --apply'
```

Node.js accepts `--env-file` only on its own command line. In `NODE_OPTIONS` it is refused with exit code 9. `npm run account:sessions:cleanup -- --dry-run` runs the same script where the environment is already loaded. The command needs the development dependencies that the documented `npm ci --include=dev` installs (`jiti`).

**Check the output, not only the exit code:** every run that did its work prints one `account_session_maintenance` report.

Options: `--batch-size N` (default 500, at most 1000) and `--max-batches N` for each of the two steps (default 20, at most 200).

| Exit code | Meaning | Action |
| --- | --- | --- |
| 0 | every eligible record was handled (dry run: counted) | none |
| 1 | invalid options, no database, or a step failed | read the output, correct the cause, run again |
| 9 | Node.js itself refused to start, for example because the environment file is missing or unreadable | correct the path or its permissions |
| 2 | no failure, but eligible records remain | run again, or wait for the next scheduled run |

## Output

One line of aggregate JSON, without any account, session or hash. An example, formatted:

```json
{
  "mode": "APPLY", "executedAt": "2026-12-22T20:15:00.000Z", "durationMs": 184, "batchSize": 500, "maxBatches": 20,
  "revokedSessionMetadata": { "status": "COMPLETED", "cutoff": "2026-09-23T20:15:00.000Z", "batches": 2, "eligible": 731, "changed": 731, "skipped": 0, "moreWork": false },
  "confirmedBoundaries": { "status": "COMPLETED", "cutoff": "2026-09-23T20:15:00.000Z", "batches": 1, "eligible": 12, "changed": 12, "skipped": 0, "moreWork": false },
  "retainedPendingBoundaries": 3, "errors": 0, "moreWork": false
}
```

- `revokedSessionMetadata.changed`: sessions minimized. Every one of these rows is kept as revocation evidence.
- `confirmedBoundaries.changed`: boundaries deleted.
- `skipped`: locked, or already handled by another run. The next run takes them.
- `retainedPendingBoundaries`: unresolved sign-outs older than 90 days (counted up to 10,000), kept on purpose. Their owners see the warning on the device page and can retry there. Never confirm or delete them by hand: that admits sessions that DEMI is denying.

## Interruption and overlap

Each batch commits on its own. After a crash, a kill or a lost connection, run the same command again; it continues with what is left. Overlapping runs, on one host or several, are safe: they skip each other's records.

## Schedule (example)

Once a day is enough. Use one external timer for the deployment, not one per PM2 process, and nothing inside Next.js. No deploy step installs these files:

- [`deploy/systemd/demi-account-session-cleanup.service.example`](../../deploy/systemd/demi-account-session-cleanup.service.example)
- [`deploy/systemd/demi-account-session-cleanup.timer.example`](../../deploy/systemd/demi-account-session-cleanup.timer.example)

```sh
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-account-session-cleanup.service.example /etc/systemd/system/demi-account-session-cleanup.service
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-account-session-cleanup.timer.example /etc/systemd/system/demi-account-session-cleanup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now demi-account-session-cleanup.timer
journalctl -u demi-account-session-cleanup.service -n 20 --no-pager
```

Run the dry run by hand and read its counts before enabling the timer. Before rolling back to a release without this command, stop it: `sudo systemctl disable --now demi-account-session-cleanup.timer`.
