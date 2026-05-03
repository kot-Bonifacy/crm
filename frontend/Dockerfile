###################
# Stage 1: build
###################
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json ./
RUN npm install

COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY src ./src

RUN npm run build

###################
# Stage 2: nginx (serwowanie statykow)
###################
FROM nginx:1.27-alpine AS runner

ENV TZ=Europe/Warsaw

# Konfiguracja nginxa
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -f /etc/nginx/conf.d/default.conf.bak

# Build artefakty pod /usr/share/nginx/html/stronka
# (Vite robi build z base=/stronka/, wiec pliki referuja sie /stronka/assets/...).
# Gateway strippuje /stronka przed proxy_pass do tego kontenera, wiec serwujemy z roota.
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/dist/ /usr/share/nginx/html/

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
