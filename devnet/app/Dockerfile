# The site, as strangers reach it. Built with this folder's parent as the context:
#   docker build -f app/Dockerfile -t sorus .
# The bots stay off unless ORG_KEY and BOT_KEY name files with keys. /app/data holds what it learns.
FROM node:24-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm clean-install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY shard ./shard
COPY app ./app
RUN mkdir data && chown node data
ENV PORT=8080 PUBLIC=1 SEND=1 DATA=/app/data NODE_ENV=production
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD wget -qO /dev/null http://127.0.0.1:8080/how || exit 1
CMD ["node", "app/server.mjs"]
