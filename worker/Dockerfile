FROM node:22-alpine

WORKDIR /app

# Allow non-root user to bind privileged ports such as Vercel's $PORT=80 safely
RUN apk add --no-cache libcap \
  && setcap 'cap_net_bind_service=+ep' /usr/local/bin/node \
  && addgroup -S worker \
  && adduser -S worker -G worker

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
COPY api ./api

ENV NODE_ENV=production
EXPOSE 80

USER worker

CMD ["npm", "start"]
