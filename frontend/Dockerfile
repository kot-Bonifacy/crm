# =====================================================================
# Frontend Dockerfile — kontekst budowania = ROOT projektu (CRM/)
# Uruchamiane przez docker-compose: build.context = .
#
# UWAGA: monorepo z npm workspaces. Frontend importuje `@crm/shared`,
# więc instalacja deps musi iść z roota (`npm ci`).
# =====================================================================

###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

WORKDIR /app

# Manifesty wszystkich workspaces (npm ci wymaga ich obecności).
COPY package.json package-lock.json ./
COPY tsconfig.base.json ./
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
COPY packages/shared/package.json ./packages/shared/

RUN npm ci

# Źródła shared + frontend.
COPY packages/shared ./packages/shared

# Build shared do JS (`main: dist/index.js`) — typy + ESM dla Vite.
RUN npm --workspace packages/shared run build

COPY frontend/tsconfig.json ./frontend/tsconfig.json
COPY frontend/tsconfig.node.json ./frontend/tsconfig.node.json
COPY frontend/vite.config.ts ./frontend/vite.config.ts
COPY frontend/tailwind.config.ts ./frontend/tailwind.config.ts
COPY frontend/postcss.config.cjs ./frontend/postcss.config.cjs
COPY frontend/index.html ./frontend/index.html
COPY frontend/src ./frontend/src

WORKDIR /app/frontend
RUN npm run build

###################
# Stage 2: nginx (serwowanie statykow)
###################
FROM nginx:1.27-alpine AS runner

ENV TZ=Europe/Warsaw

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf

RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/frontend/dist/ /usr/share/nginx/html/

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
