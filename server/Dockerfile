FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Borough boundaries, to name the borough of each address found.
COPY places/london-boroughs.geojson places/kent-districts.geojson places/essex-districts.geojson ./places/
# Usage counts live here, on a Docker volume the node user can write.
RUN mkdir -p /data/usage && chown node:node /data/usage
# Live teams (sealed blobs only), saved so a deploy doesn't lose them.
RUN mkdir -p /data/teams && chown node:node /data/teams && chmod 700 /data/teams
# Door numbers officers add (doors.ts), kept through deploys.
RUN mkdir -p /data/doors && chown node:node /data/doors && chmod 700 /data/doors
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
