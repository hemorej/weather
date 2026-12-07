# infra — weather.jerome-arfouche.ca

Production runs on the shared DigitalOcean droplet described in
`~/Code/util/infra/` (OS, nginx globals, backups, restore). This directory is
everything specific to this app. Facts as of 2026-10-23.

## Where it lives

| | |
|---|---|
| Domain | `weather.jerome-arfouche.ca` (`www.` → apex, port 80 → https) |
| Stack | Nuxt 4 / Nitro (`node server/index.mjs`) behind nginx; no database |
| Process | supervisor program `daemon-916152`, `user=forge`, **port 9000**, log `/home/forge/.forge/daemon-916152.log` |
| Site root | `/home/forge/weather.jerome-arfouche.ca/current/` → `releases/<id>/`, 4 releases kept (`deploy.conf`); nginx serves `current/.output/public` and proxies the rest to `0.0.0.0:9000` |
| Forge site id | `3266687` |
| TLS | Let's Encrypt via certbot (webroot `/home/forge/.letsencrypt`), renewed by `certbot.timer`; certificate in `/etc/letsencrypt/live/weather.jerome-arfouche.ca/` |
| Runs as | `forge` |

## Files here

| File | Purpose | Applied how |
|---|---|---|
| `deploy.conf` | This app's settings for the shared `/usr/local/bin/deploy` script (`/etc/deploy/apps/weather.conf`) | By hand, as root; `./snapshot.sh` flags drift |
| `secrets.list` | Keys the DigitalOcean secret `weather` must hold (names only) | Read by the deploy job |
| `forge_deploy.sh` | The old Forge deploy script. Not used since the SSH deploy; kept only so the Forge deploy can be restored until the site is removed from Forge | — |
| `nginx.conf` | The vhost (`/etc/nginx/sites-available/weather.jerome-arfouche.ca`) | By hand; `./snapshot.sh` flags drift |
| `supervisord.conf` | The Nitro daemon (`/etc/supervisor/conf.d/daemon-916152.conf`) | Created by Forge's *Daemons* page; `./snapshot.sh` flags drift |
| `forge-conf/` | Forge-generated includes, read-only reference. `site.conf` holds the `proxy_pass http://0.0.0.0:9000`, headers and the `.`-file deny rule | Refreshed by `./snapshot.sh` — except `before/ssl_redirect.conf` (hand-edited to `include snippets/http-redirect.conf`) and `before/redirect.conf` (hand-edited to the certbot certificate paths), which are `check` files: Forge may regenerate them, re-apply if `./snapshot.sh` shows DRIFT |
| `env.example` | Names of the variables in the server-side `.env` (rendered from the secret at deploy time) | — |
| `manifest`, `snapshot.sh` | What to compare with the server, and the script | `./snapshot.sh` |

## Server layout

```
/home/forge/weather.jerome-arfouche.ca/
  .env                       rendered by the deploy from the DO secret `weather` (0600); the supervisor program sources it
  current -> releases/<id>
  releases/<id>/
    .output/                 Nitro bundle, built on the GitHub runner
      public/fonts -> /mnt/data-volume/weatherfonts   (link created by the deploy: `LINKS` in deploy.conf)
```

The block volume only holds the fonts (`/mnt/data-volume/weatherfonts`, ~120 KB). Releases from before the SSH deploy
(numeric Forge ids) are pruned like the others; the deploy orders releases by modification time.

## Deploy

1. Push to `main` → `checks` job (typecheck, `pnpm build`, packs `.output/` as the `release` artifact) → `deploy` job
   (environment `production`): fetches the DO secret `weather`, checks it against `secrets.list`, renders `.env`, and
   pipes the release over SSH to the forced command `deploy weather`.
2. On the droplet `/usr/local/bin/deploy` unpacks `releases/<ts>`, installs `.env`, links the fonts, swaps `current`,
   then `supervisorctl stop daemon-916152:…`, waits up to 15 s for port 9000, `start` (a plain `restart` raced the old
   process and crash-looped with `EADDRINUSE`), and health-checks `https://weather.jerome-arfouche.ca/` locally; on
   failure it goes back to the previous release. Expect a few seconds of 502 per deploy.
3. Roll back: `ssh -i <key> forge@<droplet> rollback`.

Change a secret: `doctl secrets set weather --region tor1 --value KEY=value` (never `update --replace`, it drops other keys),
then run the CI workflow on `main` (Actions → CI → Run workflow) — the new value reaches the server only on a deploy.

`forge` may run `supervisorctl restart|start|stop|status|update` without a password (`util/infra/droplet.md`).

## nginx

`nginx.conf` is the only app with rate limiting switched on: `limit_req zone=weather_api burst=60 nodelay`
(zone declared in `~/Code/util/infra/nginx/conf.d/rate-limits.conf`, 20 req/min per IP) — it exists to blunt
abuse of `/api/*`, each call of which fires several billed upstream requests. It serves `/_nuxt/` and `/fonts/`
with `gzip_static` and `expires 1y; immutable`, and includes `forge-conf/3266687/site.conf` for the proxy.
Bot rules come from `snippets/bot-mitigation.conf`.

## TLS (certbot)

The certificate covers `weather.jerome-arfouche.ca` and `www.weather.jerome-arfouche.ca` (the `www` server in
`forge-conf/before/redirect.conf` uses it too). Certbot renews through the webroot `/home/forge/.letsencrypt`, served
by the `^~ /.well-known/acme-challenge/` location in `nginx.conf` (`root`, so tokens live under
`.well-known/acme-challenge/`), and reloads nginx through a deploy hook. HSTS is on for this host, so a lapsed
certificate locks visitors out: watch `certbot renew --dry-run` and an SSL-expiry monitor.

Setup (as root, once; install `nginx.conf` first so the challenge location exists, then switch to the new
certificate by installing the two files again):

```bash
certbot certonly --webroot -w /home/forge/.letsencrypt \
  -d weather.jerome-arfouche.ca -d www.weather.jerome-arfouche.ca \
  --deploy-hook 'systemctl reload nginx' -m <email> --agree-tos
certbot renew --dry-run
```

Forge's renewal job for this site (`/etc/cron.d/letsencrypt-renew-domain-1768515`, script
`/root/.letsencrypt-renew/3566921`) is removed after cutover; it would otherwise rewrite the vhost's certificate paths.

## Leaving Forge — what needs a new owner

- **vhost includes** — inline `forge-conf/3266687/site.conf` and the redirects, drop the `# FORGE …` lines.
- **The daemon** — `supervisord.conf` is an ordinary supervisor program and stays as is.
