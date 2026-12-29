# syntax=docker/dockerfile:1.7
#
# Production images for Tennis Club Manager. One Dockerfile, three targets:
#   docker build --target web    -t tennis-club-web    .
#   docker build --target worker -t tennis-club-worker .
#   docker build --target migrate -t tennis-club-migrate .
#
# No runtime secrets are baked into any image: environment parsing is lazy and
# configuration is injected at container start (see .env.example and
# docs/RUNBOOK.md).

FROM node:24-alpine AS base
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Full dependency tree (build + worker/migrate tooling: tsx, drizzle-kit metadata)
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# Production-only dependencies for the web runtime
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Compile the Next.js application
FROM base AS builder
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---------------------------------------------------------------------------
# web: Next.js server (`next start`), non-root, with container healthcheck
# ---------------------------------------------------------------------------
FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
RUN addgroup -S nodejs -g 1001 \
  && adduser -S nextjs -u 1001 -G nodejs \
  && mkdir -p .storage \
  && chown -R nextjs:nodejs /app
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["npm", "run", "start", "--", "-H", "0.0.0.0", "-p", "3000"]

# ---------------------------------------------------------------------------
# Runtime tooling base for the background processes (TypeScript via tsx)
# ---------------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production
# Production dependencies only (tsx is a runtime dependency; drizzle-kit/eslint/
# playwright and other dev tooling are intentionally absent from runtime images).
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/worker ./worker
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/tsconfig.json ./tsconfig.json
RUN addgroup -S nodejs -g 1001 \
  && adduser -S nextjs -u 1001 -G nodejs \
  && chown -R nextjs:nodejs /app
USER nextjs

# worker: polls the jobs table (billing, notifications, reminders, Wompi, waitlist)
FROM runtime AS worker
CMD ["./node_modules/.bin/tsx", "worker/index.ts"]

# migrate: one-shot release step (drizzle migrations), then exits
FROM runtime AS migrate
CMD ["./node_modules/.bin/tsx", "scripts/migrate.ts"]
