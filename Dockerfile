FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY bin ./bin
USER node
VOLUME /data
ENTRYPOINT ["node", "/app/bin/cli.js"]
CMD ["run", "--config", "/data/relay.json"]
