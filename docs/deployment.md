# Deployment

The two apps deploy independently. The web app is a standard Next.js build; the API
is a compiled Node/Express service backed by PostgreSQL, or by MySQL with
`DATA_SOURCE=mysql`. For Hostinger (Node.js hosting + MySQL), follow
[Deploying to Hostinger](deploy-hostinger.md).

## Build

**API**

```bash
cd api
npm ci
npx prisma generate
npm run build        # tsc → dist/
npm run db:deploy    # apply migrations to the database DATA_SOURCE selects
npm start            # runs node dist/index.js
```

**Web**

```bash
cd web
npm ci
npm run build        # next build
npm start            # next start (defaults to port 3001)
```

Point the web app at the deployed API by setting `NEXT_PUBLIC_API_URL` at build time.

## Production environment

Set these before starting the API (see [Configuration](configuration.md) for the full
list):

- `DATA_SOURCE=supabase` — selects the hosted database and storage together
- `SUPABASE_DATABASE_URL` — runtime PostgreSQL URL (pooled is supported)
- `SUPABASE_DIRECT_URL` — direct PostgreSQL URL for Prisma migrations
- or, on a host that injects it, `DATABASE_URL` (plus `DIRECT_URL`), which
  overrides `DATA_SOURCE`
- `JWT_SECRET` — a fresh, long random string (different from dev/staging)
- `API_URL`, `FRONTEND_URL` — the real public URLs
- `CORS_ORIGINS` — any additional browser origins that call the API
- `TRUST_PROXY` — the number of proxies in front of the API (e.g. `1` behind nginx),
  so rate limiting sees real client IPs
- Mailtrap variables — set `MAILTRAP_USE_SANDBOX=false` and a verified `MAIL_FROM`
  domain once real delivery is required; otherwise mail is logged, not sent

For the web app:

- `NEXT_PUBLIC_API_URL` — the public API base URL

## Reverse proxy

A typical layout puts both apps behind one domain via nginx:

- `/api` and `/uploads` → the API (port 4000)
- everything else → the web app (port 3001)

When proxying, set `TRUST_PROXY` to match the number of proxy hops so the rate limiter
reads the correct client address.

## File storage

Set `STORAGE_DRIVER=supabase` in production, along with `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, and the bucket names. The local driver writes to the
API's own filesystem, which does not survive a redeploy on an ephemeral host and
is not shared between instances.

If you deliberately run the local driver in production, mount a persistent volume
at `STORAGE_LOCAL_DIR` (or the API's working directory) covering both `uploads/`
and `storage/private/`.

## Moving file storage without code changes

Database rows store stable object KEYS, not absolute URLs, and both apps resolve
keys through a configured base (`PUBLIC_FILES_BASE_URL` on the API,
`NEXT_PUBLIC_FILES_BASE_URL` on the web). Moving files between hosts is therefore
config + copy + one command. Example: Supabase Storage → Hostinger VPS disk:

1. **Prepare the VPS.** Deploy the API with `DATA_SOURCE=supabase` (database stays
   put) + `STORAGE_DRIVER=local` + `STORAGE_LOCAL_DIR=/data/ppia` (a persistent
   path), and serve `/uploads` from that directory via nginx, as in
   [Reverse proxy](#reverse-proxy) above. Set `API_URL` to the API's real public
   URL. Leave `PUBLIC_FILES_BASE_URL` empty — it defaults to
   `${API_URL}/uploads`.
2. **Copy the objects.** Download every object from the Supabase `uploads` bucket
   (and `PPIA_Private`) and place them under `/data/ppia/uploads/` (and
   `storage/private/`) with the **same keys**. Object keys are flat
   (`<timestamp>-<rand>.<ext>`), so this is a 1:1 copy.
3. **Normalise legacy rows.** Rows written before key-based uploads hold absolute
   URLs. From `api/`, with `LEGACY_PUBLIC_BASES` listing any retired bases:
   `npm run storage:normalize-keys` (dry run, review counts),
   then `npm run storage:normalize-keys -- --apply`. Scalar columns collapse to
   keys; rich-text HTML is rebased onto the current public base. Re-running is
   safe (idempotent).
4. **Point the web app.** Set `NEXT_PUBLIC_FILES_BASE_URL` to the same value as
   the API's `PUBLIC_FILES_BASE_URL` and rebuild/redeploy the web app
   (build-time variable). During the transition, add the old host to
   `NEXT_PUBLIC_IMAGE_HOSTS` so not-yet-rewritten absolute URLs keep loading;
   remove it afterwards.
5. **Verify, then decommission.** Check the members list (direct-loaded avatars)
   *and* a member detail page (optimizer-loaded photo) — the two paths exercise
   different allowlists. Confirm the API boot log shows the expected
   `Public files base: …`. Only then delete or privatise the old bucket.

## Pre-launch checklist

- [ ] `JWT_SECRET` is unique to production and kept secret
- [ ] `DATABASE_URL` points at the runtime database, `DIRECT_URL` points at its
      direct connection, and migrations are applied (`npm run db:deploy`)
- [ ] `FRONTEND_URL` / `CORS_ORIGINS` list only the real origins
- [ ] `TRUST_PROXY` matches the proxy topology; `RATE_LIMIT_DISABLED` is not set
- [ ] Mail is configured (or intentionally left in log-only mode)
- [ ] `NEXT_PUBLIC_API_URL` in the web build points at the production API
- [ ] `NEXT_PUBLIC_FILES_BASE_URL` is set and identical to the API's
      `PUBLIC_FILES_BASE_URL` (required whenever files live outside the API —
      Supabase Storage, a CDN — otherwise direct-loaded images break while
      optimizer-loaded copies keep working)
- [ ] `NEXT_PUBLIC_IMAGE_HOSTS` lists only hosts still in use (remove retired
      transition hosts)
- [ ] After any storage move: objects copied with identical keys, then
      `npm run storage:normalize-keys -- --apply` run from `api/` (dry run first)
- [ ] API boot log shows the expected `Public files base: …`
- [ ] `STORAGE_DRIVER=supabase` with its bucket credentials set — or, if running
      the local driver on purpose, its directories are on persistent storage
- [ ] A first `SUPER_ADMIN` account exists (see
      [Getting started](getting-started.md#6-create-your-first-admin))
- [ ] `GET /health` returns `{ "status": "ok" }` from the deployed API

## Notes and limitations

- **CI runs on every push and pull request** to `main`, `master`, and `develop` via
  [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). It checks both packages:
  the API job runs Prisma generation, typecheck, tests, and its production build; the
  web job runs typecheck, lint, tests, and `next build`. The web build uses an
  intentionally unreachable local API URL, so server-rendered public fetches exercise
  their documented empty-content fallback without external network or database access.
- **No Dockerfiles** are included; the build steps above assume a Node runtime.
- Scheduled-publish fields exist on content models, but confirm whether a scheduler is
  running in your environment before relying on timed publishing.
