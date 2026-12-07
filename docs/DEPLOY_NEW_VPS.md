# 从零部署 Meri 到一台新 VPS（一步一步）

> 写于 2026-12-07，按 geniussrecs.com（阿里云上海 ECS，Ubuntu 24.04）实际做过的步骤整理。
> 换域名、换 IP、换云厂商都能照做：文中 `<域名>`、`<IP>`、`<数据库密码>` 换成你自己的。
> 这里**没有任何密钥**。密钥只在你的密码管理器、Mac 上的 `.env.local`、服务器上的 `.env.local`
> 和 GitHub Secrets 里，不要贴进聊天、文档或提交。
> 背景和原因见 [DEPLOY_BRIEF.md](DEPLOY_BRIEF.md)；这份只讲怎么做。

约定：

- 「Mac」= 你的电脑，命令在 Mac 终端里跑。
- 「服务器 root」= 用阿里云 Workbench 免密登录（或 VNC）后的 root 终端。
- 「服务器 meri」= 在 root 终端里先 `su - meri` 后的终端。
- 每一步后面写了「看到什么算成功」。不对就停下，把输出贴给 Claude，不要往下做。

---

## 第 0 步：开始前准备好这些

| 要什么 | 在哪里 |
| --- | --- |
| 一台云服务器 | 至少 2 核 2G、40G 硬盘，Ubuntu 24.04；国内要备案（第 2 步） |
| 一个域名 | 能改 DNS 记录 |
| 所有 API 密钥 | 你的密码管理器 / Mac 上的 `.env.local`（Kimi、天地图、博查、DashScope、飞常准、Pixabay 等） |
| 私有图集仓库 | GitHub `meiyulin22/meri-catalog-cn`（景点数据和样例行程，不能放进公开仓库） |
| 本项目代码 | Mac 上 `/Users/merlin/Meri-Road-Trip`，`main` 分支是最新的 |

**花多长时间**：顺利的话半天（备案除外）。

---

## 第 1 步：买服务器、开端口

1. 买服务器，系统选 **Ubuntu 24.04**。记下公网 IP（下面叫 `<IP>`）。
2. 安全组（防火墙）入方向只开这几条，其余都删：

   | 端口 | 来源 | 用途 |
   | --- | --- | --- |
   | 22 | `0.0.0.0/0` | SSH（GitHub 自动部署要从国外连进来，所以对所有地址开；后面会关掉密码登录） |
   | 80 | `0.0.0.0/0` | HTTP（申请证书、跳转 HTTPS） |
   | 443 | `0.0.0.0/0` | HTTPS |
   | ICMP | `0.0.0.0/0` | ping（可选） |

   **不要**开 3000、3001、3389、5432：程序和数据库只在服务器内部监听。

**成功**：能用 Workbench 登录进 root 终端。

---

## 第 2 步：域名和备案

1. **国内服务器必须备案**（ICP 备案，之后 30 天内做公安备案）。已经备过的域名换了服务器或 IP，要在云厂商的备案系统里「变更」或「接入」新 IP。新备案要 1–3 周，先做这步，后面可以同时进行。
2. DNS 里加两条 A 记录，都指向 `<IP>`：
   - `@`（即 `<域名>`）
   - `www`
3. 用 CDN 的话，`static` 这一条先**不加**，第 12 步再加。

**成功**：Mac 上 `ping <域名>` 显示的是 `<IP>`（DNS 生效可能要几分钟到几小时）。

---

## 第 3 步：服务器基础设置

**服务器 root**，一条一条跑：

1. 加 4G 交换空间（2G 内存不够用时顶上，防止卡死）：
   ```bash
   fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab && free -h
   ```
   **成功**：`Swap:` 那一行是 `4.0Gi`。

2. 建运行 Meri 的普通用户 `meri`（程序不用 root 跑）：
   ```bash
   adduser meri
   ```
   按提示设密码（存进密码管理器），其余信息直接回车。

3. 系统更新：
   ```bash
   apt update && apt upgrade -y
   ```

---

## 第 4 步：装 Node 24

**服务器 root**：
```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh && bash /tmp/nodesource_setup.sh && apt install -y nodejs && node -v && npm -v
```
**成功**：`node -v` 显示 `v24.x`。

国内服务器把 npm 换成国内镜像（否则装依赖很慢或失败）：
```bash
su - meri -c "npm config set registry https://registry.npmmirror.com && npm config get registry"
```
**成功**：显示 `https://registry.npmmirror.com`。海外服务器跳过这条。

---

## 第 5 步：装 PostgreSQL 18 + pgvector，建数据库

**服务器 root**：

1. 安装：
   ```bash
   apt install -y postgresql-common && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y && apt install -y postgresql-18 postgresql-18-pgvector && psql --version
   ```
   **成功**：显示 `psql (PostgreSQL) 18.x`。

2. 建数据库用户 `meri`（会让你输两次密码，这就是 `<数据库密码>`，存进密码管理器）：
   ```bash
   sudo -u postgres createuser meri --pwprompt
   ```

3. 建数据库，打开两个扩展（迁移 0014 要用）：
   ```bash
   sudo -u postgres createdb meri -O meri && sudo -u postgres psql -d meri -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;"
   ```
   **成功**：两行 `CREATE EXTENSION`。

数据库默认只在服务器内部监听（localhost），不用改。

---

## 第 6 步：把代码放上服务器、装依赖

国内服务器连不上 GitHub，所以从 Mac 打包上传。海外服务器也可以照做，最省事。

1. **Mac**，把最新的 `main` 打成包（不含 `assets/` 设计稿）：
   ```bash
   cd /Users/merlin/Meri-Road-Trip && git fetch -q origin && git archive --format=tar.gz -o ~/Desktop/meri.tar.gz origin/main -- . ':!assets' && git rev-parse --short origin/main && ls -lh ~/Desktop/meri.tar.gz
   ```
   记下打印出来的 7 位编号（下面叫 `<版本>`）。

2. 用 Workbench 把桌面上的 `meri.tar.gz` 上传到服务器 `/root/`。

3. **服务器 root**，解开到 `/home/meri/meri`，写上版本号（把 `<版本>` 换掉）：
   ```bash
   mkdir -p /home/meri/meri && tar -xzf /root/meri.tar.gz -C /home/meri/meri && echo <版本> > /home/meri/meri/REVISION && chown -R meri:meri /home/meri/meri && rm /root/meri.tar.gz && ls /home/meri/meri
   ```
   **成功**：列出 `package.json`、`src`、`public` 等。

4. **服务器 meri**（`su - meri`），装依赖（含生成 PDF 用的 Chromium，用国内镜像下载）：
   ```bash
   cd ~/meri && PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright npm ci --fetch-retries=5 --fetch-retry-mintimeout=20000 && ls node_modules/.bin/next && du -sh node_modules
   ```
   **成功**：最后显示 `node_modules/.bin/next` 和大小。网络断了就再跑一次。

5. **服务器 root**，装 PDF 需要的系统库和中文字体：
   ```bash
   cd /home/meri/meri && npx playwright install-deps chromium && apt install -y fonts-noto-cjk && fc-list :lang=zh | head -3
   ```
   **成功**：最后列出几个 Noto CJK 字体。

**不要在服务器上 `npm run build`**：2G 内存会把整台机器卡死（2026-12 吃过亏）。编译交给 GitHub（第 10 步）。

---

## 第 7 步：写服务器的 `.env.local`

1. **Mac**，以 `.env.example` 为模板，参考你 Mac 上的 `.env.local`，写一份服务器版，存成桌面上的 `meri-server.env`。要点：
   - `DATABASE_URL=postgresql://meri:<数据库密码>@localhost:5432/meri`
   - `MERI_MEDIA_DIR=/var/lib/meri/media`
   - `MERI_TIMEZONE=Asia/Shanghai`
   - 刻意选择的：`HOTEL_PROVIDER`、`FLIGHT_PROVIDER`、`RAIL_PROVIDER=variflight`（不要用 `12306`）、`PLAN_SEARCH_PROVIDER`
   - 上线限制：`PLAN_RUNS_PER_DAY=15`、`PLAN_RUNS_PER_GUEST_PER_DAY=2`、`PLAN_RUNS_PER_IP_PER_DAY=2`
   - `MET_NORWAY_USER_AGENT=Meri/1.0 https://<域名>`（不要写邮箱）
   - 先写 `PAID_CALLS_ENABLED=false`、`CATALOG_ENABLED=false`，第 13 步再打开
   - 用 CDN 的话加 `NEXT_PUBLIC_ASSET_ORIGIN=https://static.<域名>`；不用就不写
   - **不要**写 `NODE_TLS_REJECT_UNAUTHORIZED`（那是你 Mac 公司代理才用的）
   - **不要**写 `ALTCHA_HMAC_KEY`：它在服务器上生成（下面第 3 条）
   - Mac 上指向 Mac 的路径（`CATALOG_DIR` 等）删掉

   Claude 可以帮你从 Mac 的 `.env.local` 生成这份文件（不会把密钥打印出来）。

2. 上传 `meri-server.env` 到服务器 `/root/`，**服务器 root**：
   ```bash
   mv /root/meri-server.env /home/meri/meri/.env.local && chown meri:meri /home/meri/meri/.env.local && chmod 600 /home/meri/meri/.env.local && mkdir -p /var/lib/meri/media && chown -R meri:meri /var/lib/meri && ls -la /home/meri/meri/.env.local
   ```
   **成功**：权限是 `-rw-------`，属于 `meri`。然后删掉 Mac 桌面上的 `meri-server.env`。

3. 生成验证码密钥（只在服务器上，不打印）：
   ```bash
   cd /home/meri/meri && { grep -q '^ALTCHA_HMAC_KEY=' .env.local && echo "key already set" || { echo "ALTCHA_HMAC_KEY=$(openssl rand -hex 32)" >> .env.local && echo "key added"; }; }
   ```

4. 建数据表，**服务器 meri**：
   ```bash
   cd ~/meri && npm run db:migrate
   ```
   **成功**：没有报错，最后提示迁移完成。

---

## 第 8 步：让程序一直运行（systemd）

**服务器 root**：
```bash
cat > /etc/systemd/system/meri.service <<'EOF'
[Unit]
Description=Meri
After=network.target postgresql.service

[Service]
User=meri
WorkingDirectory=/home/meri/meri
Environment=NODE_ENV=production
Environment=NEXT_TELEMETRY_DISABLED=1
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload && systemctl enable meri
```
这时**先不启动**：还没有编译好的 `.next`，第 10 步的自动部署会放进去并启动。

---

## 第 9 步：nginx 和 HTTPS 证书

**服务器 root**：

1. 装 nginx，写配置（把两处 `<域名>` 换掉）：
   ```bash
   apt install -y nginx && cat > /etc/nginx/sites-available/meri <<'EOF'
   server {
     listen 80 default_server;
     server_name <域名> www.<域名>;
     client_max_body_size 10m;

     gzip on;
     gzip_proxied any;
     gzip_types text/css application/javascript application/json image/svg+xml;

     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_buffering off;
       proxy_read_timeout 15m;
       proxy_send_timeout 15m;
     }
   }
   EOF
   rm -f /etc/nginx/sites-enabled/default && ln -sf /etc/nginx/sites-available/meri /etc/nginx/sites-enabled/meri && nginx -t && systemctl reload nginx
   ```
   **成功**：`syntax is ok`、`test is successful`。
   为什么这样写：`X-Real-IP` 必须由 nginx 覆盖写入（按 IP 限次数靠它）；规划进度是持续几分钟的推送，所以关缓冲、超时 15 分钟。

2. 申请 Let's Encrypt 证书（DNS 已经指向 `<IP>` 才能成功）：
   ```bash
   apt install -y certbot python3-certbot-nginx && certbot --nginx -d <域名> -d www.<域名>
   ```
   按提示填一个邮箱（只用于证书到期提醒），同意条款，选择把 HTTP 跳转到 HTTPS。
   **成功**：`Successfully deployed certificate`。

3. 确认会自动续期：
   ```bash
   certbot renew --dry-run
   ```
   **成功**：`Congratulations, all simulated renewals succeeded`。以后不用管它。

---

## 第 10 步：自动部署（GitHub Actions）

代码里已经有 [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) 和
[scripts/deploy/server-deploy.sh](../scripts/deploy/server-deploy.sh)，这里只做设置。

1. **Mac**，做一把部署专用钥匙，并准备服务器要的那一行：
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/meri-deploy -N "" -C meri-deploy-github
   ```
   ```bash
   echo "command=\"/usr/local/bin/meri-deploy\",restrict $(cat ~/.ssh/meri-deploy.pub)" > ~/Desktop/meri-deploy-key.txt
   ```
   ```bash
   cp /Users/merlin/Meri-Road-Trip/scripts/deploy/server-deploy.sh ~/Desktop/server-deploy.sh
   ```

2. 上传桌面上的 `server-deploy.sh` 和 `meri-deploy-key.txt` 到服务器 `/root/`。

3. **服务器 root**，装脚本、只允许 `meri` 停止和启动服务、加钥匙（把最后的 `<IP>` 换掉）：
   ```bash
   install -o root -g root -m 755 /root/server-deploy.sh /usr/local/bin/meri-deploy && printf 'meri ALL=(root) NOPASSWD: /usr/bin/systemctl stop meri, /usr/bin/systemctl start meri\n' > /etc/sudoers.d/meri-deploy && chmod 440 /etc/sudoers.d/meri-deploy && visudo -cf /etc/sudoers.d/meri-deploy && install -d -o meri -g meri -m 700 /home/meri/.ssh && cat /root/meri-deploy-key.txt >> /home/meri/.ssh/authorized_keys && chown meri:meri /home/meri/.ssh/authorized_keys && chmod 600 /home/meri/.ssh/authorized_keys && rm /root/server-deploy.sh /root/meri-deploy-key.txt && command -v curl ; echo "<IP> $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
   ```
   **成功**：`parsed OK`、`/usr/bin/curl`，最后一行是 `<IP> ssh-ed25519 AAAA…`（服务器的指纹，下一步要用）。

4. 关掉 SSH 密码登录（只认钥匙；Workbench 免密和 VNC 不受影响）：
   ```bash
   printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/00-meri-keys-only.conf && sshd -t && systemctl reload ssh && sshd -T | grep -i -E "^(passwordauthentication|pubkeyauthentication)"
   ```
   **成功**：`passwordauthentication no`、`pubkeyauthentication yes`。
   万一出问题：用 VNC 进去跑 `rm /etc/ssh/sshd_config.d/00-meri-keys-only.conf && systemctl reload ssh` 恢复。

5. GitHub 网页 → 仓库 → Settings → Secrets and variables → Actions：
   - **Secrets** 页签（New repository secret），已有的就点铅笔改成新值：
     - `DEPLOY_HOST` = `<IP>`
     - `DEPLOY_KNOWN_HOSTS` = 第 3 小步最后那一整行
     - `DEPLOY_SSH_KEY` = Mac 上先跑 `pbcopy < ~/.ssh/meri-deploy`，再粘贴（屏幕上不会显示私钥）
   - **Variables** 页签（New repository variable）：
     - `ASSET_ORIGIN` = `https://static.<域名>`；不用 CDN 就留空或不建

6. 第一次部署：GitHub → Actions → 左边 **Deploy** → 右边 **Run workflow** → 分支 `main` → 勾上 `server_ready`（依赖和迁移第 6、7 步已经手动做过）→ Run。
   - 它会：测试 → 问服务器版本 → 编译 → 传包 → 服务器换上并启动 → 确认首页能打开。
   - **成功**：所有步骤绿色，最后一步日志里有 `live: <版本>`。
   - 服务器上确认：`systemctl is-active meri && cat /home/meri/meri/REVISION`，显示 `active` 和版本号。

7. 成功后删掉 Mac 上的部署钥匙（GitHub 里有一份就够了）：
   ```bash
   rm ~/.ssh/meri-deploy ~/.ssh/meri-deploy.pub ~/Desktop/meri-deploy-key.txt ~/Desktop/server-deploy.sh
   ```

**以后**：往 `main` 推代码就自动部署（只改 `docs/` 或 `.md` 的不部署）。如果某次改了依赖（`package.json`）或数据库迁移（`drizzle/`），它会停下提醒你：先在服务器 meri 上 `cd ~/meri && npm ci` 或 `npm run db:migrate`（需要的话先把新代码按第 6 步传上去），再到 Actions 手动 Run 并勾上 `server_ready`。

---

## 第 11 步：导入图集和样例行程（私有数据）

图集数据是私有的：只在导入时临时放到服务器，导完马上删。

1. **Mac**，在私有仓库目录里把三个文件夹打包：
   ```bash
   cd <私有仓库目录> && COPYFILE_DISABLE=1 tar -czf ~/Desktop/meri-data.tar.gz data/cities data/enrichment data/samples && ls -lh ~/Desktop/meri-data.tar.gz
   ```
   （`COPYFILE_DISABLE=1` 防止 Mac 往包里塞 `._` 垃圾文件。）

2. 上传到服务器 `/root/`，**服务器 root**：
   ```bash
   mkdir -p /home/meri/catalog-tmp && tar -xzf /root/meri-data.tar.gz -C /home/meri/catalog-tmp && chown -R meri:meri /home/meri/catalog-tmp && rm /root/meri-data.tar.gz && ls /home/meri/catalog-tmp/data
   ```

3. **服务器 meri**，先试导入，再真导入，再算向量（约 ¥0.1、几分钟），再导入样例行程：
   ```bash
   cd ~/meri && CATALOG_DIR=/home/meri/catalog-tmp node --env-file=.env.local --import tsx scripts/import-catalog.ts --dry-run
   ```
   **成功**：显示 `2284 entries … 1438 summaries from the enrichment file`（数字以私有仓库为准）。
   ```bash
   cd ~/meri && CATALOG_DIR=/home/meri/catalog-tmp node --env-file=.env.local --import tsx scripts/import-catalog.ts
   ```
   ```bash
   cd ~/meri && node --env-file=.env.local --import tsx scripts/embed-catalog.ts
   ```
   ```bash
   cd ~/meri && node --env-file=.env.local --import tsx scripts/samples.ts import --dir /home/meri/catalog-tmp/data/samples
   ```

4. 删掉临时数据：
   ```bash
   rm -rf /home/meri/catalog-tmp
   ```

---

## 第 12 步（可选）：CDN 加速静态文件

样式、脚本和图片走 CDN，页面和接口仍然走服务器。以阿里云 CDN 为例：

1. CDN 控制台 → 添加域名 `static.<域名>`：
   - 源站：IP `<IP>`，端口 443，回源协议 HTTPS
   - 回源 HOST 和回源 SNI：`<域名>`
   - **不要**打开「忽略参数」（图片和 `?v=` 版本号靠参数区分）
   - 设用量上限（例如每天 2 GB 流量、100 万次 HTTPS 请求），超了当天下线，不会欠费
2. 证书：数字证书管理服务 → 买「个人测试证书」→ 申请 `static.<域名>`，选自动 DNS 验证 → 签发后，CDN → `static.<域名>` → HTTPS 配置 → 选这张证书。
   **这种证书不能续期，到期前要重新买一张换上**；过期后网站的样式和图片会全部坏掉。
3. DNS 加 `static` 的 CNAME，指向 CDN 给的地址（`…kunlunaq.com` 之类）。
4. 两个地方都要有 `NEXT_PUBLIC_ASSET_ORIGIN=https://static.<域名>`：
   - 服务器 `.env.local`（第 7 步）
   - GitHub 变量 `ASSET_ORIGIN`（第 10 步），然后在 Actions 手动 Run 一次重新编译。

**成功**：打开网站，浏览器开发者工具里的 CSS、JS 地址是 `static.<域名>`，页面正常。

---

## 第 13 步：打开收费开关、验收

1. **服务器 root**，打开付费调用和图集（之前为了安全先关着）：
   ```bash
   cd /home/meri/meri && sed -i 's/^PAID_CALLS_ENABLED=false/PAID_CALLS_ENABLED=true/; s/^CATALOG_ENABLED=false/CATALOG_ENABLED=true/' .env.local && grep -E '^(PAID_CALLS_ENABLED|CATALOG_ENABLED)=' .env.local && systemctl stop meri && systemctl start meri && sleep 8 && systemctl is-active meri
   ```
   **成功**：两个都是 `true`，最后 `active`。

2. 按顺序验收，先免费的，最后才花钱：
   1. 打开 `https://<域名>`，首页正常、有小熊猫。
   2. 打开一个样例行程，地图瓦片能显示（天地图经服务器转发；**天地图只试一次，报 418 或失败就停，不要重试**）。
   3. 样例行程点「导出 PDF」，能下载、中文字体正常。
   4. 新建一趟旅程，聊两句（花一点点 Kimi 钱）。
   5. 不填日期、出发地、交通，点 Generate plan：先弹出「想让计划更细一点吗？」，选一项继续，等它跑完（约 ¥1–2，先确认愿意花）。
   6. 同一天再点一次 Generate plan：应该先弹出验证框。

全部通过就上线了。

---

## 日常和应急

| 情况 | 怎么做 |
| --- | --- |
| 看程序日志 | 服务器 root：`journalctl -u meri -n 100 --no-pager` |
| 重启程序 | `systemctl stop meri && systemctl start meri && sleep 8 && systemctl is-active meri` |
| 新版本有问题，退回上一版 | 服务器 root：`cd /home/meri/meri && systemctl stop meri && rm -rf .next && mv .next-prev .next && cp next.config.ts.prev next.config.ts && cp REVISION.prev REVISION && chown -R meri:meri .next && systemctl start meri`；然后在 GitHub 上把有问题的提交撤销（revert）再推 |
| 自动部署失败 | GitHub → Actions → 点红色那次 → 看哪一步红。测试失败时网站没被动过；服务器那一步失败时脚本已自动换回旧版 |
| 暂停所有花钱的调用 | `.env.local` 里 `PAID_CALLS_ENABLED=false`，重启 |
| 换服务器 IP | 更新 DNS、备案里的 IP、GitHub 的 `DEPLOY_HOST` 和 `DEPLOY_KNOWN_HOSTS`、CDN 源站 IP |
| 证书 | 服务器的 Let's Encrypt 自动续期；CDN 的个人测试证书**到期前手动换**（第 12 步第 2 条） |
| 备份 | 数据库：`sudo -u postgres pg_dump meri | gzip > /root/meri-$(date +%F).sql.gz`；另外要留的是 `.env.local`（存密码管理器）、`/var/lib/meri/media`、`/home/meri/meri/.cache` |
