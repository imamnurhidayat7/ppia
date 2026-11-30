# Deploying to Hostinger (Node.js hosting + MySQL)

This guide moves the whole app to a Hostinger plan with Node.js web apps (Business or Cloud hosting):

- the web app (Next.js),
- the API (Express),
- the database (MySQL instead of Supabase Postgres).

It assumes the default branch already contains MySQL support: `DATA_SOURCE=mysql`, a build that picks the MySQL Prisma Client, and `npm run db:copy-to-mysql`.

Hostinger's own docs used here: [deploying a Node.js web app](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) and [environment variables](https://docs.hostinger.com/node.js/environment-variables). Hostinger notes that variables are injected into both the build and the running app, and that saving them redeploys.

## 0. Before you start

- **File uploads.** Hostinger overwrites the deployed app's files (`hbuilds/`, `public_html`) on every deployment. Uploads written to the API's own folder will therefore disappear.
  - **Keep files on Supabase Storage** (`STORAGE_DRIVER=supabase`). This is the simplest option and needs no file move.
  - **Or** point `STORAGE_LOCAL_DIR` at a folder outside the deploy directory, and confirm it survives a redeploy before relying on it.
- **Pick a quiet time.** New registrations or edits made on the old site after the copy in step 3 are not carried over. Either pause writes, or repeat the copy into a fresh, empty database right before switching DNS.

## 1. Create the MySQL database

In hPanel → Databases → MySQL, create a database and a user. Note:

- host,
- port (usually 3306),
- database name,
- user,
- password.

The connection string is:

```
mysql://USER:PASSWORD@HOST:3306/DATABASE
```

URL-encode special characters in the password (`@` → `%40`, `#` → `%23`, `/` → `%2F`).

To run steps 2 and 3 from your own computer, enable **Remote MySQL** for your IP in hPanel. Otherwise run them over SSH on the Hostinger server.

## 2. Create the tables

From `api/` on a machine that can reach the database:

```bash
DATA_SOURCE=mysql MYSQL_DATABASE_URL='mysql://USER:PASSWORD@HOST:3306/DATABASE' npm run db:deploy
```

`migrate deploy` needs no shadow database, so a hosting user without `CREATE DATABASE` rights is fine.

## 3. Copy the data from Supabase

Use Supabase's **direct** connection string (Project settings → Database, port 5432), not the pooled 6543 one.

```bash
cd api
export SOURCE_DATABASE_URL='postgresql://postgres:…@db.<project>.supabase.co:5432/postgres'
export TARGET_DATABASE_URL='mysql://USER:PASSWORD@HOST:3306/DATABASE'
npm run db:copy-to-mysql -- --check   # checks only
npm run db:copy-to-mysql              # copies
```

The script only reads from Supabase. Before copying it checks three things:

- the two schemas match;
- MySQL is empty;
- no unique text values differ only by letter case.

**If the check reports duplicates such as `Budi@x.com` and `budi@x.com`, sort them out in Supabase first.** MySQL treats them as the same value. When it finishes, it confirms that row counts match in every table.

## 4. Deploy the API

Websites → Create site → **Web App** → import the GitHub repository, then set:

| Setting | Value |
| ------- | ----- |
| Framework preset | Express (or Other) |
| Root directory | `api` |
| Node version | 22 or 24 |
| Build command | `npm run build` |
| Entry file | `dist/index.js` |

Environment variables (set them **before** the first build, because the build reads `DATA_SOURCE`):

```
NODE_ENV=production
DATA_SOURCE=mysql
MYSQL_DATABASE_URL=mysql://USER:PASSWORD@HOST:3306/DATABASE
JWT_SECRET=<openssl rand -hex 32>
API_URL=https://api.your-domain
FRONTEND_URL=https://your-domain
TRUST_PROXY=1
# Files stay on Supabase Storage:
STORAGE_DRIVER=supabase
SUPABASE_URL=…
SUPABASE_SERVICE_ROLE_KEY=…
SUPABASE_STORAGE_BUCKET=…
SUPABASE_STORAGE_PRIVATE_BUCKET=…
# Mail, YouTube etc. as today (see configuration.md)
RESEND_API_KEY=…
MAIL_FROM=…
```

When the API boots, its log should show `Data source: mysql — database HOST:3306/DATABASE` and the `Public files base:` line. Check `https://api.your-domain/health`.

## 5. Deploy the web app

Create a second Web App on its own domain or subdomain from the same repository:

| Setting | Value |
| ------- | ----- |
| Framework preset | Next.js |
| Root directory | `web` |
| Node version | 22 or 24 |

Build-time environment variables (a change needs a rebuild):

```
NEXT_PUBLIC_API_URL=https://api.your-domain
NEXT_PUBLIC_FILES_BASE_URL=<same value as the API's "Public files base" log line>
```

## 6. Switch over

1. Test the new site on its Hostinger URLs: login, registration, articles, events, uploads and PEMIRA.
2. Point DNS at Hostinger.
3. Keep the Supabase project untouched until you are confident. It is the backup and the way back.
