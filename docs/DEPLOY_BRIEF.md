# Meri deployment brief

> Written 2026-11-21 for the agent that deploys Meri to a VPS. main at the commit that added this file.
> merlin relays between you and the Claude session that built the planner; ask through merlin when unsure.
> This is a brief, not a plan of record: decisions below were made with merlin; anything marked **open**
> is for merlin to decide, not you.

> To set up a new server step by step, follow [DEPLOY_NEW_VPS.md](DEPLOY_NEW_VPS.md) (Chinese).

## 1. Read first

`CLAUDE.md`, then `docs/PROJECT.md`, `docs/ARCHITECTURE.md` (§2 tech table: every provider and its limits),
`docs/CODEBASE_GUIDE.md` §1–5, `src/agents/README.md` §6, and `.env.example` (every variable, Chinese comments).

## 2. What you are deploying

One Next.js 16.3.5 app (`npm run build`, `npm run start`), Node 24, PostgreSQL, no other services. The plan
workflow runs inside the Next.js server process (Mastra); 12306 trains start a child process only when
`RAIL_PROVIDER=12306`. Files the server writes and must keep across restarts: `.cache/` (daily call counters
per provider, Tianditu caches) and `MERI_MEDIA_DIR` (runtime place photos). `public/photos/` (the city photo
catalog) ships with the code.

## 3. Open decision first: where (merlin decides)

- **China server**: needs ICP 备案 + 公安备案. merlin's friend's old filing may be void because the friend's ECS
  expired. First step: check the filing at beian.miit.gov.cn; if it still exists, ask the same cloud vendor
  about re-接入 on a new server; if cancelled, a new filing takes 1–3 weeks. Never set up any tunnel or proxy
  on a China server to reach blocked sites (Wikimedia etc.).
- **HK / JP server**: no filing. Unknown whether Tianditu accepts it (see §4). Kimi, 12306 and Tianditu are
  domestic, so latency is higher.

## 4. Hard rules (each learned the hard way)

1. **Tianditu**: one probe at a time; on HTTP 418 or a CloudWAF "访问被拦截" page, stop for the day, no retries.
   On 2026-11-21 three quick hand-typed curl calls from one machine got a 418. A 浏览器端 key whose domain
   whitelist is filled is refused from servers (code 301012, 「Key权限类型为:浏览器端」). Checked 2026-12-07 on the
   Aliyun server: the key in use is of type 浏览器端 with an **empty** domain whitelist, and it works from the
   server with no IP added (the plan map's tiles load through `/api/map-tiles`). It never reaches a browser (the
   server relays tiles since 1.2104), so this is safe for now. If Tianditu ever requires a domain on browser keys,
   switch `TIANDITU_API_KEY` to merlin's 服务端 key and add the server's public IP to its whitelist. Never print keys. Best probe: run Meri's own code
   path once (a plan or a location lookup), not hand-written curl. In cmd, percent-encode the `ds` JSON.
2. **Never commit or print secrets.** Keys live only in the server's environment / `.env.local` on the
   server. Do not paste keys into chat or logs.
3. **`NODE_TLS_REJECT_UNAUTHORIZED` must not be set on the server** (merlin's dev shell sets it for a
   corporate proxy).
4. **Money**: every Generate plan spends Kimi + search money. Say the cost before any live run (about
   ¥0.3–0.5 a plan). `PAID_CALLS_ENABLED=false` is the kill switch.
5. **Product code changes go through merlin**; your scope is deployment config, scripts and docs.
   Code changes known to be needed are listed in §6 for the planner session or for merlin to assign.

## 5. Steps

1. Server: Node 24, git checkout of `main` (public repo; from China use a GitHub mirror prefix, a shallow clone and
   skip `assets/`, design files the server never reads: `git clone --depth 1 --filter=blob:none --sparse <url>`, then
   `git sparse-checkout set --no-cone '/*' '!/assets/'`; check `git rev-parse HEAD` against GitHub), `npm ci`, `npm run build`, run with a process manager (systemd or
   pm2) as a non-root user; reverse proxy (nginx or Caddy) with HTTPS on 443.
2. Reverse proxy must **overwrite** the client address header: nginx `proxy_set_header X-Real-IP $remote_addr;`
   (Caddy `header_up X-Real-IP {remote_host}`). `src/platform/http/client-address.ts` trusts `x-real-ip`, then
   the last `x-forwarded-for` entry; per-IP limits depend on it. Server-sent events (`/api/trips/*/plan-runs/*/events`)
   run for minutes: they already send `X-Accel-Buffering: no`; raise the proxy read timeout (≥ 10 min).
3. PostgreSQL 18 with the pgvector and pg_trgm extensions (distribution packages or the `pgvector/pgvector:pg18`
   image), data on persistent storage, bound to localhost only. Development runs the same versions from Homebrew
   (see `docs/ARCHITECTURE.md` 8.1). Run migrations with `DATABASE_URL=… npm run db:migrate` as a user that may
   create extensions (migration 0014 creates `pg_trgm` and `vector`).
   **Catalog:** the catalog data is private: it never goes into the public repo, and it stays on the server only
   while an import runs. merlin decided 2026-12-05 (the server cannot reach GitHub and has no SSH key from his
   Mac) that uploading `data/cities`, `data/enrichment` and `data/samples` as a tarball, importing on the server
   with `CATALOG_DIR` pointing at it, and deleting the files right after is fine; the tunnel below still works.
   Where everything is (checked
   2026-11-27, private repo `meiyulin22/meri-catalog-cn` at `9a86a70`):

   | What | Where | On a new computer |
   | --- | --- | --- |
   | 2284 entries (OCR extraction, the expensive part) | private repo, `data/cities/*.ndjson`, on GitHub | nothing to redo |
   | 1438 summaries in Meri's voice (B2, 1.2222) | private repo, `data/enrichment/summaries.ndjson`, on GitHub | nothing to redo; the import merges it |
   | Vectors (embeddings) | only in a database; not in git | `embed-catalog.ts` recomputes them, about ¥0.1 and a few minutes |
   | Guide PDFs and their OCR (`.work/`) | merlin's Mac only, git-ignored | not needed to import; only for re-extracting or re-checking rewrites |

   Import from any computer, not only merlin's Mac: clone this repo (`npm install`) and the private repo with
   merlin's GitHub account, and give `.env.local` at least `CATALOG_DIR` (the private repo's root),
   `DASHSCOPE_API_KEY` and `EMBEDDING_BASE_URL`. `.env.local` is not in git; merlin keeps the keys himself. Then
   through an SSH tunnel: `ssh -N -L 15432:localhost:5432 <server>`, then
   `DATABASE_URL=postgresql://<user>:<password>@localhost:15432/meri node --env-file=.env.local --import tsx
   scripts/import-catalog.ts --dry-run` (the command-line `DATABASE_URL` wins over `.env.local`). It should print
   `2284 entries … 1438 summaries from the enrichment file`; then run it again without `--dry-run`. Then, through
   the same tunnel, `scripts/embed-catalog.ts` fills the vectors. Do not rerun OCR, extraction or
   `scripts/rewrite-catalog-summaries.ts`: their results are already in the private repo. The server itself needs
   `DASHSCOPE_API_KEY` and `EMBEDDING_BASE_URL` for query vectors at run time.
   Sample trips (C1): follow the private repo's `data/samples/README.md`. Best run on the server itself:
   `scripts/samples.ts import --dir <private repo>/data/samples` writes the sample trips (trips, runs, events and
   plan versions as exported; rows already there are skipped) and copies the photos they downloaded into
   `MERI_MEDIA_DIR`; through a tunnel, add `--media-dir` and copy those photos to the server. They are real
   plans that were paid for once; do not regenerate them.
4. Environment: copy `.env.example` to the server's `.env.local` and fill it. Set on purpose: `HOTEL_PROVIDER`,
   `FLIGHT_PROVIDER`, `RAIL_PROVIDER`, `PLAN_SEARCH_PROVIDER`. Launch limits agreed 2026-11-19:
   `PLAN_RUNS_PER_DAY=15`, `PLAN_RUNS_PER_GUEST_PER_DAY=2`, `PLAN_RUNS_PER_IP_PER_DAY=2`. Set
   `MET_NORWAY_USER_AGENT` to `Meri/<version> <site URL>` (no personal email).
5. Writable dirs: `.cache/` in the app directory and `MERI_MEDIA_DIR`, owned by the app user, backed up.
6. Smoke test, in order, one call each, free first: home page loads; create a journey (Kimi, cheap); Tianditu
   location lookup once (rule §4.1); weather: one Open-Meteo and one MET Norway request from the server, time
   them (from merlin's Mac Open-Meteo lost ~13% of connections); then **one** Generate plan after merlin agrees
   the cost.
7. Report back to merlin: server location, what passed, timings, every failure with its log line.

### PDF export on Ubuntu (1.2200)

- The production dependencies `playwright` and `@playwright/browser-chromium` are pinned together. Run `npm ci`
  under the Meri service account so Chromium downloads to a location the process can read. If deployment uses
  a different build account, set the same `PLAYWRIGHT_BROWSERS_PATH` for the install and the service.
- On Ubuntu, run `npx playwright install-deps chromium` and install the `fonts-noto-cjk` OS package. In a
  container, include these system packages and the bundled browser in the runtime image. Chromium runs headless.
- The print browser opens `http://127.0.0.1:${PORT:-3000}`. Set `MERI_PDF_PRINT_ORIGIN` to the app's internal
  HTTP origin if it differs. The PDF route streams NDJSON with `X-Accel-Buffering: no` and a 60-second export
  deadline. A PDF export needs no PDF volume and does not use the planning provider keys.
- Sample trips export too (2026-12-06): `GET /api/samples/<slug>/pdf` prints `/samples/<slug>/print` once per plan
  version and keeps it in `.cache/sample-pdf/`; later downloads read the file. Clicking each sample's 「导出 PDF」
  once after a deploy prints them ahead of visitors.
- Smoke-test a saved Chinese plan with the service account. Check the font, page breaks, contents links and
  download through the reverse proxy. This check reads a saved plan and spends no model quota.

### Static files through the CDN (1.2245)

- Aliyun CDN domain `static.geniussrecs.com` (set up 2026-12-07): origin `106.14.86.37`, default origin HOST
  `geniussrecs.com`, origin protocol HTTPS 443, origin SNI `geniussrecs.com`; caps 2 GB traffic and 1 million
  HTTPS requests per day (over a cap the CDN domain goes offline until the next day; no overdraft); DNS `static`
  CNAME to the Aliyun-given `…w.kunlunaq.com`. The query string must stay part of the cache key (do not turn on
  「忽略参数」): `/_next/image?url=…&w=…` and `?v=` depend on it.
- Switch: `NEXT_PUBLIC_ASSET_ORIGIN=https://static.geniussrecs.com`, in **both** places: the build environment
  (client code, `images.path` and `assetUrl()` are fixed at build) and the server's `.env.local` (`next start`
  reads `next.config.ts` again: `assetPrefix` for the page's JS/CSS and the CORS headers come from there).
  Either one missing still works, half through the CDN; both missing is the old behaviour.
- What goes through the CDN: `/_next/static` (JS, CSS, fonts, CSS background images, bundled with hashed
  names), `/_next/image` (every `next/image` photo), and the `public/` files that `assetUrl()` names (logo,
  red panda atlases and clips) with `?v=<commit>` from `REVISION`. Pages, `/api`, plan streams, PDFs, map tiles
  and `/media` photos stay on `geniussrecs.com`.
- CORS: with the switch on, the site sends `Access-Control-Allow-Origin: *` on those public, cookie-free paths and
  the CDN passes it on, so fonts, CSS masks and the workspace red panda's canvas check work; the CDN needs no
  CORS rule.
- Edge certificate: Aliyun 个人测试证书 (pro), issued 2026-12-07, **expires 2027-06-08**, not renewable. Before
  then buy a new one in 数字证书管理服务, apply for `static.geniussrecs.com` with automatic DNS validation, and
  pick it in CDN → `static.geniussrecs.com` → HTTPS配置. An expired certificate breaks every style and image. The
  server's own Let's Encrypt certificate is separate and renews itself.
- If the CDN fails: rebuild without the variable and remove it from `.env.local`; or, without a rebuild, point
  the `static` DNS record at the server (A `106.14.86.37`) after adding `static.geniussrecs.com` to nginx and
  certbot.
- After a deploy, CDN 刷新预热 can warm `https://static.geniussrecs.com/brand/meri-home-mountain.webp?v=<commit>`
  and the red panda files so a first visitor elsewhere in China does not wait for the 3 Mbps origin.

### Captcha on Generate plan (ALTCHA, 1.2247)

- Rule (agreed 2026-12-07): an IP's first new Generate plan run of the Beijing day starts at once; from the
  second, the plan page shows a pop-up with an "I'm not a robot" box. The browser solves a proof-of-work
  challenge (about 1–2 s), and the run starts by itself. A solution passes once. Runs that fail on Meri's
  side do not count; a saved plan or a run in progress never asks. The count is in memory (a restart clears
  it) and no IP goes to the database. `PLAN_RUNS_PER_IP_PER_DAY` still caps the IP behind it.
- Self-hosted, no third party: `GET /api/captcha/challenge` (60 an IP an hour) and the check inside
  `POST /api/trips/<id>/plan-runs`, which reads the solution from the `X-Meri-Captcha` header.
- Switch: `ALTCHA_HMAC_KEY` in the server's `.env.local`, a long random secret made on the server and never
  printed or committed: `echo "ALTCHA_HMAC_KEY=$(openssl rand -hex 32)" >> .env.local`. Unset, the captcha is off.
  Changing it only voids challenges already handed out.
- `altcha-lib` is a server dependency: after deploying a build that adds it, run `npm ci --omit=dev` (or install
  that one package) on the server before restarting.

### Automatic deploy (GitHub Actions)

Every push to `main` deploys, except pushes that only touch `docs/` or Markdown files.
[.github/workflows/deploy.yml](../.github/workflows/deploy.yml) runs on GitHub's runner; the server only
receives a package. Nothing is built on the server (a 2 GB box hangs on `next build`).

1. Install, then lint, type check and tests. A failure stops here and the site is untouched.
2. SSH to the server and ask which commit it runs (`revision`, read from `REVISION`). Compare that commit
   with this one: changed `public/` files go into the package. If `package.json`, `package-lock.json` or
   `drizzle/` changed, stop: install dependencies or run migrations on the server by hand, then run the
   workflow from the Actions tab with `server_ready` ticked. An unknown server commit ships all of `public/`
   and also needs `server_ready`.
3. Build with a dummy `DATABASE_URL` and `NEXT_PUBLIC_ASSET_ORIGIN` from the `ASSET_ORIGIN` variable,
   rewrite runner paths in `.next/required-server-files.*` to `/home/meri/meri`, and pack `.next` (without
   `.next/cache` and source maps, about 8 MB instead of 30 MB over the slow link to China), `REVISION`, `next.config.ts` and the changed public files.
4. `ssh meri deploy < package.tar.gz`. On the server,
   [scripts/deploy/server-deploy.sh](../scripts/deploy/server-deploy.sh) unpacks into a staging folder,
   refuses a package with other paths, stops the service, keeps the old build as `.next-prev`, swaps,
   starts, and waits up to 90 s for the home page. If it never answers, it puts the old build back.

One-time setup:

- **Deploy key** (made anywhere, e.g. `ssh-keygen -t ed25519 -f meri-deploy -N "" -C meri-deploy-github`).
  Its public key goes into `/home/meri/.ssh/authorized_keys` as
  `command="/usr/local/bin/meri-deploy",restrict <public key>`: this key can only run the deploy script
  (no shell, no forwarding). Its private key goes into GitHub only; delete the local copy afterwards.
- **Server, as root:** install the script root-owned
  (`install -o root -g root -m 755 server-deploy.sh /usr/local/bin/meri-deploy`) and let `meri` stop and
  start only its service: `/etc/sudoers.d/meri-deploy` with
  `meri ALL=(root) NOPASSWD: /usr/bin/systemctl stop meri, /usr/bin/systemctl start meri`
  (`chmod 440`, check with `visudo -cf`).
- **GitHub → Settings → Secrets and variables → Actions.** Secrets: `DEPLOY_HOST` (server IP),
  `DEPLOY_SSH_KEY` (private deploy key), `DEPLOY_KNOWN_HOSTS` (the server's host key, so the runner refuses a
  server pretending to be ours: `echo "<IP> $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"` on the
  server). Variable: `ASSET_ORIGIN` (`https://static.<domain>`, empty without a CDN).
- **Security group:** port 22 open to `0.0.0.0/0` (GitHub's runners have no fixed addresses); keep SSH to
  keys only.

Manual deploys still work the same way; the workflow reads whatever `REVISION` the server has.

## 6. Code changes still needed before launch (not your scope unless merlin assigns them)

- `src/platform/persistence/database/db.ts` uses node-postgres only for `localhost`/`127.0.0.1`; any other host
  goes to Neon's HTTP driver. A Postgres on another host (e.g. a Docker service name) needs this check widened.
  Then the four multi-step writes in the `transactions-todo` note can become real transactions.
- Trains: VariFlight's `searchTrainTickets` is the default since 2026-11-22 (`RAIL_PROVIDER` unset or `variflight`); do not set `RAIL_PROVIDER=12306` on a server.
- Kimi K2 goes offline end of December 2026: move `LLM_MODEL` to `kimi-k3.1-pro` with a check on the eval set.
- Tianditu tile relay (`/api/map-tiles/…`) uses the server key; check it from the server once.
