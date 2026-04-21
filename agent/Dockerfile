# Use the official Bun image
FROM oven/bun:latest AS base

# Set the working directory
WORKDIR /app

# Copy package files
COPY package.json ./
# Note: we don't copy the root bun.lock to avoid conflicts
RUN bun install

# Copy the rest of the application code
COPY . .

# Pre-download models (VAD, Turn Detector, etc.)
RUN bun run agent.ts download-files

# Environment variables will be provided via docker-compose at runtime
ENV NODE_ENV=production

# Default command for the agent
CMD ["bun", "run", "start"]
