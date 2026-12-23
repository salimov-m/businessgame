FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV HOST=0.0.0.0 PORT=10000 NODE_ENV=production
EXPOSE 10000
CMD ["node","server.mjs"]
