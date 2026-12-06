# Образ для хостинга (Fly.io, Railway, VPS с Docker). Данные — в томе /data.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
RUN mkdir /data && chown node:node /data
ENV DATA_DIR=/data TRUST_PROXY=1 PORT=3000
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "server.js"]
