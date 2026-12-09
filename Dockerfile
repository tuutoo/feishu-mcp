FROM node:26-bookworm-slim
WORKDIR /app
COPY package*.json LICENSE ./
RUN npm ci --omit=dev && npm cache clean --force && mkdir /app/data && chown node:node /app/data
COPY --chown=node:node src ./src
USER node
EXPOSE 8787
CMD ["node","src/server.mjs"]
