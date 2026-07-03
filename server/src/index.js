import dotenv from "dotenv";
import cors from "cors";
import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { generateQuizFromPrompt, generateQuizFromText } from "./generator.js";
import {
  createSession,
  endSession,
  getParticipantSnapshot,
  getPublicSession,
  joinSession,
  nextQuestion,
  revealQuestion,
  startSession,
  submitAnswer
} from "./state.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const app = express();
const httpServer = createServer(app);
const autoRevealTimers = new Map();
const autoAdvanceTimers = new Map();
const io = new Server(httpServer, {
  cors: {
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

function broadcastSession(joinCode, session) {
  io.to(joinCode).emit("session:update", session);
}

function clearAutoReveal(joinCode) {
  const timer = autoRevealTimers.get(joinCode);
  if (timer) {
    clearTimeout(timer);
    autoRevealTimers.delete(joinCode);
  }
}

function clearAutoAdvance(joinCode) {
  const timer = autoAdvanceTimers.get(joinCode);
  if (timer) {
    clearTimeout(timer);
    autoAdvanceTimers.delete(joinCode);
  }
}

function clearAutoProgress(joinCode) {
  clearAutoReveal(joinCode);
  clearAutoAdvance(joinCode);
}

function scheduleAutoAdvance(joinCode, hostId, session) {
  clearAutoAdvance(joinCode);
  if (!session || session.status !== "live" || !session.revealAnswer) {
    return;
  }

  const delayMs = 5000;
  const timer = setTimeout(() => {
    try {
      const nextSession = startSession(joinCode, hostId);
      scheduleAutoProgress(joinCode, hostId, nextSession);
      broadcastSession(joinCode, nextSession);
    } catch (error) {
      console.error(`Auto-advance failed for ${joinCode}:`, error.message);
    } finally {
      autoAdvanceTimers.delete(joinCode);
    }
  }, delayMs);

  autoAdvanceTimers.set(joinCode, timer);
}

function scheduleAutoProgress(joinCode, hostId, session) {
  clearAutoProgress(joinCode);
  if (!session || session.status !== "live") {
    return;
  }
  if (session.revealAnswer) {
    scheduleAutoAdvance(joinCode, hostId, session);
    return;
  }
  if (!session.questionEndsAt) {
    return;
  }

  const delayMs = Math.max(session.questionEndsAt - Date.now() + 5000, 0);
  const timer = setTimeout(() => {
    try {
      const revealedSession = revealQuestion(joinCode, hostId);
      broadcastSession(joinCode, revealedSession);
      scheduleAutoProgress(joinCode, hostId, revealedSession);
    } catch (error) {
      console.error(`Auto-reveal failed for ${joinCode}:`, error.message);
    } finally {
      autoRevealTimers.delete(joinCode);
    }
  }, delayMs);

  autoRevealTimers.set(joinCode, timer);
}

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.post("/api/sessions", (request, response) => {
  try {
    const result = createSession(request.body ?? {});
    response.status(201).json(result);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/quiz/generate/topic", (request, response) => {
  try {
    Promise.resolve(generateQuizFromPrompt(request.body ?? {}))
      .then((quiz) => response.status(201).json(quiz))
      .catch((error) => response.status(400).json({ error: error.message }));
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/quiz/generate/text", (request, response) => {
  try {
    Promise.resolve(
      generateQuizFromText({
        title: request.body?.title,
        sourceText: request.body?.sourceText,
        count: request.body?.count
      })
    )
      .then((quiz) => response.status(201).json(quiz))
      .catch((error) => response.status(400).json({ error: error.message }));
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.get("/api/sessions/:joinCode", (request, response) => {
  try {
    const session = getPublicSession(request.params.joinCode);
    response.json(session);
  } catch (error) {
    response.status(404).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/join", (request, response) => {
  try {
    const result = joinSession({
      joinCode: request.params.joinCode,
      displayName: request.body?.displayName,
      userKey: request.body?.userKey
    });
    broadcastSession(request.params.joinCode.toUpperCase(), result.session);
    response.status(201).json(result);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.get("/api/sessions/:joinCode/participants/:participantId", (request, response) => {
  try {
    const snapshot = getParticipantSnapshot(
      request.params.joinCode,
      request.params.participantId
    );
    response.json(snapshot);
  } catch (error) {
    response.status(404).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/start", (request, response) => {
  try {
    const session = startSession(request.params.joinCode, request.body?.hostId);
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), request.body?.hostId, session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/next", (request, response) => {
  try {
    const session = nextQuestion(request.params.joinCode, request.body?.hostId);
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), request.body?.hostId, session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/reveal", (request, response) => {
  try {
    const session = revealQuestion(request.params.joinCode, request.body?.hostId);
    clearAutoProgress(request.params.joinCode.toUpperCase());
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), request.body?.hostId, session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/end", (request, response) => {
  try {
    const session = endSession(request.params.joinCode, request.body?.hostId);
    clearAutoProgress(request.params.joinCode.toUpperCase());
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

io.on("connection", (socket) => {
  socket.on("room:join", ({ joinCode }) => {
    if (!joinCode) {
      return;
    }
    socket.join(joinCode.toUpperCase());
  });

  socket.on("response:submit", (payload, callback) => {
    try {
      const result = submitAnswer(payload);
      broadcastSession(payload.joinCode.toUpperCase(), result.session);
      callback?.({ ok: true, accepted: result.accepted });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });
});

const port = Number(process.env.PORT ?? 4000);
httpServer.listen(port, () => {
  console.log(`Quizzr server listening on http://localhost:${port}`);
});
