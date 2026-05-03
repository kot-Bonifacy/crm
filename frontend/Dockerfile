# =====================================================================
# Frontend Dockerfile — kontekst budowania = ROOT projektu (CRM/)
# Uruchamiane przez docker-compose: build.context = .
# =====================================================================

###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

WORKDIR /app

# Cache deps
COPY frontend/package.json ./frontend/
WORKDIR /app/frontend
RUN npm install

# tsconfig.base.json + zrodla
WORKDIR /app
COPY tsconfig.base.json ./tsconfig.base.json
COPY frontend/tsconfig.json ./frontend/tsconfig.json
COPY frontend/tsconfig.node.json ./frontend/tsconfig.node.json
COPY frontend/vite.config.ts ./frontend/vite.config.ts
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
