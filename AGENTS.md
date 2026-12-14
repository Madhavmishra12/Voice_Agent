# Voice Agent - Project Overview

Voice Agent is a self-hosted voice AI platform for building and deploying conversational AI agents with telephony and WebRTC support.

## Project Structure

```
voice-agent/
├── api/              # Backend - FastAPI application
├── ui/               # Frontend - Next.js application
├── scripts/          # Helper scripts for local development
├── pipecat/          # Pipecat framework (vendored)
├── docker-compose.yaml       # Production/OSS deployment
├── docker-compose-local.yaml # Local development services
```

## Tech Stack

- **Backend**: Python with FastAPI
- **Frontend**: Next.js 15 with React 19, TypeScript, Tailwind CSS
- **Database**: PostgreSQL with SQLAlchemy (async)
- **Cache/Queue**: Redis with ARQ for background tasks
- **Storage**: MinIO (S3-compatible) for audio files

## Local Development

Setup and service startup are documented in `README.md`.

## Environment Configuration

- `api/.env` - Backend environment variables. Source this when running repo-owned backend scripts against the dev DB.
- `api/.env.test` - Test-only environment variables. Source this when running pytest so tests hit the test DB and never the dev/prod credentials in `api/.env`.
- `ui/.env` - Frontend environment variables

Typical invocation:

```bash
# Tests
source venv/bin/activate && set -a && source api/.env.test && set +a && python -m pytest api/tests/...
```

## Independence from upstream

This codebase must not call any Dograh service (services.dograh.com, Dograh GitHub or container registries, Dograh analytics). Knowledge-base processing, workflow generation and transcription run locally or with the organization's own provider keys.
