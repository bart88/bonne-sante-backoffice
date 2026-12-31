# Node 26 LTS, pinned. Bump deliberately.
ARG NODE_VERSION=26.15.1
FROM node:${NODE_VERSION}-alpine AS base
ARG PNPM_VERSION=10.27.0
WORKDIR /app
# Node's image ships npm, not pnpm. Use it only to bootstrap the pinned pnpm.
RUN npm install --global pnpm@${PNPM_VERSION}
COPY package.json pnpm-lock.yaml ./

FROM base AS deps
RUN pnpm install --frozen-lockfile --prod

FROM base AS ui
RUN pnpm install --frozen-lockfile
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
RUN pnpm build

FROM node:${NODE_VERSION}-alpine
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=8787
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY --from=ui /app/dist ./dist
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.ts"]
