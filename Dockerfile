FROM node:22-slim

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public

RUN mkdir -p /app/data
VOLUME ["/app/data"]

ENV PORT=3000
ENV DB_PATH=/app/data/tradeup.sqlite
EXPOSE 3000

CMD ["node", "server/index.js"]
