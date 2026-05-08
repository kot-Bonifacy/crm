# =====================================================================
# Backend Dockerfile — kontekst budowania = ROOT projektu (CRM/)
# Uruchamiane przez docker-compose: build.context = .
#
# UWAGA: monorepo z npm workspaces. Backend importuje `@crm/shared`,
# więc instalacja musi iść z roota (`npm ci`), żeby symlink workspace
# wskazał na lokalny `packages/shared`.
# =====================================================================

###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

# Prisma Schema Engine + Query Engine na alpine wymagają openssl.
RUN apk add --no-cache openssl

WORKDIR /app

# 1. Manifesty wszystkich workspaces (npm ci wymaga ich obecności).
COPY package.json package-lock.json ./
COPY tsconfig.base.json ./
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
COPY packages/shared/package.json ./packages/shared/

# 2. Instalacja deps całego monorepo (linki workspace → @crm/shared).
RUN npm ci

# 3. Źródła shared + backend.
COPY packages/shared ./packages/shared
COPY backend/tsconfig.json ./backend/tsconfig.json
COPY backend/src ./backend/src
COPY backend/prisma ./backend/prisma

# 4. Build shared do JS (Node ESM nie umie ładować TS w runtime).
RUN npm --workspace packages/shared run build

# 5. Generate Prisma Client (pod alpine/musl).
WORKDIR /app/backend
RUN npx prisma generate

# 6. Kompilacja TS → dist.
RUN npm run build

###################
# Stage 2: runtime
###################
FROM node:20-alpine AS runner

# Query engine i CLI Prismy korzystają z openssl w runtime.
RUN apk add --no-cache openssl

ENV NODE_ENV=production
ENV TZ=Europe/Warsaw

WORKDIR /app

# Manifesty + lock — żeby `npm ci --omit=dev` zachował te same wersje.
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
COPY packages/shared/package.json ./packages/shared/

RUN npm ci --omit=dev && npm cache clean --force

# Skompilowany @crm/shared (dist). package.json został już skopiowany wyżej.
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist

# Build artefakty + Prisma Client + schema/migracje.
# Workspace hoistuje deps do /app/node_modules — Prisma Client trafia do .prisma w roocie.
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY backend/prisma ./backend/prisma

WORKDIR /app/backend

RUN mkdir -p /data/backups

EXPOSE 5000

# Migracja przed startem — idempotentna.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
