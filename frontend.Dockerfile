FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json browser.js ./
RUN npm ci && npm run build
FROM nginx:alpine
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY web/index.html /usr/share/nginx/html/
COPY --from=build /app/web/app.js /usr/share/nginx/html/
EXPOSE 8080
