FROM node:22-alpine

WORKDIR /app

# Run as non-root user in production
RUN addgroup -S worker && adduser -S worker -G worker

COPY package.json package-lock.json ./
RUN npm ci --omit=dev=false

COPY tsconfig.json ./
COPY src ./src

USER worker

CMD ["npm", "start"]
