# Usado pelo Railway (build a partir da raiz do repositório)
FROM node:22-alpine
WORKDIR /app
COPY bot/package*.json ./
RUN npm install --omit=dev
COPY bot/src ./src
COPY conhecimento ./conhecimento
COPY leads ./leads
ENV NODE_ENV=production TZ=America/Sao_Paulo PASTA_DADOS=/app/dados PASTA_CONHECIMENTO=/app/conhecimento
CMD ["node", "--no-warnings", "src/index.js"]
