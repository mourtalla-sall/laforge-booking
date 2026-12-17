FROM node:22-alpine AS base
# Même version majeure que le fichier pnpm-lock.yaml
RUN corepack enable pnpm && corepack prepare pnpm@10.34.9 --activate

# 1. Dépendances
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

# 2. Build
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Valeurs factices : la base et les vrais secrets ne servent qu'à l'exécution
RUN BUILD_STANDALONE=true \
  DATABASE_URL=postgres://build:build@localhost:5432/build \
  PAYLOAD_SECRET=build-time-only \
  pnpm run build

# 3. Exécution
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder /app/public ./public
RUN mkdir -p .next media && chown -R nextjs:nodejs .next media
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
ENV PORT=3000
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 node server.js"]