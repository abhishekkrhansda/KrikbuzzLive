FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm install
COPY server server
WORKDIR /app/server
EXPOSE 4000
CMD ["npm","start"]
