import dotenv from "dotenv";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { connectDatabase, persistCompletedGame } from "./database.js";
import { generateQuizFromPrompt, generateQuizFromText } from "./generator.js";
import { connectRedis, syncLeaderboard } from "./redis.js";
import { createRuntimeStore } from "./runtime-store.js";
import {
  createSession,
  endSession,
  getParticipantSnapshot,
  getPublicSession,
  joinSession,
  nextQuestion,
  revealQuestion,
  resumeParticipant,
  restoreRuntime,
  serializeRuntime,
  startSession,
  submitAnswer
} from "./state.js";
import {
  answerSchema,
  createSessionSchema,
  hostControlSchema,
  joinSessionSchema,
  parse,
  resumeSchema
} from "./validation.js";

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

const { client: redisClient, adapter: redisAdapter } = await connectRedis().catch((error) => {
  console.warn(`Redis disabled: ${error.message}`);
  return { client: null, adapter: null };
});
if (redisAdapter) {
  io.adapter(redisAdapter);
  console.log("Socket.IO Redis adapter enabled.");
}
await connectDatabase().catch((error) => console.warn(`PostgreSQL disabled: ${error.message}`));
const runtimeStore = createRuntimeStore(redisClient);
const runtime = { restoreRuntime, serializeRuntime };

app.use(cors());
app.use(express.json());
app.use(
  "/api",
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again in a moment." }
  })
);

function broadcastSession(joinCode, session) {
  io.to(joinCode).emit("session:update", session);
}

async function finalizeSession(session) {
  await syncLeaderboard(redisClient, session.joinCode, session.leaderboard);
  if (session.status === "ended") {
    await persistCompletedGame(session);
  }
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
  const timer = setTimeout(async () => {
    try {
      const nextSession = await runtimeStore.mutate(runtime, () => startSession(joinCode, hostId));
      scheduleAutoProgress(joinCode, hostId, nextSession);
      await finalizeSession(nextSession);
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
  const timer = setTimeout(async () => {
    try {
      const revealedSession = await runtimeStore.mutate(runtime, () => revealQuestion(joinCode, hostId));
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

app.post("/api/sessions", async (request, response) => {
  try {
    const result = await runtimeStore.mutate(runtime, () =>
      createSession(parse(createSessionSchema, request.body ?? {}))
    );
    await finalizeSession(result.session);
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

app.get("/api/sessions/:joinCode", async (request, response) => {
  try {
    const session = await runtimeStore.read(runtime, () => getPublicSession(request.params.joinCode));
    response.json(session);
  } catch (error) {
    response.status(404).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/join", async (request, response) => {
  try {
    const result = await runtimeStore.mutate(runtime, () =>
      joinSession({ joinCode: request.params.joinCode, ...parse(joinSessionSchema, request.body ?? {}) })
    );
    broadcastSession(request.params.joinCode.toUpperCase(), result.session);
    response.status(201).json(result);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.get("/api/sessions/:joinCode/participants/:participantId", async (request, response) => {
  try {
    const snapshot = await runtimeStore.read(runtime, () =>
      getParticipantSnapshot(request.params.joinCode, request.params.participantId)
    );
    response.json(snapshot);
  } catch (error) {
    response.status(404).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/start", async (request, response) => {
  try {
    const { hostId } = parse(hostControlSchema, request.body ?? {});
    const session = await runtimeStore.mutate(runtime, () => startSession(request.params.joinCode, hostId));
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), hostId, session);
    await finalizeSession(session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/next", async (request, response) => {
  try {
    const { hostId } = parse(hostControlSchema, request.body ?? {});
    const session = await runtimeStore.mutate(runtime, () => nextQuestion(request.params.joinCode, hostId));
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), hostId, session);
    await finalizeSession(session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/reveal", async (request, response) => {
  try {
    const { hostId } = parse(hostControlSchema, request.body ?? {});
    const session = await runtimeStore.mutate(runtime, () => revealQuestion(request.params.joinCode, hostId));
    clearAutoProgress(request.params.joinCode.toUpperCase());
    scheduleAutoProgress(request.params.joinCode.toUpperCase(), hostId, session);
    await finalizeSession(session);
    broadcastSession(request.params.joinCode.toUpperCase(), session);
    response.json(session);
  } catch (error) {
    response.status(400).json({ error: error.message });
  }
});

app.post("/api/sessions/:joinCode/control/end", async (request, response) => {
  try {
    const { hostId } = parse(hostControlSchema, request.body ?? {});
    const session = await runtimeStore.mutate(runtime, () => endSession(request.params.joinCode, hostId));
    clearAutoProgress(request.params.joinCode.toUpperCase());
    await finalizeSession(session);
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

  socket.on("player:resume", async (payload, callback) => {
    try {
      const data = parse(resumeSchema, payload);
      const snapshot = await runtimeStore.read(runtime, () => resumeParticipant(data));
      socket.join(data.joinCode.toUpperCase());
      socket.data.participantId = data.participantId;
      socket.data.joinCode = data.joinCode.toUpperCase();
      callback?.({ ok: true, snapshot });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on("response:submit", async (payload, callback) => {
    try {
      const data = parse(answerSchema, payload);
      if (socket.data.participantId !== data.participantId || socket.data.joinCode !== data.joinCode) {
        throw new Error("Reconnect before submitting an answer");
      }
      const now = Date.now();
      const recentAnswers = (socket.data.recentAnswers ?? []).filter((timestamp) => now - timestamp < 10000);
      if (recentAnswers.length >= 8) {
        throw new Error("Too many answer attempts. Please wait a moment.");
      }
      socket.data.recentAnswers = [...recentAnswers, now];
      const result = await runtimeStore.mutate(runtime, () => submitAnswer(data));
      await finalizeSession(result.session);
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
