# Operations

## Run it

```bash
pnpm keygen                    # copy both lines into your secret manager / .env
pnpm install --frozen-lockfile && pnpm build   # the build needs the dev dependencies
NODE_ENV=production pnpm start # needs BACKOFFICE_MASTER_KEY and BACKOFFICE_STATIC_KEY
node scripts/create-user.ts --email owner@example.com --name "Owner" --role owner
```

Put a TLS-terminating proxy or platform in front (Fly, Caddy, Cloudflare). Set `TRUST_PROXY=true` only behind one.

## Hosting options

| Option | Approx. USD/month | Notes |
|---|---|---|
| Fly.io, Sydney | ~$4–7 | `fly.toml` included. One machine + 1 GB volume. Needs `fly volumes create backoffice_data --region syd --size 1` |
| DigitalOcean droplet (SYD1) | ~$5–8 | `docker compose up -d` behind Caddy. You patch the OS |
| Railway / Render | ~$5–10 | one service + one volume; confirm region |

All run the same Docker image (`Dockerfile`, Node 26.15.1). Prices change: check the provider pages.

## Backups

```bash
BACKUP_DIR=/path pnpm backup -- --keep 14        # encrypted snapshot, safe while the server runs
node scripts/restore.ts backups/backup-....db.enc --to /data/backoffice.db --force   # stop the server first
```

Run the backup daily (cron or the platform scheduler) and copy `BACKUP_DIR` off the host. Backups are AES-256-GCM encrypted with a key derived from `BACKOFFICE_STATIC_KEY` (or `BACKOFFICE_BACKUP_KEY`). **Test a restore** after setting it up, and keep the keys somewhere other than where the backups live.

## Key rotation

See the header of `scripts/rotate-key.ts`: back up, create a new master key, set `BACKOFFICE_OLD_KEYS`, run the script, then remove the old key.

## Upgrades

Docker: rebuild the image and restart. Without Docker: pull, `pnpm install --frozen-lockfile`, `pnpm build`, restart. Migrations run on boot and are recorded in `schema_migrations`. Take a backup first.

## Access control

Authentication lives in the app. To add Cloudflare Access later, put it in front of the admin hostname and bypass it for the webhook hostname (`HOOKS_HOST`), which is protected by signatures.

## Health

`GET /health` returns `{ok:true}` for platform checks.
