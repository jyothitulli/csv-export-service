FROM node:18-alpine

WORKDIR /app

# We'll add more layers as we build the application
COPY package*.json ./
RUN npm install

COPY . .

EXPOSE ${API_PORT}

CMD ["npm", "start"]