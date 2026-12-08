const defaultDeck = [
  {
    id: "q1",
    type: "mcq",
    prompt: "Which planet is known as the Red Planet?",
    options: [
      { id: "a", text: "Venus" },
      { id: "b", text: "Mars" },
      { id: "c", text: "Jupiter" },
      { id: "d", text: "Mercury" }
    ],
    correctOptionId: "b",
    timeLimitSec: 60,
    points: 1000
  },
  {
    id: "q2",
    type: "mcq",
    prompt: "What does HTTP stand for?",
    options: [
      { id: "a", text: "HyperText Transfer Protocol" },
      { id: "b", text: "High Transfer Text Process" },
      { id: "c", text: "Hosted Transmission Terminal Program" },
      { id: "d", text: "Hyperlink Track and Trace Protocol" }
    ],
    correctOptionId: "a",
    timeLimitSec: 60,
    points: 1000
  },
  {
    id: "q3",
    type: "mcq",
    prompt: "Which language powers React in the browser?",
    options: [
      { id: "a", text: "Python" },
      { id: "b", text: "Rust" },
      { id: "c", text: "JavaScript" },
      { id: "d", text: "Go" }
    ],
    correctOptionId: "c",
    timeLimitSec: 60,
    points: 1000
  }
];

const sessions = new Map();
const activeParticipantSessions = new Map();
const activeHostSessions = new Map();

function makeId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function makeJoinCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let index = 0; index < 6; index += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

function normalizeOption(option, index) {
  return {
    id: option?.id?.trim() || String.fromCharCode(97 + index),
    text: option?.text?.trim() || `Option ${index + 1}`
  };
}

function normalizeItem(item, index) {
  const type = item?.type ?? "quiz";
  const seedOptions =
    type === "true_false"
      ? [
          { id: "a", text: "True" },
          { id: "b", text: "False" }
        ]
      : item?.options ?? [];

  const options = seedOptions
    .filter((option) => option?.text?.trim())
    .slice(0, 4)
    .map(normalizeOption);

  if (options.length < 2) {
    throw new Error(`Question ${index + 1} needs at least two options`);
  }

  const correctOptionId = options.some((option) => option.id === item?.correctOptionId)
    ? item.correctOptionId
    : options[0].id;

  return {
    id: item?.id || makeId("q"),
    type,
    prompt: item?.prompt?.trim() || `Question ${index + 1}`,
    options,
    correctOptionId,
    timeLimitSec: Number(item?.timeLimitSec ?? 60),
    points: Number(item?.points ?? 1000),
    answerMode: item?.answerMode ?? "Single select"
  };
}

function normalizeItems(items) {
  const sourceItems = Array.isArray(items) && items.length ? items : defaultDeck;
  return sourceItems.map(normalizeItem);
}

function sanitizeSession(session) {
  const currentItem = session.items[session.currentItemIndex] ?? null;
  return {
    id: session.id,
    title: session.title,
    joinCode: session.joinCode,
    status: session.status,
    currentItemIndex: session.currentItemIndex,
    revealAnswer: session.revealAnswer,
    questionStartedAt: session.questionStartedAt,
    questionEndsAt: session.questionEndsAt,
    itemCount: session.items.length,
    items: session.items.map((item) => ({
      id: item.id,
      prompt: item.prompt,
      type: item.type,
      options: item.options,
      correctOptionId: item.correctOptionId,
      timeLimitSec: item.timeLimitSec,
      points: item.points
    })),
    leaderboard: [...session.participants.values()]
      .sort((left, right) => right.score - left.score)
      .map((participant) => ({
        id: participant.id,
        displayName: participant.displayName,
        score: participant.score,
        streak: participant.streak
      })),
    participantCount: session.participants.size,
    storedResults: session.storedResults.map((result) => ({
      itemId: result.itemId,
      prompt: result.prompt,
      correctOptionId: result.correctOptionId,
      counts: result.counts,
      responses: result.responses,
      revealedAt: result.revealedAt
    })),
    currentItem: currentItem
      ? {
          id: currentItem.id,
          type: currentItem.type,
          prompt: currentItem.prompt,
          options: currentItem.options,
          timeLimitSec: currentItem.timeLimitSec,
          answerMode: currentItem.answerMode
        }
      : null,
    hostView: currentItem
      ? {
          ...currentItem,
          results: buildResults(session, currentItem.id)
        }
      : null
  };
}

function buildResults(session, itemId) {
  const item = session.items.find((entry) => entry.id === itemId);
  if (!item) {
    return { counts: {}, responses: 0 };
  }

  const counts = Object.fromEntries(item.options.map((option) => [option.id, 0]));
  let responses = 0;

  for (const response of session.responses.values()) {
    if (response.itemId !== itemId) {
      continue;
    }
    counts[response.optionId] += 1;
    responses += 1;
  }

  return {
    counts,
    responses
  };
}

function getSessionByCode(joinCode) {
  return sessions.get(joinCode.toUpperCase()) ?? null;
}

function createSession({ title, hostName, items, userKey }) {
  if (!userKey?.trim()) {
    throw new Error("A user identity is required");
  }
  const normalizedUserKey = userKey.trim();
  const existingHostedJoinCode = activeHostSessions.get(normalizedUserKey);
  if (existingHostedJoinCode) {
    const existingSession = getSessionByCode(existingHostedJoinCode);
    if (existingSession && existingSession.hostUserKey === normalizedUserKey) {
      return {
        hostId: existingSession.hostId,
        session: sanitizeSession(existingSession)
      };
    }
    activeHostSessions.delete(normalizedUserKey);
  }

  ensureUserAvailable(normalizedUserKey);

  let joinCode = makeJoinCode();
  while (sessions.has(joinCode)) {
    joinCode = makeJoinCode();
  }

  const normalizedItems = normalizeItems(items);
  const hostId = makeId("host");
  const session = {
    id: makeId("session"),
    title: title?.trim() || "Quizzr Quiz",
    joinCode,
    hostId,
    hostUserKey: normalizedUserKey,
    hostName: hostName?.trim() || "Host",
    status: "draft",
    currentItemIndex: -1,
    revealAnswer: false,
    questionStartedAt: null,
    questionEndsAt: null,
    items: normalizedItems,
    participants: new Map(),
    responses: new Map(),
    storedResults: []
  };

  sessions.set(joinCode, session);
  activeHostSessions.set(normalizedUserKey, joinCode);
  return {
    hostId,
    session: sanitizeSession(session)
  };
}

function joinSession({ joinCode, displayName, userKey }) {
  if (!userKey?.trim()) {
    throw new Error("A user identity is required");
  }

  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }
  if (session.hostUserKey === userKey.trim()) {
    throw new Error("Hosts cannot join quizzes as participants");
  }
  ensureUserAvailable(userKey.trim(), session.joinCode);

  const existingParticipant = [...session.participants.values()].find(
    (participant) => participant.userKey === userKey.trim()
  );
  if (existingParticipant) {
    return {
      participant: {
        id: existingParticipant.id,
        displayName: existingParticipant.displayName,
        score: existingParticipant.score,
        streak: existingParticipant.streak
      },
      session: sanitizeSession(session)
    };
  }

  const participant = {
    id: makeId("player"),
    userKey: userKey.trim(),
    displayName: displayName?.trim() || "Guest",
    joinedAt: Date.now(),
    score: 0,
    streak: 0,
    answers: new Set()
  };

  session.participants.set(participant.id, participant);
  activeParticipantSessions.set(userKey.trim(), session.joinCode);
  return {
    participant,
    session: sanitizeSession(session)
  };
}

function getPublicSession(joinCode) {
  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }
  return sanitizeSession(session);
}

function ensureHost(joinCode, hostId) {
  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }
  if (session.hostId !== hostId) {
    throw new Error("Unauthorized host");
  }
  return session;
}

function startSession(joinCode, hostId) {
  const session = ensureHost(joinCode, hostId);
  if (session.status === "ended") {
    throw new Error("Session has already ended");
  }

  if (session.status === "draft") {
    session.status = "live";
    session.currentItemIndex = 0;
  } else if (session.revealAnswer) {
    advanceToNextItem(session);
    if (session.status === "ended") {
      return sanitizeSession(session);
    }
  } else {
    throw new Error("Question is already running");
  }

  session.questionStartedAt = Date.now();
  session.questionEndsAt =
    session.questionStartedAt + session.items[session.currentItemIndex].timeLimitSec * 1000;
  session.revealAnswer = false;
  return sanitizeSession(session);
}

function nextQuestion(joinCode, hostId) {
  const session = ensureHost(joinCode, hostId);
  if (session.currentItemIndex >= 0) {
    storeCurrentResults(session);
  }
  advanceToNextItem(session);
  if (session.status === "ended") {
    return sanitizeSession(session);
  }
  session.revealAnswer = false;
  session.questionStartedAt = Date.now();
  session.questionEndsAt =
    session.questionStartedAt + session.items[session.currentItemIndex].timeLimitSec * 1000;
  return sanitizeSession(session);
}

function revealQuestion(joinCode, hostId) {
  const session = ensureHost(joinCode, hostId);
  storeCurrentResults(session);
  session.revealAnswer = true;
  session.questionStartedAt = null;
  session.questionEndsAt = null;
  return sanitizeSession(session);
}

function endSession(joinCode, hostId) {
  const session = ensureHost(joinCode, hostId);
  if (session.currentItemIndex >= 0) {
    storeCurrentResults(session);
  }
  session.status = "ended";
  session.revealAnswer = true;
  session.questionStartedAt = null;
  session.questionEndsAt = null;
  releaseSessionUsers(session);
  return sanitizeSession(session);
}

function submitAnswer({ joinCode, participantId, optionId }) {
  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }
  if (session.status !== "live") {
    throw new Error("Session is not live");
  }

  const participant = session.participants.get(participantId);
  if (!participant) {
    throw new Error("Participant not found");
  }

  const item = session.items[session.currentItemIndex];
  if (!item) {
    throw new Error("No active question");
  }

  const responseKey = `${participantId}:${item.id}`;
  if (session.responses.has(responseKey)) {
    return {
      session: sanitizeSession(session),
      accepted: false
    };
  }

  const submittedAt = Date.now();
  const responseTimeMs = Math.max(submittedAt - session.questionStartedAt, 0);
  if (submittedAt > session.questionEndsAt || session.revealAnswer) {
    throw new Error("Answer window is closed");
  }

  const isCorrect = item.correctOptionId === optionId;
  const remainingTimeSec = Math.max(
    0,
    Math.ceil((session.questionEndsAt - submittedAt) / 1000)
  );
  const awarded = isCorrect ? remainingTimeSec : 0;

  participant.score += awarded;
  participant.streak = isCorrect ? participant.streak + 1 : 0;
  participant.answers.add(item.id);

  session.responses.set(responseKey, {
    itemId: item.id,
    participantId,
    optionId,
    isCorrect,
    responseTimeMs,
    awarded,
    submittedAt
  });

  return {
    accepted: true,
    session: sanitizeSession(session)
  };
}

function getParticipantSnapshot(joinCode, participantId) {
  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }

  const participant = session.participants.get(participantId);
  if (!participant) {
    throw new Error("Participant not found");
  }

  const currentItem = session.items[session.currentItemIndex] ?? null;
  const currentResponse = currentItem
    ? session.responses.get(`${participantId}:${currentItem.id}`)
    : null;

  return {
    participant: {
      id: participant.id,
      displayName: participant.displayName,
      score: participant.score,
      streak: participant.streak
    },
    session: sanitizeSession(session),
    hasAnsweredCurrent: Boolean(currentResponse)
  };
}

function storeCurrentResults(session) {
  const currentItem = session.items[session.currentItemIndex];
  if (!currentItem) {
    return;
  }

  const existingIndex = session.storedResults.findIndex(
    (entry) => entry.itemId === currentItem.id
  );
  const summary = buildResults(session, currentItem.id);
  const nextResult = {
    itemId: currentItem.id,
    prompt: currentItem.prompt,
    correctOptionId: currentItem.correctOptionId,
    counts: summary.counts,
    responses: summary.responses,
    revealedAt: Date.now()
  };

  if (existingIndex >= 0) {
    session.storedResults[existingIndex] = nextResult;
  } else {
    session.storedResults.push(nextResult);
  }
}

function ensureUserAvailable(userKey, currentJoinCode = null) {
  const activeHostJoinCode = activeHostSessions.get(userKey);
  if (activeHostJoinCode && activeHostJoinCode !== currentJoinCode) {
    throw new Error("This user is already hosting another active quiz");
  }

  const activeParticipantJoinCode = activeParticipantSessions.get(userKey);
  if (activeParticipantJoinCode && activeParticipantJoinCode !== currentJoinCode) {
    throw new Error("This user is already participating in another active quiz");
  }
}

function releaseSessionUsers(session) {
  if (session.hostUserKey) {
    activeHostSessions.delete(session.hostUserKey);
  }
  for (const participant of session.participants.values()) {
    activeParticipantSessions.delete(participant.userKey);
  }
}

function advanceToNextItem(session) {
  if (session.currentItemIndex >= session.items.length - 1) {
    session.status = "ended";
    session.revealAnswer = true;
    session.questionStartedAt = null;
    session.questionEndsAt = null;
    releaseSessionUsers(session);
    return;
  }

  session.currentItemIndex += 1;
}

function serializeRuntime() {
  return {
    sessions: [...sessions.entries()].map(([joinCode, session]) => [
      joinCode,
      {
        ...session,
        participants: [...session.participants.entries()].map(([id, participant]) => [
          id,
          { ...participant, answers: [...participant.answers] }
        ]),
        responses: [...session.responses.entries()]
      }
    ]),
    activeParticipantSessions: [...activeParticipantSessions.entries()],
    activeHostSessions: [...activeHostSessions.entries()]
  };
}

function restoreRuntime(runtime) {
  if (!runtime?.sessions) {
    return;
  }

  sessions.clear();
  activeParticipantSessions.clear();
  activeHostSessions.clear();

  for (const [joinCode, serialized] of runtime.sessions) {
    sessions.set(joinCode, {
      ...serialized,
      participants: new Map(
        (serialized.participants ?? []).map(([id, participant]) => [
          id,
          { ...participant, answers: new Set(participant.answers ?? []) }
        ])
      ),
      responses: new Map(serialized.responses ?? [])
    });
  }

  for (const [userKey, joinCode] of runtime.activeParticipantSessions ?? []) {
    activeParticipantSessions.set(userKey, joinCode);
  }
  for (const [userKey, joinCode] of runtime.activeHostSessions ?? []) {
    activeHostSessions.set(userKey, joinCode);
  }
}

function resumeParticipant({ joinCode, participantId, userKey }) {
  const session = getSessionByCode(joinCode);
  if (!session) {
    throw new Error("Session not found");
  }
  const participant = session.participants.get(participantId);
  if (!participant || participant.userKey !== userKey?.trim()) {
    throw new Error("Unable to restore this player session");
  }
  return getParticipantSnapshot(joinCode, participantId);
}

export {
  createSession,
  endSession,
  getParticipantSnapshot,
  getPublicSession,
  joinSession,
  nextQuestion,
  normalizeItems,
  revealQuestion,
  resumeParticipant,
  restoreRuntime,
  serializeRuntime,
  startSession,
  submitAnswer
};
