# ==============================================================================
# Stage 1: Build (otimizado para VPS com memória limitada)
# ==============================================================================
FROM node:22-alpine AS builder

WORKDIR /app

ENV NODE_OPTIONS="--max-old-space-size=1024"

# Instala dependências primeiro para aproveitar cache de camadas
COPY package*.json ./
RUN npm ci --no-audit --no-fund

# Copia o restante do código-fonte
COPY . .

# Variáveis opcionais de build-time do Supabase para o Vite
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG SUPABASE_URL
ARG SUPABASE_ANON_KEY

# Compila frontend (dist/) com Vite e endpoints da API (dist-api/)
RUN npx vite build && npm run build:api

# ==============================================================================
# Stage 2: Runner leve de produção
# ==============================================================================
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-api ./dist-api
COPY --from=builder /app/server.mjs ./server.mjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.mjs"]
