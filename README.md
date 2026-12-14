# Voice Agent

A self-hosted voice AI platform for building and running conversational phone and web agents.
Design call flows in a visual workflow builder, connect your own LLM, speech-to-text and
text-to-speech providers, and run inbound or outbound calls over telephony or WebRTC.

Everything runs on your own infrastructure with your own provider keys. No data is sent to
any third-party platform other than the AI and telephony providers you configure.

## Features

- Visual workflow builder (start, agent, end, and tool nodes with conditional transitions)
- Bring-your-own-key model providers: OpenAI, Google Gemini, Sarvam, Deepgram, ElevenLabs,
  Azure, AWS Bedrock, Groq, OpenRouter and more, plus realtime speech-to-speech models
- Telephony: Twilio, Vonage, Plivo, Telnyx, Exotel, Vobiz, Asterisk ARI, WhatsApp
- Knowledge base: PDF, DOCX, TXT, MD and JSON documents are parsed and chunked locally and
  embedded with your own embedding provider
- Campaigns, call recordings, transcripts, QA analysis and web embed widget

## Tech stack

| Part      | Stack                                                  |
| --------- | ------------------------------------------------------ |
| Backend   | Python, FastAPI, SQLAlchemy (async), ARQ, Pipecat      |
| Frontend  | Next.js 15, React 19, TypeScript, Tailwind CSS         |
| Data      | PostgreSQL (pgvector), Redis, S3 or MinIO object store |

## Project structure

```
api/          FastAPI backend (routes, services, db, tasks, migrations)
ui/           Next.js frontend
pipecat/      Pipecat voice pipeline framework (vendored)
scripts/      Local development and service scripts
deploy/       Runtime config templates (nginx, TURN)
nginx/        Nginx upstream template
docker-compose.yaml        Full stack (production / single server)
docker-compose-local.yaml  Postgres, Redis and MinIO for local development
```

## Local development

Requirements: Python 3.13, Node.js 22, Docker.

```bash
# 1. Infrastructure (Postgres, Redis, MinIO)
docker compose -f docker-compose-local.yaml up -d

# 2. Backend
python3.13 -m venv venv && source venv/bin/activate
pip install -e ./pipecat && pip install -r api/requirements.txt
cp api/.env.example api/.env          # then fill in values
./scripts/migrate.sh
UVICORN_BASE_PORT=8002 ./scripts/start_services_dev.sh

# 3. Frontend
cd ui && npm install
cp .env.example .env                  # set BACKEND_URL / NEXT_PUBLIC_BACKEND_URL
UI_PORT=3101 npm run dev
```

Open http://localhost:3101, create an account, then add your provider keys under
**Model Configurations**.

Stop the backend with `./scripts/stop_services.sh`.

## Deploying on AWS

A single EC2 instance with Docker is the simplest setup:

1. Build the images: `docker build -f api/Dockerfile -t fcoused-api:latest .` and
   `docker build -f ui/Dockerfile -t fcoused-ui:latest .`
2. Use Amazon RDS for PostgreSQL (with the `pgvector` extension) and ElastiCache for Redis,
   or keep the bundled containers.
3. Use Amazon S3 for recordings and documents: set `ENABLE_AWS_S3=true`, the bucket name and
   region, and give the instance an IAM role with access to the bucket.
4. Put the app behind an Application Load Balancer or Nginx with HTTPS, and set
   `BACKEND_API_ENDPOINT` to the public API URL so telephony webhooks can reach it.
5. Start with `docker compose up -d`.

Keep `ENABLE_DOGRAH_MANAGED_SERVICES=false` and `ENABLE_TELEMETRY=false` (the defaults).

## Configuration

- `api/.env` — backend settings (database, Redis, storage, auth secrets)
- `ui/.env` — frontend settings (backend URL, UI port)

Never commit `.env` files; only the `*.example` templates belong in git.

## License

BSD 2-Clause. This project is derived from open-source software; the original copyright
notice is kept in [LICENSE](LICENSE) as the license requires.
