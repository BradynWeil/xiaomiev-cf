FROM node:24-bookworm-slim

WORKDIR /app
COPY --chown=node:node src/ ./src/
COPY --chown=node:node schema/ ./schema/
COPY --chown=node:node public/ ./public/
RUN mkdir /data && chown node:node /data

ENV NODE_ENV=production PORT=8080 SQLITE_PATH=/data/xiaomiev.sqlite
USER node
EXPOSE 8080
CMD ["node", "src/server.mjs"]
