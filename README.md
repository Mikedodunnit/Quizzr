# Quizzr — Real-Time Multiplayer Quiz Platform

Quizzr is a full-stack live quiz platform where hosts create rooms, players join with a PIN, and everyone receives synchronized questions, countdowns, answer reveals, and live score updates.

## Highlights

- **Real-time rooms:** Socket.IO pushes question, answer, and leaderboard updates to every player in a room.
- **Server-authoritative gameplay:** The server owns quiz phase, timer windows, duplicate-answer protection, scoring, and final rankings.
- **Fair scoring:** A correct answer earns the remaining whole seconds; incorrect answers earn zero.
- **Redis-ready scale-out:** Shared game runtime, active-player protections, a short mutation lock, and a Redis sorted-set leaderboard keep multiple server instances coordinated.
- **Reconnect and resume:** A dropped player reconnects to their current session and preserves their score and answer state.
- **Durable results:** Completed games and final scoreboards are archived in PostgreSQL.
- **Safe inputs:** Zod validates REST and Socket.IO payloads; API and answer paths are rate-limited.
- **AI quiz drafting:** OpenRouter creates structured multiple-choice and true/false quiz drafts without exposing the API key to the browser.

## Stack

- React + Vite
- Node.js + Express
- Socket.IO + Socket.IO Redis adapter
- Redis 7
- PostgreSQL 16
- Zod + express-rate-limit
- Docker Compose

## Local development

```bash
npm install
npm run dev
```

The client runs at `http://localhost:5173` and the API/socket server runs at `http://localhost:4000`.

For production-like services, start Redis and PostgreSQL with Docker Compose:

```bash
docker compose up --build
```

Copy `.env.example` to `.env` to configure Redis, PostgreSQL, and OpenRouter. The app still runs locally without Redis or Postgres; it logs that it is using process-local state and skips completed-game archival.

## Game lifecycle

1. The host creates a room and receives a six-character PIN.
2. Players join the PIN and are prevented from joining another active room.
3. The host starts the session. All clients count down from server timestamps.
4. Players can submit once per question through Socket.IO.
5. The server validates the event, calculates the remaining-time score, updates Redis and broadcasts the live result.
6. Five seconds after a timer expires, the correct answer is revealed. Five seconds later, the next question begins automatically.
7. When the final question completes, the leaderboard remains visible and game results are saved to PostgreSQL.

## Project layout

```text
client/                       React application and live quiz UI
server/src/state.js           Authoritative game rules and score calculation
server/src/index.js           REST API, Socket.IO events, timers, validation wiring
server/src/runtime-store.js   Redis-backed shared game runtime
server/src/redis.js           Redis connection, Socket.IO adapter, sorted-set leaderboard
server/src/database.js        PostgreSQL completed-game archive
docker-compose.yml            Client, server, Redis, and PostgreSQL services
docs/                         Architecture documentation and diagram
```

## Architecture

- [System architecture diagram](docs/system-architecture.md)
