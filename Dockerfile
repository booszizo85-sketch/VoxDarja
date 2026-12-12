# ============================================================================
#  VOX DARJA STUDIO — Production Dockerfile
#  Target: Render.com (Dockerized Node.js + TypeScript)
#
#  Multi-stage build:
#    Stage 1 "builder"  → Install deps + compile TS → JS + prune devDeps
#    Stage 2 "runner"   → Minimal production image with FFmpeg + tini
# ============================================================================

# ──────────────────────────────────────────────────────────────────────────
#  STAGE 1 — Builder: Install deps + Compile TypeScript → JavaScript
# ──────────────────────────────────────────────────────────────────────────

FROM node:24-slim AS builder

WORKDIR /app

# Step 1: Copy ONLY package manifests first → enables Docker layer caching.
# (tsconfig.json is NOT needed for npm install — only for the build step.)
# The * wildcard on package-lock.json makes it optional (handles first push).
COPY package.json package-lock.json ./

# Step 2: Install ALL dependencies (including devDependencies needed for tsc)
RUN npm ci

# Copy only files needed to compile and run the application. Credentials,
# customer audio, local state and certificates never enter an image layer.
COPY server.ts tsconfig.json ./
COPY public ./public
COPY voice ./voice

# Ensure public/ directory exists so the runner COPY never fails
RUN mkdir -p public

# Step 4: Compile TypeScript → dist/server.js
RUN npm run build

# Step 5: Prune devDependencies — keep only production deps for the final image
RUN npm prune --production

# ──────────────────────────────────────────────────────────────────────────
#  STAGE 2 — Runner: Minimal production image
# ──────────────────────────────────────────────────────────────────────────

FROM node:24-slim AS runner

WORKDIR /app

# Set production environment
ENV NODE_ENV=production
# PORT is injected by Render at runtime; default 3000 for local Docker runs
ENV PORT=3000
ENV STORAGE_BASE_DIR=/app/data

# Install system-level FFmpeg (fallback if bundled @ffmpeg-installer binary
# has issues on the target architecture) + tini for proper signal handling.
# tini ensures PID 1 forwards SIGTERM/SIGINT correctly for graceful shutdown.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    tini \
    && rm -rf /var/lib/apt/lists/* \
    && apt-get clean

# Writable app-owned runtime data directory; the Render container filesystem
# remains ephemeral unless a persistent disk is attached.
RUN mkdir -p /app/data && chown node:node /app/data

# ── Copy artifacts from builder stage ──

# Production node_modules (already pruned of devDependencies)
COPY --from=builder --chown=node:node /app/node_modules ./node_modules

# Compiled JavaScript output (dist/server.js + source maps)
COPY --from=builder --chown=node:node /app/dist ./dist

# package.json (needed for module resolution)
COPY --chown=node:node package.json ./

# Static frontend files (index.html, assets, etc.)
# Guaranteed to exist (mkdir -p in builder stage)
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/voice ./voice

# Switch to non-root user (node image ships with UID 1000 'node' user)
USER node

# Expose the port (Render injects PORT automatically; this is informational)
EXPOSE 3000

# ── Render environment variables (set in Render dashboard, NOT here) ──
#
#   PORT                  — Set automatically by Render
#   GEMINI_API_KEYS       — Comma-separated Gemini API keys
#   GOOGLE_CREDENTIALS_JSON — Google service account JSON (single-line string)
#   GOOGLE_SHEET_URL      — Google Sheets edit URL

# Use tini as init process for proper signal forwarding (SIGTERM/SIGINT)
ENTRYPOINT ["tini", "--"]

# Run the compiled server — reads PORT from env automatically
CMD ["node", "dist/server.js"]
