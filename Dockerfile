# syntax=docker/dockerfile:1

# ---- Build stage ----
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Copy workspace manifests first for optimal Docker layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json ./apps/api/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/vite.config.ts ./apps/web/

RUN npm ci

# Copy application source files
COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src
COPY apps/web/sw-preload.ts ./apps/web/sw-preload.ts
COPY apps/web/sw ./apps/web/sw
COPY apps/web/index.html ./apps/web/index.html
COPY apps/web/public ./apps/web/public
COPY apps/web/src ./apps/web/src

# Compile shared contracts, API server, and frontend bundle
RUN npm run build

# ---- Production runtime stage ----
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

# Install only production workspace dependencies (preserves @krikbuzz/shared link
# and installs native argon2 compatible with node:22-bookworm-slim glibc).
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --ignore-scripts=false && npm cache clean --force

# Copy compiled artifacts and database migration/seed resources
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY database/migrations ./database/migrations
COPY database/seeds ./database/seeds

# Ensure runtime files are owned by the non-root node user
RUN chown -R node:node /app

USER node

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/readiness').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run Node directly so SIGTERM/SIGINT reach the graceful shutdown handler immediately.
# `npm start` and `npm run db:deploy` are also supported inside this image.
CMD ["node", "apps/api/dist/server.js"]
