###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

WORKDIR /app

# Cache deps
COPY package.json ./
RUN npm install

# Build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

###################
# Stage 2: runtime
###################
FROM node:20-alpine AS runner

ENV NODE_ENV=production
ENV TZ=Europe/Warsaw

WORKDIR /app

# Install only prod deps
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copy build output
COPY --from=builder /app/dist ./dist

# Data dir (SQLite + backupy — Faza 1+)
RUN mkdir -p /data/backups

EXPOSE 5000

CMD ["node", "dist/index.js"]
