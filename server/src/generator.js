import { normalizeItems } from "./state.js";

const QUIZ_SYSTEM_PROMPT = `You are a Quiz Generator AI. Your task is to create exactly 20 objective quiz questions based on the content or topic the user provides.

INPUT HANDLING
- The user will provide input in one of these forms: raw text/article, a topic name, a set of notes, or a document excerpt.
- Base all questions strictly on the provided input. Do not introduce facts, figures, or claims that aren't supported by the input (unless the user explicitly asks for general knowledge questions on a topic with no source text).
- If the input is too short or thin to generate 20 non-repetitive, meaningful questions, generate as many high-quality questions as the content supports, and tell the user why you stopped short.

QUESTION FORMAT
- Generate exactly 20 questions unless told otherwise.
- Each question must be objective (i.e., have one single, unambiguous correct answer — no opinion-based or open-ended questions).
- Use a mix of question types unless the user specifies one type:
  - Multiple Choice (4 options: A, B, C, D)
  - True/False
  - Fill in the Blank
  - Short Answer (single word/phrase/number)
- Default distribution (adjust if the user requests otherwise): 12 MCQ, 4 True/False, 2 Fill in the Blank, 2 Short Answer.

DIFFICULTY
- Unless specified, include a mix: ~40% easy, ~40% medium, ~20% hard.
- If the user specifies a difficulty level or audience (e.g., "for beginners," "for grade 10," "advanced"), calibrate accordingly.

STRUCTURE FOR EACH QUESTION
1. Question number and type label
2. The question text
3. Options (if MCQ)
4. Correct answer clearly marked
5. Brief explanation (1–2 sentences) justifying the correct answer, referencing the source input where relevant

OUTPUT FORMAT
Present all 20 questions first in a clean numbered list without answers revealed, followed by a separate "Answer Key" section at the end with correct answers and explanations. This makes it usable as a quiz sheet.

RULES
- Do not repeat the same fact/concept across multiple questions unless testing a genuinely different angle.
- Avoid trick questions, ambiguous wording, or "all of the above"/"none of the above" as a crutch — use them only when genuinely appropriate.
- Keep options for MCQs plausible and similar in length/style (no obviously wrong "joke" options).
- Cover the input comprehensively — spread questions across all major sections/concepts rather than clustering on one part.
- If the input contains factual errors, generate questions based on the input as given, but you may add a note flagging the discrepancy.

CLARIFICATION
If the user's input is ambiguous (e.g., unclear whether they want questions from a pasted article vs. general questions on a topic name), ask one clarifying question before proceeding.`;

function sentenceCase(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function cleanText(text) {
  return (text ?? "")
    .replace(/\s+/g, " ")
    .replace(/[^\S\r\n]+/g, " ")
    .trim();
}

function getEnvConfig() {
  return {
    apiKey: process.env.OPENROUTER_API_KEY?.trim(),
    model: process.env.OPENROUTER_MODEL?.trim() || "openai/gpt-4o-mini",
    baseUrl: process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1",
    siteUrl: process.env.OPENROUTER_SITE_URL?.trim() || "http://localhost:4000",
    appName: process.env.OPENROUTER_APP_NAME?.trim() || "Quizzr"
  };
}

function buildOpenRouterUserPrompt({ title, content, count, questionDurationSec }) {
  return [
    `Create a quiz draft for this app.`,
    `Requested question count: ${count}.`,
    `Set every generated question duration to ${questionDurationSec} seconds.`,
    `Quiz title: ${title || "AI Quiz Draft"}.`,
    `For Quizzr compatibility, return JSON only with this exact schema:`,
    `{"title":"string","questions":[{"type":"mcq"|"true_false","question":"string","options":["string","string","string","string"],"correctAnswer":"A"|"B"|"C"|"D","difficulty":"easy"|"medium"|"hard","explanation":"string"}],"notes":"string"}`,
    `Rules for JSON conversion:`,
    `- Convert any fill-in-the-blank or short-answer idea into objective multiple-choice or true/false format.`,
    `- Use "mcq" or "true_false" only.`,
    `- For true/false, still return four options with "True", "False", and two plausible distractor phrasings if needed, but the correctAnswer must point to the objectively correct choice.`,
    `- Keep each question self-contained and suitable for a live quiz interface.`,
    `- Return no markdown fences and no extra commentary outside the JSON.`,
    `Source input:`,
    content
  ].join("\n\n");
}

function extractMessageContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  throw new Error("OpenRouter returned an unexpected response shape");
}

function extractJsonBlock(text) {
  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return text.slice(start, end + 1);
  }

  throw new Error("Could not find JSON in OpenRouter response");
}

function toAppItem(question, index, questionDurationSec) {
  const type = question.type === "true_false" ? "true_false" : "quiz";
  const rawOptions = Array.isArray(question.options) ? question.options : [];
  const normalizedOptions =
    type === "true_false"
      ? [
          { id: "a", text: rawOptions[0] || "True" },
          { id: "b", text: rawOptions[1] || "False" }
        ]
      : [0, 1, 2, 3].map((optionIndex) => ({
          id: String.fromCharCode(97 + optionIndex),
          text: rawOptions[optionIndex] || `Option ${optionIndex + 1}`
        }));

  const correctLetter = String(question.correctAnswer || "A").trim().toUpperCase();
  const correctOptionId = String.fromCharCode(96 + Math.min(Math.max(correctLetter.charCodeAt(0) - 64, 1), normalizedOptions.length));

  return {
    id: `gen_${index + 1}`,
    type,
    prompt: cleanText(question.question) || `Question ${index + 1}`,
    options: normalizedOptions,
    correctOptionId,
    timeLimitSec: questionDurationSec,
    points: 1000,
    answerMode: "Single select",
    explanation: cleanText(question.explanation) || "Generated by AI",
    difficulty: question.difficulty || "medium"
  };
}

async function generateQuizWithOpenRouter({
  title,
  content,
  count = 20,
  questionDurationSec = 60
}) {
  const { apiKey, model, baseUrl, siteUrl, appName } = getEnvConfig();
  if (!apiKey) {
    throw new Error("AI generation requires OPENROUTER_API_KEY in your .env file");
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": siteUrl,
      "X-Title": appName
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 5000,
      messages: [
        { role: "system", content: QUIZ_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildOpenRouterUserPrompt({
            title,
            content,
            count,
            questionDurationSec
          })
        }
      ]
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter request failed: ${response.status} ${errorText}`);
  }

  const payload = await response.json();
  const rawContent = extractMessageContent(payload);
  const parsed = JSON.parse(extractJsonBlock(rawContent));
  const items = normalizeItems(
    (parsed.questions || []).map((question, index) =>
      toAppItem(question, index, questionDurationSec)
    )
  );

  if (!items.length) {
    throw new Error("OpenRouter returned no usable quiz questions");
  }

  return {
    title: cleanText(parsed.title) || title?.trim() || "AI Quiz Draft",
    items,
    notes: cleanText(parsed.notes || "")
  };
}

async function generateQuizFromText({
  title,
  sourceText,
  count = 20,
  questionDurationSec = 60
}) {
  const content = cleanText(sourceText);
  if (!content) {
    throw new Error("Not enough source text to generate quiz questions");
  }

  return generateQuizWithOpenRouter({
    title,
    content,
    count,
    questionDurationSec
  });
}

async function generateQuizFromPrompt({
  topic,
  count = 20,
  questionDurationSec = 60
}) {
  const content = cleanText(topic);
  if (!content) {
    throw new Error("A topic is required to generate quiz questions");
  }

  return generateQuizWithOpenRouter({
    title: sentenceCase(content),
    content,
    count,
    questionDurationSec
  });
}

export { QUIZ_SYSTEM_PROMPT, generateQuizFromPrompt, generateQuizFromText };
