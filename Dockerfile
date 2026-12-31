# Node 26 LTS, pinned. Bump deliberately.
ARG NODE_VERSION=26.15.1
ARG PNPM_VERSION=10.27.0
FROM node:${NODE_VERSION}-alpine AS deps
ARG PNPM_VERSION
WORKDIR /app
# Node's image ships npm, not pnpm. Use it only to bootstrap the pinned pnpm.
RUN npm install --global pnpm@${PNPM_VERSION}
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:${NODE_VERSION}-alpine AS web
ARG PNPM_VERSION
WORKDIR /app/web
# Node's image ships npm, not pnpm. Use it only to bootstrap the pinned pnpm.
RUN npm install --global pnpm@${PNPM_VERSION}
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web ./
RUN pnpm build

FROM node:${NODE_VERSION}-alpine
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=8787
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY --from=web /app/web/dist ./web/dist
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.ts"]
