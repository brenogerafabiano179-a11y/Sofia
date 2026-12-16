# Railway: Root Directory = /suporte
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY src ./src
COPY conhecimento ./conhecimento
COPY casa ./casa
ENV NODE_ENV=production TZ=America/Sao_Paulo PASTA_DADOS=/app/dados PASTA_CONHECIMENTO=/app/conhecimento
CMD ["node", "--no-warnings", "src/index.js"]
