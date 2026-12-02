FROM node:22-alpine

WORKDIR /app

# Instala dependências primeiro para aproveitar cache de camadas
COPY package*.json ./
RUN npm ci

# Copia o restante do código-fonte
COPY . .

# Compila frontend (dist/) e endpoints da API (dist-api/)
RUN npm run build:all

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.mjs"]
