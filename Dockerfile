FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY public ./public
# Banco em arquivo por padrão; troque por DATABASE_URL=libsql://... para banco persistente
ENV DATABASE_URL=file:/app/data/condominio.db
EXPOSE 3000
CMD ["node", "server.js"]
