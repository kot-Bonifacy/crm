# =====================================================================
# Backend Dockerfile — kontekst budowania = ROOT projektu (CRM/)
# Uruchamiane przez docker-compose: build.context = .
# Zachowuje strukture (tsconfig.base.json w roocie, backend/* nizej)
# =====================================================================

###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

WORKDIR /app

# Cache deps
COPY backend/package.json ./backend/
WORKDIR /app/backend
RUN npm install

# tsconfig.base.json + tsconfig backendu + zrodla
WORKDIR /app
COPY tsconfig.base.json ./tsconfig.base.json
COPY backend/tsconfig.json ./backend/tsconfig.json
COPY backend/src ./backend/src

WORKDIR /app/backend
RUN npm run build

###################
# Stage 2: runtime
###################
FROM node:20-alpine AS runner

ENV NODE_ENV=production
ENV TZ=Europe/Warsaw

WORKDIR /app

# Install only prod deps
COPY backend/package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copy build output
COPY --from=builder /app/backend/dist ./dist

# Data dir (SQLite + backupy — Faza 1+)
RUN mkdir -p /data/backups

EXPOSE 5000

CMD ["node", "dist/index.js"]
