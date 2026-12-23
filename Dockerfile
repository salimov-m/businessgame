FROM node:24-bookworm-slim
WORKDIR /app
COPY . .
ENV HOST=0.0.0.0 PORT=10000 DATA_DIR=/var/data
EXPOSE 10000
CMD ["node","server.mjs"]
