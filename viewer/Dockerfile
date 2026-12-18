FROM node:22-bookworm-slim AS dependencies
WORKDIR /app/viewer
COPY viewer/package.json viewer/package-lock.json ./
RUN npm ci

FROM dependencies AS development
COPY viewer/ ./
EXPOSE 4567
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]

FROM development AS build
ARG MRINTEROP_API_URL=http://api:8765
ARG MRINTEROP_DOCS_URL=http://docs:4568
ARG MRINTEROP_MAX_UPLOAD_MB=200
ENV MRINTEROP_API_URL=$MRINTEROP_API_URL MRINTEROP_DOCS_URL=$MRINTEROP_DOCS_URL MRINTEROP_MAX_UPLOAD_MB=$MRINTEROP_MAX_UPLOAD_MB
RUN npm run build

FROM dependencies AS production
ENV NODE_ENV=production MRINTEROP_API_URL=http://api:8765
COPY --from=build --chown=node:node /app/viewer/.next ./.next
COPY --from=build --chown=node:node /app/viewer/public ./public
COPY --from=build --chown=node:node /app/viewer/next.config.ts ./next.config.ts
USER node
EXPOSE 4567
CMD ["npm", "run", "start", "--", "--hostname", "0.0.0.0"]
