# Meri 的 Docker 镜像 —— 参考写法，没有在用、也没有实际构建测试过。
#
# 为什么现在没用 Docker：见 docs/DEPLOY_BRIEF.md「Automatic deploy」和面试稿 04 第 13 节。
# 简单说：一个应用、一台 2 核 2G 的服务器，国内拉不到 Docker Hub，镜像 1 GB 以上；
# systemd + GitHub Actions 传 8 MB 的编译结果更轻。
# 这份文件是「如果以后要换成 Docker，大概长这样」，和现在的部署方式一一对应。
#
# 怎么构建（在仓库根目录）：
#   docker build -f deploy/docker/Dockerfile \
#     --build-arg REVISION=$(git rev-parse --short HEAD) \
#     --build-arg NEXT_PUBLIC_ASSET_ORIGIN=https://static.<域名> \
#     -t meri:latest .
# 一般不单独跑，而是用旁边的 docker-compose.yml。
#
# 分四个阶段（multi-stage build），最后的镜像只带运行需要的东西：
#   deps       装全部依赖（编译和迁移要用开发依赖）
#   build      编译 Next.js                    ← 对应现在 Actions 里的 Build 步骤
#   prod-deps  只装运行依赖 + PDF 用的 Chromium ← 对应服务器上的 npm ci
#   runner     最终运行的镜像                  ← 对应服务器上的 systemd meri.service

# ---------------------------------------------------------------------------
# 阶段 1：deps —— 装全部依赖
# ---------------------------------------------------------------------------
# 和服务器一样用 Node 24。bookworm-slim = Debian 12 精简版，比 alpine 省心：
# Chromium（PDF 导出）和 sharp 在 glibc 上更好装。
FROM node:24-bookworm-slim AS deps
WORKDIR /app

# 国内构建时换成 npm 镜像：--build-arg NPM_REGISTRY=https://registry.npmmirror.com
# （对应服务器上的 npm config set registry）
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm config set registry "$NPM_REGISTRY"

# 先只复制 package*.json 再装依赖：代码改了、依赖没改时，Docker 会复用这一层的缓存，
# 不用每次重装。
COPY package.json package-lock.json ./
# 这一阶段不需要浏览器（PDF 用的 Chromium 在 prod-deps 阶段装）。
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
# 阶段 2：build —— 编译
# ---------------------------------------------------------------------------
FROM deps AS build
WORKDIR /app
COPY . .

# 版本号：现在由 Actions 写进 REVISION 文件，页面上的 ?v= 和部署对比都靠它。
ARG REVISION=unknown
RUN echo "$REVISION" > REVISION

# CDN 地址在编译时就写进前端代码，所以是 build-arg；运行时 .env.local 里也要有同一个值
# （对应 GitHub 变量 ASSET_ORIGIN）。不用 CDN 就留空。
ARG NEXT_PUBLIC_ASSET_ORIGIN=
ENV NEXT_PUBLIC_ASSET_ORIGIN=$NEXT_PUBLIC_ASSET_ORIGIN
ENV NEXT_TELEMETRY_DISABLED=1

# 编译时代码会检查 DATABASE_URL 是否存在，但不会真的连库，所以给一个假的
# （和 Actions、Mac 上编译时一样）。真的地址只在运行时给。
RUN DATABASE_URL=postgresql://meri:build-only@localhost:5432/meri npx next build

# ---------------------------------------------------------------------------
# 阶段 3：prod-deps —— 只装运行依赖，外加 Chromium
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS prod-deps
WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm config set registry "$NPM_REGISTRY"
# @playwright/browser-chromium 安装时会下载 Chromium，放到固定目录，最后一阶段整个复制过去。
# 国内构建：--build-arg PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright
ARG PLAYWRIGHT_DOWNLOAD_HOST=
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json package-lock.json ./
RUN if [ -n "$PLAYWRIGHT_DOWNLOAD_HOST" ]; then export PLAYWRIGHT_DOWNLOAD_HOST; fi \
 && npm ci --omit=dev --no-audit --no-fund

# ---------------------------------------------------------------------------
# 阶段 4：runner —— 最终镜像
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PORT=3000

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /ms-playwright /ms-playwright

# PDF 导出要的系统库和中文字体（对应服务器上的
# npx playwright install-deps chromium && apt install fonts-noto-cjk）。
# 这一步要 root，所以在切换用户之前做。
RUN npx playwright install-deps chromium \
 && apt-get install -y --no-install-recommends fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

# 只复制运行要的东西：编译结果、静态文件、配置、版本号。
# 不复制 .next/cache（编译缓存）和源码，镜像更小。
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts /app/package.json /app/REVISION ./
RUN rm -rf .next/cache

# 运行时会写的目录：.cache（每天各服务的调用计数、缓存）和照片目录。
# 在 docker-compose.yml 里挂成数据卷，容器删了也不丢（对应服务器上的
# /home/meri/meri/.cache 和 /var/lib/meri/media）。
RUN mkdir -p .cache /data/media && chown -R node:node .cache /data/media

# 不用 root 跑（对应服务器上的 meri 用户）。node 镜像自带 node 用户。
USER node
EXPOSE 3000

# 对应 meri.service 的 ExecStart。容器里要听 0.0.0.0，宿主机端口在 compose 里只绑 127.0.0.1，
# 外面仍然只能经过 nginx 访问。
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
