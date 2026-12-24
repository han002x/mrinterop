FROM node:22-bookworm-slim AS dependencies
WORKDIR /app/docs-site
COPY docs-site/package.json docs-site/package-lock.json ./
RUN npm ci --legacy-peer-deps

FROM dependencies AS development
COPY docs-site/ ./
EXPOSE 4568
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]

FROM development AS build
ENV MRINTEROP_DOCS_ASSET_PREFIX=/docs-assets
RUN npm run build

FROM dependencies AS production
ENV NODE_ENV=production MRINTEROP_DOCS_ASSET_PREFIX=/docs-assets
COPY --from=build --chown=node:node /app/docs-site/.next ./.next
COPY --from=build --chown=node:node /app/docs-site/next.config.mjs ./next.config.mjs
USER node
EXPOSE 4568
CMD ["npm", "run", "start", "--", "--hostname", "0.0.0.0"]
