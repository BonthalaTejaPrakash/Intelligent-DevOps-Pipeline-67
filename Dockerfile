FROM node:24-alpine AS build
WORKDIR /app
COPY . .
RUN node build.mjs
FROM node:24-alpine
WORKDIR /app
COPY --from=build /app/dist/server/index.js ./dist/server/index.js
COPY package.json .
COPY drizzle ./drizzle
RUN mkdir -p /app/data && chown node:node /app/data
COPY server/local-database.mjs server/local.mjs server/runner.mjs server/start.mjs ./server/
USER node
ENV HOST=0.0.0.0 PORT=4080
EXPOSE 4080
CMD ["node","server/start.mjs"]

