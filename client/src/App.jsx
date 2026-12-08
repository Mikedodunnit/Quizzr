import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import { api } from "./api";

const socket = io("http://localhost:4000", { autoConnect: true });

const questionTypeTemplates = {
  quiz: {
    label: "Quiz",
    accent: "#2563eb",
    prompt: "New question",
    options: [
      { id: "a", text: "Option 1" },
      { id: "b", text: "Option 2" },
      { id: "c", text: "Option 3" },
      { id: "d", text: "Option 4" }
    ],
    correctOptionId: "a",
    answerMode: "Single select"
  },
  true_false: {
    label: "True / False",
    accent: "#059669",
    prompt: "",
    options: [
      { id: "a", text: "True" },
      { id: "b", text: "False" }
    ],
    correctOptionId: "a",
    answerMode: "Single select"
  },
  poll: {
    label: "Poll",
    accent: "#ef6c32",
    prompt: "New poll question",
    options: [
      { id: "a", text: "Option 1" },
      { id: "b", text: "Option 2" },
      { id: "c", text: "Option 3" },
      { id: "d", text: "Option 4" }
    ],
    correctOptionId: "a",
    answerMode: "Audience choice"
  }
};

function createQuestion(type = "quiz") {
  const template = questionTypeTemplates[type] ?? questionTypeTemplates.quiz;
  return {
    id: `draft_${Math.random().toString(36).slice(2, 7)}`,
    type,
    prompt: template.prompt,
    options: template.options.map((option) => ({ ...option })),
    correctOptionId: template.correctOptionId,
    timeLimitSec: 60,
    points: 1000,
    answerMode: template.answerMode
  };
}

function App() {
  const [view, setView] = useState("landing");
  const [error, setError] = useState("");
  const [authUser, setAuthUser] = useState(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [hostName, setHostName] = useState("Quiz Master");
  const [sessionTitle, setSessionTitle] = useState("Friday Team Trivia");
  const [topicPrompt, setTopicPrompt] = useState("JavaScript basics");
  const [sourceText, setSourceText] = useState("");
  const [aiQuestionCount, setAiQuestionCount] = useState(20);
  const [aiQuestionDurationMinutes, setAiQuestionDurationMinutes] = useState(1);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [playerName, setPlayerName] = useState("Player One");
  const [draftItems, setDraftItems] = useState([createQuestion("quiz")]);
  const [selectedQuestionId, setSelectedQuestionId] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [hostSession, setHostSession] = useState(null);
  const [hostId, setHostId] = useState("");
  const [playerSession, setPlayerSession] = useState(null);
  const [participant, setParticipant] = useState(null);
  const [hasAnsweredCurrent, setHasAnsweredCurrent] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const joinedRoomsRef = useRef(new Set());
  const userKeyRef = useRef("");

  const activeQuestion =
    draftItems.find((item) => item.id === selectedQuestionId) ?? draftItems[0] ?? null;
  const activeItem = playerSession?.currentItem;
  const playerPhase = getPlayerPhase(playerSession, activeItem);
  const playerItem =
    playerSession?.revealAnswer && playerSession?.hostView
      ? {
          ...activeItem,
          correctOptionId: playerSession.hostView.correctOptionId
        }
      : activeItem;

  useEffect(() => {
    const savedUser = window.localStorage.getItem("liveengage_user");
    if (savedUser) {
      setAuthUser(JSON.parse(savedUser));
    }

    let localIdentity = window.localStorage.getItem("liveengage_identity");
    if (!localIdentity) {
      localIdentity = `user_${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem("liveengage_identity", localIdentity);
    }
    userKeyRef.current = localIdentity;
  }, []);

  useEffect(() => {
    if (!selectedQuestionId && draftItems.length) {
      setSelectedQuestionId(draftItems[0].id);
    }
  }, [draftItems, selectedQuestionId]);

  useEffect(() => {
    function handleSessionUpdate(nextSession) {
      if (hostSession && nextSession.joinCode === hostSession.joinCode) {
        setHostSession(nextSession);
      }
      if (playerSession && nextSession.joinCode === playerSession.joinCode) {
        setPlayerSession(nextSession);
        if (
          !nextSession.revealAnswer &&
          nextSession.currentItemIndex !== playerSession.currentItemIndex
        ) {
          setHasAnsweredCurrent(false);
        }
      }
    }

    socket.on("session:update", handleSessionUpdate);
    return () => socket.off("session:update", handleSessionUpdate);
  }, [hostSession, playerSession]);

  useEffect(() => {
    function resumePlayer() {
      const savedPlayer = window.localStorage.getItem("quizzr_active_player");
      if (!savedPlayer) {
        return;
      }
      try {
        const parsed = JSON.parse(savedPlayer);
        socket.emit(
          "player:resume",
          { ...parsed, userKey: userKeyRef.current },
          (result) => {
            if (!result?.ok || !result.snapshot) {
              return;
            }
            setParticipant(result.snapshot.participant);
            setPlayerSession(result.snapshot.session);
            setHasAnsweredCurrent(result.snapshot.hasAnsweredCurrent);
          }
        );
      } catch {
        window.localStorage.removeItem("quizzr_active_player");
      }
    }

    socket.on("connect", resumePlayer);
    if (socket.connected) {
      resumePlayer();
    }
    return () => socket.off("connect", resumePlayer);
  }, []);

  useEffect(() => {
    [hostSession?.joinCode, playerSession?.joinCode]
      .filter(Boolean)
      .forEach((joinCode) => {
        if (joinedRoomsRef.current.has(joinCode)) {
          return;
        }
        socket.emit("room:join", { joinCode });
        joinedRoomsRef.current.add(joinCode);
      });
  }, [hostSession?.joinCode, playerSession?.joinCode]);

  useEffect(() => {
    const hasLiveClock =
      Boolean(hostSession?.currentItem && hostSession?.questionStartedAt && !hostSession?.revealAnswer) ||
      Boolean(playerSession?.currentItem && playerSession?.questionStartedAt && !playerSession?.revealAnswer);

    if (!hasLiveClock) {
      return undefined;
    }

    const timer = window.setInterval(() => {
      setClock(Date.now());
    }, 250);

    return () => window.clearInterval(timer);
  }, [
    hostSession?.currentItemIndex,
    hostSession?.questionStartedAt,
    hostSession?.revealAnswer,
    playerSession?.currentItemIndex,
    playerSession?.questionStartedAt,
    playerSession?.revealAnswer
  ]);

  const playerRank = useMemo(() => {
    if (!participant || !playerSession?.leaderboard) {
      return null;
    }
    return playerSession.leaderboard.findIndex((entry) => entry.id === participant.id) + 1;
  }, [playerSession?.leaderboard, participant]);

  function openAuthModal(mode = "login") {
    setAuthMode(mode);
    setShowAuthModal(true);
  }

  function submitAuth() {
    const user = {
      name: authName.trim() || authEmail.split("@")[0] || "Guest",
      email: authEmail.trim()
    };
    window.localStorage.setItem("liveengage_user", JSON.stringify(user));
    setAuthUser(user);
    if (!hostName || hostName === "Quiz Master") {
      setHostName(user.name);
    }
    if (user.email) {
      userKeyRef.current = user.email.toLowerCase();
      window.localStorage.setItem("liveengage_identity", userKeyRef.current);
    }
    setShowAuthModal(false);
    setAuthName("");
    setAuthEmail("");
  }

  function logout() {
    window.localStorage.removeItem("liveengage_user");
    setAuthUser(null);
  }

  function updateDraftQuestion(questionId, field, value) {
    setDraftItems((current) =>
      current.map((item) => (item.id === questionId ? { ...item, [field]: value } : item))
    );
  }

  function updateDraftOption(questionId, optionId, value) {
    setDraftItems((current) =>
      current.map((item) =>
        item.id === questionId
          ? {
              ...item,
              options: item.options.map((option) =>
                option.id === optionId ? { ...option, text: value } : option
              )
            }
          : item
      )
    );
  }

  function addQuestion(type = "quiz") {
    const nextQuestion = createQuestion(type);
    setDraftItems((current) => [...current, nextQuestion]);
    setSelectedQuestionId(nextQuestion.id);
  }

  function removeQuestion(questionId) {
    setDraftItems((current) => {
      if (current.length <= 1) {
        return current;
      }
      const nextItems = current.filter((item) => item.id !== questionId);
      if (selectedQuestionId === questionId) {
        setSelectedQuestionId(nextItems[0].id);
      }
      return nextItems;
    });
  }

  function duplicateQuestion(questionId) {
    const source = draftItems.find((item) => item.id === questionId);
    if (!source) {
      return;
    }
    const copy = {
      ...source,
      id: `draft_${Math.random().toString(36).slice(2, 7)}`,
      options: source.options.map((option) => ({ ...option }))
    };
    setDraftItems((current) => {
      const index = current.findIndex((item) => item.id === questionId);
      return [...current.slice(0, index + 1), copy, ...current.slice(index + 1)];
    });
    setSelectedQuestionId(copy.id);
  }

  function setQuestionType(questionId, type) {
    const template = questionTypeTemplates[type] ?? questionTypeTemplates.quiz;
    setDraftItems((current) =>
      current.map((item) =>
        item.id === questionId
          ? {
              ...item,
              type,
              options:
                type === item.type
                  ? item.options
                  : template.options.map((option, index) => ({
                      id: option.id,
                      text: item.options[index]?.text || option.text
                    })),
              correctOptionId: template.correctOptionId,
              answerMode: template.answerMode
            }
          : item
      )
    );
  }

  function applyGeneratedQuiz(quiz) {
    const items = quiz.items.map((item) => ({
      ...createQuestion("quiz"),
      ...item,
      type: item.type ?? "quiz",
      answerMode: "Single select"
    }));

    setSessionTitle(quiz.title || sessionTitle);
    setDraftItems(items);
    setSelectedQuestionId(items[0]?.id ?? "");
    setShowAiModal(false);
  }

  async function generateFromTopic() {
    try {
      setError("");
      setIsGenerating(true);
      const quiz = await api.generateTopicQuiz({
        topic: topicPrompt,
        count: aiQuestionCount,
        questionDurationSec: aiQuestionDurationMinutes * 60
      });
      applyGeneratedQuiz(quiz);
    } catch (nextError) {
      setError(nextError.message);
    } finally {
      setIsGenerating(false);
    }
  }

  async function generateFromText() {
    try {
      setError("");
      setIsGenerating(true);
      const quiz = await api.generateTextQuiz({
        title: sessionTitle,
        sourceText,
        count: aiQuestionCount,
        questionDurationSec: aiQuestionDurationMinutes * 60
      });
      applyGeneratedQuiz(quiz);
    } catch (nextError) {
      setError(nextError.message);
    } finally {
      setIsGenerating(false);
    }
  }

  async function createHostSession() {
    try {
      setError("");
      const result = await api.createSession({
        title: sessionTitle,
        hostName,
        items: draftItems,
        userKey: userKeyRef.current
      });
      setHostId(result.hostId);
      setHostSession(result.session);
      setView("host");
    } catch (nextError) {
      setError(nextError.message);
    }
  }

  async function joinAsPlayer() {
    try {
      setError("");
      const result = await api.joinSession(joinCodeInput, playerName, userKeyRef.current);
      setParticipant(result.participant);
      setPlayerSession(result.session);
      window.localStorage.setItem(
        "quizzr_active_player",
        JSON.stringify({ joinCode: result.session.joinCode, participantId: result.participant.id })
      );
      socket.emit("player:resume", {
        joinCode: result.session.joinCode,
        participantId: result.participant.id,
        userKey: userKeyRef.current
      });
      setView("player");
      setHasAnsweredCurrent(false);
    } catch (nextError) {
      setError(nextError.message);
    }
  }

  async function runHostAction(action) {
    if (!hostSession) {
      return;
    }
    try {
      setError("");
      const session = await api.controlSession(hostSession.joinCode, action, hostId);
      setHostSession(session);
    } catch (nextError) {
      setError(nextError.message);
    }
  }

  function submitAnswer(optionId) {
    if (!participant || !playerSession || hasAnsweredCurrent) {
      return;
    }

    socket.emit(
      "response:submit",
      {
        joinCode: playerSession.joinCode,
        participantId: participant.id,
        optionId
      },
      (result) => {
        if (!result?.ok) {
          setError(result?.error || "Unable to submit answer");
          return;
        }
        if (result.accepted) {
          setHasAnsweredCurrent(true);
        }
      }
    );
  }

  const canCreateQuiz = draftItems.every(
    (item) => item.prompt.trim() && item.options.filter((option) => option.text.trim()).length >= 2
  );

  if (view === "host" && hostSession) {
    return (
      <div className="shell">
        <TopNav authUser={authUser} onLogin={() => openAuthModal("login")} onLogout={logout} onCreate={() => setView("create")} onHome={() => setView("landing")} />
        <Header
          title={hostSession.title}
          subtitle="Host console"
          tag={hostSession.joinCode}
          onBack={() => setView("landing")}
        />

        <div className="workspace two-col">
          <section className="panel">
            <div className="session-chip">
              <span>Room PIN</span>
              <strong>{hostSession.joinCode}</strong>
            </div>
            <div className="metrics">
              <Metric label="Status" value={hostSession.status} />
              <Metric label="Questions" value={String(hostSession.itemCount)} />
              <Metric label="Players" value={String(hostSession.participantCount)} />
            </div>
            <div className="controls">
              <button
                onClick={() => runHostAction("start")}
                disabled={
                  hostSession.status === "ended" ||
                  (hostSession.status === "live" && !hostSession.revealAnswer)
                }
              >
                Start
              </button>
              <button className="danger" onClick={() => runHostAction("end")}>
                End
              </button>
            </div>
            {hostSession.hostView ? (
              <QuestionCard
                item={hostSession.hostView}
                revealAnswer={hostSession.revealAnswer}
                countdown={getCountdown(hostSession, clock)}
                isHost
              />
            ) : (
              <EmptyState message="Your room is ready. Start when players have joined." />
            )}
          </section>

          <section className="panel">
            <ResultsPanel session={hostSession} />
            <StoredResultsPanel results={hostSession.storedResults} />
          </section>
        </div>
      </div>
    );
  }

  if (view === "player" && participant) {
    const currentScore =
      playerSession?.leaderboard.find((entry) => entry.id === participant.id)?.score ?? 0;

    return (
      <div className={playerPhase === "waiting" ? "shell" : "shell player-shell"}>
        {playerPhase === "waiting" ? (
          <>
            <TopNav authUser={authUser} onLogin={() => openAuthModal("login")} onLogout={logout} onCreate={() => setView("create")} onHome={() => setView("landing")} />
            <Header
              title={playerSession?.title ?? "Quizzr"}
              subtitle={`Joined as ${participant.displayName}`}
              tag={playerSession?.joinCode}
              onBack={() => setView("landing")}
            />
          </>
        ) : (
          <div className="player-stage-meta">
            <button
              className="ghost small"
              onClick={() => {
                window.localStorage.removeItem("quizzr_active_player");
                setView("landing");
              }}
            >
              Leave
            </button>
            <div className="player-stage-title">
              <strong>{playerSession?.title ?? "Quizzr"}</strong>
              <span>
                {participant.displayName} · PIN {playerSession?.joinCode}
              </span>
            </div>
            <div className="player-stage-score">
              <span>Score</span>
              <strong>{currentScore}</strong>
            </div>
          </div>
        )}

        {playerPhase === "live" ? (
          <section className="player-live-wrap">
            <PlayerLiveStage
              item={playerItem}
              countdown={getCountdown(playerSession, clock)}
              duration={playerSession?.currentItem?.timeLimitSec ?? 0}
              onSelect={submitAnswer}
              answered={hasAnsweredCurrent}
            />
          </section>
        ) : null}

        {playerPhase === "waiting" ? (
          <div className="workspace two-col">
            <section className="panel">
              <div className="score-strip">
                <div>
                  <span>Score</span>
                  <strong>{currentScore}</strong>
                </div>
                <div>
                  <span>Rank</span>
                  <strong>{playerRank || "-"}</strong>
                </div>
                <div>
                  <span>Timer</span>
                  <strong>0s</strong>
                </div>
              </div>
              <EmptyState message="Waiting for the host to start the quiz." />
            </section>
          </div>
        ) : null}

        {playerPhase === "results" ? (
          <div className="player-results-wrap">
            <section className="panel player-results-summary">
              <div className="player-results-card">
                <h2>{playerSession?.status === "ended" ? "Final Leaderboard" : "Round complete"}</h2>
                <p className="hint">
                  {playerSession?.status === "ended"
                    ? "The quiz has ended. Final standings are below."
                    : "Answers are locked in. Leaderboard updated. Next question will start automatically."}
                </p>
                <div className="score-strip">
                  <div>
                    <span>Score</span>
                    <strong>{currentScore}</strong>
                  </div>
                  <div>
                    <span>Rank</span>
                    <strong>{playerRank || "-"}</strong>
                  </div>
                  <div>
                    <span>Players</span>
                    <strong>{playerSession?.participantCount ?? 0}</strong>
                  </div>
                </div>
              </div>
            </section>

            <section className="panel">
              <Leaderboard leaderboard={playerSession?.leaderboard ?? []} activeId={participant.id} />
            </section>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="shell creator-shell">
      <TopNav
        authUser={authUser}
        onLogin={() => openAuthModal("login")}
        onLogout={logout}
        onCreate={() => setView("create")}
        onHome={() => setView("landing")}
      />

      {view === "landing" ? (
        <section className="landing-hero">
          <p className="eyebrow">Realtime quiz platform</p>
          <h1>Create and play live quizzes.</h1>
          <p className="landing-copy">
            Create a room as host or join instantly with a unique PIN. That is the whole entry point.
          </p>
          <div className="landing-actions">
            <button className="primary-pill" onClick={() => setView("create")}>
              Create room
            </button>
            <button className="ghost pill" onClick={() => setView("join")}>
              Join
            </button>
          </div>
          <div className="landing-option-grid">
            <button className="landing-option create" onClick={() => setView("create")}>
              <span>Create room</span>
              <strong>Build and host a quiz room</strong>
              <p>Open the admin creator, add questions manually, or draft them with AI.</p>
            </button>
            <button className="landing-option join" onClick={() => setView("join")}>
              <span>Join</span>
              <strong>Enter with a room PIN</strong>
              <p>Players jump straight into the live session and start together.</p>
            </button>
          </div>
        </section>
      ) : null}

      {view === "join" ? (
        <section className="panel join-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Join room</p>
              <h2>Enter the unique room PIN</h2>
            </div>
          </div>
          <div className="stack narrow">
            <label>
              Your display name
              <input value={playerName} onChange={(event) => setPlayerName(event.target.value)} />
            </label>
            <label>
              Room PIN
              <input
                value={joinCodeInput}
                onChange={(event) => setJoinCodeInput(event.target.value.toUpperCase())}
                placeholder="ABC123"
              />
            </label>
            <button onClick={joinAsPlayer}>Join quiz</button>
          </div>
        </section>
      ) : null}

      {view === "create" ? (
        <>
          <div className="creator-headline">
            <button className="ghost back-link" onClick={() => setView("landing")}>
              Back to home
            </button>
            <Header
              title="Create room"
              subtitle="Choose how you want to build the quiz, then host the room."
              tag="Admin creator"
            />
          </div>

          <section className="creator-quick-tools">
            <div className="panel-header">
              <div>
                <h2>Quick tools to get started</h2>
                <p className="hint">Choose how the admin wants to submit content.</p>
              </div>
            </div>

            <div className="tool-card-grid">
              <QuickToolCard
                theme="orange"
                title="Create content from scratch"
                badge="Manual"
                cta="Create room"
                onClick={() => {
                  setDraftItems([createQuestion("quiz")]);
                  setSelectedQuestionId("");
                }}
              />
              <QuickToolCard
                theme="violet"
                title="Save time with AI-assisted drafting"
                badge="AI assisted"
                cta="Start creating"
                onClick={() => {
                  setShowAiModal(true);
                }}
              />
            </div>
          </section>

          <section className="creator-topbar">
            <div className="creator-title-bar">
              <input
                className="title-input"
                value={sessionTitle}
                onChange={(event) => setSessionTitle(event.target.value)}
                placeholder="Enter quiz title..."
              />
              <input
                className="host-input"
                value={hostName}
                onChange={(event) => setHostName(event.target.value)}
                placeholder="Host name"
              />
            </div>
            <div className="creator-actions">
              <button className="ghost" onClick={() => setShowAiModal(true)}>
                AI generate
              </button>
              <button onClick={createHostSession} disabled={!canCreateQuiz}>
                Create room
              </button>
            </div>
          </section>

          <section className="creator-workspace">
            <aside className="question-rail">
              <div className="question-rail-header">
                <span>{draftItems.length} Questions</span>
              </div>
              <div className="question-thumbnails">
                {draftItems.map((item, index) => (
                  <button
                    key={item.id}
                    className={item.id === activeQuestion?.id ? "thumb-card active" : "thumb-card"}
                    onClick={() => setSelectedQuestionId(item.id)}
                  >
                    <small>{index + 1}</small>
                    <strong>{item.prompt.trim() || "Question"}</strong>
                    <span>{questionTypeTemplates[item.type]?.label ?? "Quiz"}</span>
                  </button>
                ))}
              </div>
              <div className="question-adders">
                <button className="add-primary" onClick={() => addQuestion("quiz")}>
                  + Add
                </button>
                <div className="add-type-grid">
                  <button className="ghost small" onClick={() => addQuestion("quiz")}>
                    Quiz
                  </button>
                  <button className="ghost small" onClick={() => addQuestion("true_false")}>
                    True / False
                  </button>
                  <button className="ghost small" onClick={() => addQuestion("poll")}>
                    Poll
                  </button>
                </div>
              </div>
            </aside>

            <main className="editor-canvas">
              {activeQuestion ? (
                <>
                  <input
                    className="question-input"
                    value={activeQuestion.prompt}
                    onChange={(event) =>
                      updateDraftQuestion(activeQuestion.id, "prompt", event.target.value)
                    }
                    placeholder="Start typing your question"
                  />

                  <div className="media-dropzone">
                    <div className="media-dropzone-inner">
                      <span className="media-plus">+</span>
                      <strong>Find and insert media</strong>
                      <p>Upload file or drag here to upload</p>
                    </div>
                  </div>

                  <div className="answer-grid">
                    {activeQuestion.options.map((option, index) => (
                      <AnswerEditorCard
                        key={option.id}
                        option={option}
                        index={index}
                        isCorrect={activeQuestion.correctOptionId === option.id}
                        onChange={(value) => updateDraftOption(activeQuestion.id, option.id, value)}
                        onMarkCorrect={() =>
                          updateDraftQuestion(activeQuestion.id, "correctOptionId", option.id)
                        }
                      />
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState message="Select or add a question to start editing." />
              )}
            </main>

            <aside className="properties-panel">
              {activeQuestion ? (
                <>
                  <div className="panel-header">
                    <h3>Question properties</h3>
                  </div>
                  <label>
                    Question type
                    <select
                      value={activeQuestion.type}
                      onChange={(event) => setQuestionType(activeQuestion.id, event.target.value)}
                    >
                      <option value="quiz">Quiz</option>
                      <option value="true_false">True / False</option>
                      <option value="poll">Poll</option>
                    </select>
                  </label>
                  <label>
                    Time limit
                    <select
                      value={String(activeQuestion.timeLimitSec)}
                      onChange={(event) =>
                        updateDraftQuestion(activeQuestion.id, "timeLimitSec", Number(event.target.value))
                      }
                    >
                      {[10, 20, 30, 45, 60, 90].map((value) => (
                        <option key={value} value={value}>
                          {value} seconds
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Points
                    <select
                      value={String(activeQuestion.points)}
                      onChange={(event) =>
                        updateDraftQuestion(activeQuestion.id, "points", Number(event.target.value))
                      }
                    >
                      <option value="500">Light</option>
                      <option value="1000">Standard</option>
                      <option value="2000">Double</option>
                    </select>
                  </label>
                  <label>
                    Answer options
                    <select
                      value={activeQuestion.answerMode}
                      onChange={(event) =>
                        updateDraftQuestion(activeQuestion.id, "answerMode", event.target.value)
                      }
                    >
                      <option value="Single select">Single select</option>
                      <option value="Audience choice">Audience choice</option>
                    </select>
                  </label>
                  <div className="properties-actions">
                    <button className="ghost" onClick={() => removeQuestion(activeQuestion.id)}>
                      Delete
                    </button>
                    <button className="ghost" onClick={() => duplicateQuestion(activeQuestion.id)}>
                      Duplicate
                    </button>
                  </div>
                </>
              ) : null}
            </aside>
          </section>
        </>
      ) : null}

      {showAuthModal ? (
        <Modal
          title={authMode === "login" ? "Log in to Quizzr" : "Create your account"}
          onClose={() => setShowAuthModal(false)}
        >
          <div className="stack">
            <label>
              Name
              <input value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="Mikki" />
            </label>
            <label>
              Email
              <input
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
                placeholder="you@example.com"
                type="email"
              />
            </label>
            <div className="modal-actions">
              <button className="ghost" onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}>
                {authMode === "login" ? "Need an account?" : "Already have an account?"}
              </button>
              <button onClick={submitAuth} disabled={!authEmail.trim()}>
                {authMode === "login" ? "Log in" : "Sign up"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {showAiModal ? (
        <Modal title="Generate with AI" onClose={() => setShowAiModal(false)}>
          <div className="stack">
            <div className="form-grid">
              <label>
                Number of questions
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={aiQuestionCount}
                  onChange={(event) =>
                    setAiQuestionCount(
                      Math.min(20, Math.max(1, Number(event.target.value) || 1))
                    )
                  }
                />
              </label>
              <label>
                Duration per question
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={aiQuestionDurationMinutes}
                  onChange={(event) =>
                    setAiQuestionDurationMinutes(
                      Math.min(5, Math.max(1, Number(event.target.value) || 1))
                    )
                  }
                />
                <small className="field-note">Enter minutes between 1 and 5.</small>
              </label>
            </div>
            <label>
              Topic or lesson prompt
              <textarea
                value={topicPrompt}
                onChange={(event) => setTopicPrompt(event.target.value)}
                placeholder="For example: Introduction to JavaScript loops"
              />
            </label>
            <label>
              Or paste source text
              <textarea
                value={sourceText}
                onChange={(event) => setSourceText(event.target.value)}
                placeholder="Paste lesson notes, transcript, or article text"
              />
            </label>
            <div className="modal-actions">
              <button className="ghost" onClick={generateFromText} disabled={isGenerating || !sourceText.trim()}>
                Generate from text
              </button>
              <button onClick={generateFromTopic} disabled={isGenerating}>
                {isGenerating ? "Generating..." : "Generate from topic"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

function Header({ title, subtitle, tag, onBack }) {
  return (
    <div className="hero">
      <div>
        {onBack ? (
          <button className="ghost back" onClick={onBack}>
            Back
          </button>
        ) : null}
        <p className="eyebrow">{tag}</p>
        <h1>{title}</h1>
        <p className="lede">{subtitle}</p>
      </div>
    </div>
  );
}

function TopNav({ authUser, onLogin, onLogout, onCreate, onHome }) {
  return (
    <header className="top-nav">
      <button className="brand-mark" onClick={onHome}>
        Quizzr
      </button>
      <div className="top-nav-links">
        <button className="nav-link">Study tools</button>
        <button className="nav-link">Live sessions</button>
      </div>
      <div className="nav-search">Search quizzes, flashcards, or rooms</div>
      <div className="top-nav-actions">
        <button className="nav-create" onClick={onCreate}>
          + Create room
        </button>
        {authUser ? (
          <div className="auth-chip">
            <span>{authUser.name}</span>
            <button className="login-pill" onClick={onLogout}>
              Log out
            </button>
          </div>
        ) : (
          <button className="login-pill" onClick={onLogin}>
            Log in
          </button>
        )}
      </div>
    </header>
  );
}

function PlayerLiveStage({ item, countdown, duration, onSelect, answered }) {
  const progress = duration > 0 ? Math.max(0, Math.min(100, (countdown / duration) * 100)) : 0;

  return (
    <div className="player-live-stage">
      <div className="player-live-topbar">
        <div className="player-progress-track">
          <div className="player-progress-fill" style={{ width: `${progress}%` }} />
        </div>
        <div className="player-timer-pill">{countdown}s</div>
      </div>

      <div className="player-question-shell">
        <div className="player-media-slot" />
        <div className="player-question-banner">{item?.prompt}</div>
        <div className="player-answer-grid">
          {item?.options.map((option, index) => (
            <button
              key={option.id}
              className={`player-answer player-answer-${index + 1}`}
              onClick={() => onSelect?.(option.id)}
              disabled={answered}
            >
              <span className="player-answer-symbol">{getAnswerSymbol(index)}</span>
              <strong>{option.text}</strong>
            </button>
          ))}
        </div>
        <div className="player-slider-footer">
          <div className="player-slider-bar">
            <div className="player-slider-thumb" style={{ left: `${progress}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}

function getAnswerSymbol(index) {
  return ["▲", "◆", "●", "■"][index] ?? "•";
}

function QuickToolCard({ theme, title, badge, cta, onClick }) {
  return (
    <button className={`tool-card ${theme}`} onClick={onClick}>
      <div className="tool-card-icon">+</div>
      <strong>{title}</strong>
      <div className="tool-card-footer">
        <span>{badge}</span>
        <em>{cta}</em>
      </div>
    </button>
  );
}

function AnswerEditorCard({ option, index, isCorrect, onChange, onMarkCorrect }) {
  const shapes = ["triangle", "diamond", "circle", "square"];
  const shape = shapes[index] ?? "square";

  return (
    <article className={`answer-editor answer-${index + 1}`}>
      <button className="answer-badge" onClick={onMarkCorrect}>
        <span className={`shape ${shape}`} />
      </button>
      <div className="answer-content">
        <input
          value={option.text}
          onChange={(event) => onChange(event.target.value)}
          placeholder={`Add answer ${index + 1}`}
        />
        <small>{isCorrect ? "Marked correct" : "Click icon to mark correct"}</small>
      </div>
    </article>
  );
}

function Modal({ title, children, onClose }) {
  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="modal-header">
          <h3>{title}</h3>
          <button className="ghost small" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Metric({ label, value }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function QuestionCard({ item, revealAnswer, countdown, onSelect, answered, isHost = false }) {
  return (
    <article className="question-card">
      <div className="question-meta">
        <span>{item.type?.toUpperCase?.() ?? "QUIZ"}</span>
        <span>{countdown}s left</span>
      </div>
      <h3>{item.prompt}</h3>
      <div className="options">
        {item.options.map((option) => {
          const isCorrect = revealAnswer && option.id === item.correctOptionId;
          return (
            <button
              key={option.id}
              className={isCorrect ? "option correct" : "option"}
              onClick={() => onSelect?.(option.id)}
              disabled={answered || revealAnswer || isHost}
            >
              <span>{option.id.toUpperCase()}</span>
              <strong>{option.text}</strong>
              {isCorrect ? <em>Correct answer</em> : null}
            </button>
          );
        })}
      </div>
      {answered ? <p className="hint">Answer locked in. Waiting for reveal.</p> : null}
    </article>
  );
}

function ResultsPanel({ session }) {
  if (!session.hostView) {
    return <EmptyState message="Results will populate when answers start coming in." />;
  }

  return (
    <div className="stack">
      <div className="results-panel">
        <h3>Live results</h3>
        <div className="bars">
          {session.hostView.options.map((option) => {
            const count = session.hostView.results.counts[option.id];
            const total = session.hostView.results.responses || 1;
            const width = `${(count / total) * 100}%`;
            return (
              <div key={option.id} className="bar-row">
                <span>{option.text}</span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width }} />
                </div>
                <strong>{count}</strong>
              </div>
            );
          })}
        </div>
      </div>
      <Leaderboard leaderboard={session.leaderboard} />
    </div>
  );
}

function StoredResultsPanel({ results }) {
  if (!results?.length) {
    return null;
  }

  return (
    <div className="results-panel">
      <h3>Stored round results</h3>
      <div className="stored-results-list">
        {results.map((result, index) => (
          <div key={result.itemId} className="stored-result-row">
            <div>
              <strong>
                {index + 1}. {result.prompt}
              </strong>
              <p>{result.responses} live submissions saved</p>
            </div>
            <span>{Object.values(result.counts).join(" / ")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Leaderboard({ leaderboard, activeId }) {
  return (
    <div className="leaderboard">
      <h3>Leaderboard</h3>
      {leaderboard.length ? (
        leaderboard.slice(0, 8).map((entry, index) => (
          <div
            key={entry.id}
            className={entry.id === activeId ? "leader active" : "leader"}
          >
            <span>#{index + 1}</span>
            <span>{entry.displayName}</span>
            <strong>{entry.score}</strong>
          </div>
        ))
      ) : (
        <p className="hint">No scores yet.</p>
      )}
    </div>
  );
}

function EmptyState({ message }) {
  return <div className="empty-state">{message}</div>;
}

function getPlayerPhase(session, activeItem) {
  if (!session) {
    return "waiting";
  }
  if (session.status === "ended" || session.revealAnswer) {
    return "results";
  }
  if (session.status === "live" && activeItem) {
    return "live";
  }
  return "waiting";
}

function getCountdown(session, clock) {
  if (!session?.currentItem || !session?.questionEndsAt || session?.revealAnswer) {
    return 0;
  }

  return Math.max(Math.ceil((session.questionEndsAt - clock) / 1000), 0);
}

export default App;
