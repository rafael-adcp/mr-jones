FROM node:24.19.0-slim

RUN npm install --global --ignore-scripts @earendil-works/pi-coding-agent@1.8.0

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY schema schema
COPY src src

# A new volume copies this owner, so pi can save its sign-in.
RUN install -d -o node -g node -m 700 /home/node/.pi
USER node

CMD ["node", "src/service.js"]
