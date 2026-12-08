# Quizzr System Architecture

This diagram shows how Quizzr connects the host, players, React client, server-authoritative Express + Socket.IO layer, Redis-backed multiplayer state, PostgreSQL game history, timer automation, and OpenRouter AI generation.

![Quizzr system architecture](system-architecture.svg)

```mermaid
flowchart TB
  subgraph Users["Users"]
    Host["Host / Admin"]
    Players["Players"]
  end

  subgraph Client["Client: React + Vite"]
    Landing["Landing Page\nCreate Room / Join"]
    Creator["Admin Creator\nManual Questions + AI Drafting"]
    HostConsole["Host Console\nStart / End + Live Results"]
    PlayerView["Player View\nWaiting / Live Question / Leaderboard"]
    ApiClient["API Client\nfetch REST requests"]
    SocketClient["Socket.IO Client\nroom updates + answer submit"]
  end

  subgraph Server["Server: Express + Socket.IO"]
    RestApi["Express REST API"]
    SocketServer["Socket.IO Server"]
    TimerEngine["Timer Automation\nAuto Reveal + Auto Advance"]
    SessionEngine["Session Engine\nstate.js"]
  end

  subgraph State["Shared Game State: Redis"]
    Sessions["serialized session runtime\nrooms + participants + responses"]
    Leaderboard["sorted set leaderboard\nscore -> participant"]
    Lock["short-lived mutation lock\nprevents conflicting answers"]
  end

  subgraph History["PostgreSQL"]
    Games["quiz_games\ncompleted sessions + answer summaries"]
    GamePlayers["quiz_game_players\nfinal scores + streaks"]
  end

  subgraph AI["AI Generation"]
    Generator["generator.js\nPrompt + JSON normalization"]
    OpenRouter["OpenRouter API\nQuiz Question Generation"]
  end

  Host --> Landing
  Host --> Creator
  Host --> HostConsole
  Players --> Landing
  Players --> PlayerView

  Landing --> ApiClient
  Creator --> ApiClient
  HostConsole --> ApiClient
  PlayerView --> ApiClient
  HostConsole --> SocketClient
  PlayerView --> SocketClient

  ApiClient -->|"POST /api/sessions\ncreate room + PIN"| RestApi
  ApiClient -->|"POST /api/sessions/:pin/join\njoin room"| RestApi
  ApiClient -->|"POST /api/sessions/:pin/control/start or end\nhost controls"| RestApi
  ApiClient -->|"POST /api/quiz/generate/topic or text\nAI quiz draft"| RestApi

  SocketClient -->|"room:join"| SocketServer
  SocketClient -->|"response:submit"| SocketServer
  SocketServer -->|"session:update broadcast"| SocketClient

  RestApi --> SessionEngine
  SocketServer --> SessionEngine
  TimerEngine --> SessionEngine
  SessionEngine --> Sessions
  SessionEngine --> Leaderboard
  SessionEngine --> Lock
  SessionEngine -->|"archive completed quiz"| Games
  Games --> GamePlayers

  RestApi --> Generator
  Generator --> OpenRouter
  OpenRouter --> Generator
  Generator -->|"normalized quiz items"| RestApi

  SessionEngine -->|"sanitized session snapshot"| RestApi
  SessionEngine -->|"leaderboard + current question"| SocketServer
  RestApi --> TimerEngine
```

## Key Runtime Flow

1. The host creates a quiz room from the React admin creator.
2. The Express API calls the session engine, writes the shared runtime to Redis, and returns a unique room PIN.
3. Players join with the PIN and are added to the same Socket.IO room.
4. When the host starts the quiz, the server sets `questionStartedAt` and `questionEndsAt`.
5. Clients calculate their countdown from the server timestamps.
6. Players submit answers through Socket.IO.
7. The server validates duplicate submissions, calculates score from correctness and remaining time, updates the leaderboard, and broadcasts the new session state.
8. After the timer ends, the timer automation reveals the answer, shows the leaderboard, and advances to the next question if one remains.

## Important Design Decisions

- The backend is the source of truth for quiz state, scoring, timers, and leaderboard order.
- Socket.IO is used for live session updates because polling would make gameplay feel delayed.
- Redis stores shared room state across server instances, uses a short mutation lock for simultaneous answers, and maintains a sorted-set leaderboard.
- PostgreSQL archives completed games and final player scores for durable reporting.
- Zod validates REST and Socket.IO payloads; REST and socket answer paths are rate-limited.
- AI generation runs only on the backend so the OpenRouter API key is not exposed to the browser.
