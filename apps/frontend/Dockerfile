FROM node:24.22.3-bookworm-slim AS dependencies
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/frontend/package.json apps/frontend/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline

FROM dependencies AS runtime-dependencies
RUN --mount=type=cache,target=/root/.npm npm prune --omit=dev --prefer-offline

FROM dependencies AS development
ENV NODE_ENV=development NEXT_TELEMETRY_DISABLED=1
COPY --chown=node:node apps/frontend apps/frontend
RUN mkdir -p apps/frontend/.next \
    && chown node:node apps/frontend \
    && chown -R node:node apps/frontend/.next
USER node
EXPOSE 3000
CMD ["npm", "run", "dev", "--workspace", "apps/frontend", "--", "--hostname", "0.0.0.0", "--webpack"]

FROM dependencies AS build
COPY apps/frontend apps/frontend
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ARG NEXT_PUBLIC_ELO_PRODUCTION
ARG NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ENV NEXT_PUBLIC_GOOGLE_CLIENT_ID=$NEXT_PUBLIC_GOOGLE_CLIENT_ID NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON=$NEXT_PUBLIC_GOOGLE_CALENDAR_COMING_SOON NEXT_PUBLIC_UMAMI_WEBSITE_ID=$NEXT_PUBLIC_UMAMI_WEBSITE_ID NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=cache,id=elo-frontend-next,target=/repo/apps/frontend/.next/cache,sharing=locked \
    npm run build --workspace apps/frontend \
    && if [ "$NEXT_PUBLIC_ELO_PRODUCTION" = "1" ]; then (cd apps/frontend && node scripts/check-browser-build.mjs); fi

FROM node:24.22.3-bookworm-slim AS production
WORKDIR /repo
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=runtime-dependencies --chown=node:node /repo /repo
COPY --chown=node:node apps/frontend apps/frontend
COPY --from=build --chown=node:node /repo/apps/frontend/.next apps/frontend/.next
USER node
EXPOSE 3000
CMD ["npm", "run", "start", "--workspace", "apps/frontend", "--", "--hostname", "0.0.0.0"]
