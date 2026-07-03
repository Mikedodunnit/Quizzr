const API_URL = "http://localhost:4000/api";

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers ?? {})
    }
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Request failed");
  }
  return payload;
}

export const api = {
  createSession: (body) =>
    request("/sessions", {
      method: "POST",
      body: JSON.stringify(body)
    }),
  joinSession: (joinCode, displayName, userKey) =>
    request(`/sessions/${joinCode}/join`, {
      method: "POST",
      body: JSON.stringify({ displayName, userKey })
    }),
  controlSession: (joinCode, action, hostId) =>
    request(`/sessions/${joinCode}/control/${action}`, {
      method: "POST",
      body: JSON.stringify({ hostId })
    }),
  generateTopicQuiz: (body) =>
    request("/quiz/generate/topic", {
      method: "POST",
      body: JSON.stringify(body)
    }),
  generateTextQuiz: (body) =>
    request("/quiz/generate/text", {
      method: "POST",
      body: JSON.stringify(body)
    })
};
