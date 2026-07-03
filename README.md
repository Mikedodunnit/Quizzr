# Quizzr

Quizzr is a real-time quiz platform inspired by Kahoot and Mentimeter. This MVP includes:

- Host session creation with a generated join code
- Participant join flow with no account required
- Real-time question start, answer submission, reveal, and leaderboard updates
- Sample quiz deck to demonstrate the full host + player loop

## Stack

- `client`: React + Vite
- `server`: Express + Socket.IO
- State: in-memory session engine for fast local prototyping

## Getting started

```bash
npm install
npm run dev
```

To enable AI-assisted generation through OpenRouter, copy `.env.example` to `.env` and set `OPENROUTER_API_KEY`.

Client runs on `http://localhost:5173` and the API/socket server runs on `http://localhost:4000`.

## MVP flow

1. Open the app and create a live session as a host.
2. Share the join code with participants.
3. Participants join from the same app in a separate tab/device.
4. Host starts the quiz, advances questions, and reveals answers.
5. Scores and leaderboard update live for everyone in the room.

## Project structure

```text
client/   React host + participant experience
server/   REST API + Socket.IO realtime engine
```

## Notes

- The current implementation uses in-memory state, so sessions reset when the server restarts.
- AI-assisted generation requires OpenRouter and `OPENROUTER_API_KEY` to be configured.
- The code is organized so Redis, MongoDB, auth, polls, and async mode can be layered in later.
