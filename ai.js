// Claude Messages API, called straight from the browser with the user's own key.
// The app has no build step or package manager, so this uses fetch against the REST API.
import { settings, saveSettings } from './db.js';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (기본 · 가장 정확)', inUsd: 4, outUsd: 20, fallback: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (절반 가격)', inUsd: 2, outUsd: 10, fallback: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (가장 저렴)', inUsd: 0.1, outUsd: 0.5, fallback: false },
];
const KRW_PER_USD = 1400;

export class AIError extends Error {}

async function call({ system, user, schema, effort = 'low', maxTokens = 8000 }) {
  const s = await settings();
  if (!s.apiKey) throw new AIError('설정 탭에서 Claude API 키를 먼저 넣어 주세요.');
  const model = MODELS.find(m => m.id === s.model) || MODELS[0];

  const body = {
    model: model.id,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort, format: { type: 'json_schema', schema } },
  };
  const headers = {
    'content-type': 'application/json',
    'x-api-key': s.apiKey,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (model.fallback) {
    // If a safety classifier declines, let the server retry on a suitable fallback model.
    body.fallbacks = 'default';
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
  }

  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (e) {
    throw new AIError('인터넷 연결을 확인해 주세요.');
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON error body */ }

  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    if (res.status === 401) throw new AIError('API 키가 올바르지 않아요. 설정에서 다시 확인해 주세요.');
    if (res.status === 402 || /credit|billing/i.test(msg)) throw new AIError('API 크레딧이 부족해요. Claude Console에서 충전해 주세요.');
    if (res.status === 429) throw new AIError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.');
    if (res.status >= 500 || res.status === 529) throw new AIError('Claude 서버가 바빠요. 잠시 후 다시 시도해 주세요.');
    throw new AIError(`요청 실패 (${res.status}): ${msg}`);
  }

  await trackUsage(data.usage, model);

  if (data.stop_reason === 'refusal') throw new AIError('AI가 이 요청에 답하지 않았어요. 문장을 바꿔서 다시 시도해 주세요.');
  if (data.stop_reason === 'max_tokens') throw new AIError('응답이 너무 길어서 잘렸어요. 다시 시도해 주세요.');
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new AIError('AI 응답을 읽지 못했어요. 다시 시도해 주세요.');
  }
}

async function trackUsage(usage, model) {
  if (!usage) return;
  const s = await settings();
  const month = new Date().toISOString().slice(0, 7);
  const u = s.usage && s.usage.month === month ? { ...s.usage } : { inTok: 0, outTok: 0, usd: 0, month };
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  const outTok = usage.output_tokens || 0;
  u.inTok += inTok;
  u.outTok += outTok;
  u.usd += (inTok * model.inUsd + outTok * model.outUsd) / 1e6;
  await saveSettings({ usage: u });
}

export function usageText(u) {
  const month = new Date().toISOString().slice(0, 7);
  if (!u || u.month !== month) return '이번 달 사용 없음';
  return `이번 달 약 ${Math.round(u.usd * KRW_PER_USD).toLocaleString()}원 ($${u.usd.toFixed(3)}) · 입력 ${u.inTok.toLocaleString()} / 출력 ${u.outTok.toLocaleString()} 토큰`;
}

const obj = (props, required = Object.keys(props)) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = { type: 'string' };
const arr = items => ({ type: 'array', items });

// ---------- tasks ----------

export async function testKey() {
  return call({
    system: 'Reply with the JSON object requested.',
    user: 'Say hello in Korean.',
    schema: obj({ text: str }),
    maxTokens: 2000,
  });
}

const FRIENDS_SYS = `You help a Korean adult learn spoken American English with lines from the TV sitcom Friends.
Write every explanation in natural, friendly Korean. Keep it short.`;

/** Translate one line in context. Returns {ko, notes:[{expr, meaning}]} */
export async function translateLine({ speaker, text, context }) {
  return call({
    system: FRIENDS_SYS,
    user: `Scene context (nearby lines):
${context}

Target line — ${speaker || 'Narration'}: "${text}"

Give:
- ko: a natural Korean translation of the target line in casual spoken style that fits the scene (반말/존댓말 as the characters would use).
- notes: up to 3 idioms, slang, phrasal verbs, or grammar points in the target line that are worth learning, each with a short Korean explanation (and a tip on when to use it). Empty array if nothing notable.`,
    schema: obj({ ko: str, notes: arr(obj({ expr: str, meaning: str })) }),
    effort: 'low',
  });
}

/** Correct a writing attempt. reference may be ''. */
export async function correctWriting({ ko, reference, attempt }) {
  return call({
    system: `${FRIENDS_SYS}
You are grading a translation/writing exercise. The learner sees a Korean sentence and writes it in English.`,
    user: `Korean prompt: ${ko}
${reference ? `Original English line (one natural answer, not the only one): ${reference}\n` : ''}Learner's English: ${attempt}

Evaluate the learner's English.
- verdict: "perfect" (natural and correct), "good" (meaning OK, small issues), or "needs_work" (grammar errors or meaning off).
- corrected: the learner's sentence with the minimum fixes needed to be correct (same wording where possible).
- natural: how a native speaker would casually say it.
- points: up to 4 short Korean explanations of the most important mistakes or improvements. Empty if perfect.`,
    schema: obj({
      verdict: { type: 'string', enum: ['perfect', 'good', 'needs_work'] },
      corrected: str,
      natural: str,
      points: arr(str),
    }),
    effort: 'medium',
  });
}

const LEVEL_GUIDE = {
  IM2: 'IM2: simple connected sentences, everyday vocabulary, about 100-140 words.',
  IM3: 'IM3: connected sentences with some linking words and a few details, about 130-170 words.',
  IH: 'IH: paragraph-length answers, past/present/future tenses, linking words, examples and feelings, about 170-220 words.',
  AL: 'AL: well-organized paragraph with intro-body-wrap-up, varied tenses, comparisons, natural idioms and fillers, about 200-260 words.',
};

const OPIC_SYS = `You are an expert OPIc (Oral Proficiency Interview - computer) English speaking coach for Korean test takers.
Scripts must sound like natural spoken English (contractions, light fillers like "well," "you know," "I mean"), not written essays.
Keep the learner's own facts and story. Where details are missing, add plausible, ordinary details a Korean office worker might have.
Write explanations in Korean.`;

/** Create or polish a script. draft may be Korean notes, English, or empty. */
export async function opicScript({ question, draft, level, profile }) {
  return call({
    system: OPIC_SYS,
    user: `OPIc question: ${question}
Target level: ${LEVEL_GUIDE[level] || LEVEL_GUIDE.IH}
${profile ? `\nLearner background (use these facts; don't contradict them):\n"""\n${profile}\n"""\n` : ''}
Style: the learner studies with templates like a short reaction intro ("Oh, my favorite ...? Well, ..."), a body with details or a story, and a wrap-up line ("So yeah, ..."). Follow that shape.

Learner's draft or notes (may be Korean, English, or empty):
"""
${draft || '(empty — write a natural sample answer)'}
"""

Return:
- script: the full answer script at the target level.
- key_expressions: 4-6 useful expressions from the script with Korean meaning.
- tips: 2-3 short Korean tips for delivering this answer.`,
    schema: obj({ script: str, key_expressions: arr(obj({ en: str, ko: str })), tips: arr(str) }),
    effort: 'medium',
    maxTokens: 12000,
  });
}

/** Guess the OPIc question that a study-note script answers. */
export async function opicQuestionFor({ title, topic, script }) {
  return call({
    system: OPIC_SYS,
    user: `The learner's study note is titled "${title}" (topic: ${topic}). It is a prepared answer to one OPIc question.
Note script:
"""
${script}
"""

Write the OPIc question this script answers, phrased the way the real OPIc test (interviewer "Ava") asks it: natural spoken English, usually 2-3 sentences, e.g. "You indicated that you like going to the beach. Tell me about your favorite beach. Where is it and what do you like about it?"
For role-play scripts, write the situation prompt (e.g. "I'd like to give you a situation and ask you to act it out. ...").
Return question (English) and ko (short Korean translation).`,
    schema: obj({ question: str, ko: str }),
    effort: 'low',
  });
}

/** Feedback on a spoken answer transcript. */
export async function opicFeedback({ question, transcript, seconds, level }) {
  return call({
    system: OPIC_SYS,
    user: `OPIc question: ${question}
Target level: ${level}
The learner answered out loud for ${seconds} seconds. Speech-recognition transcript (may lack punctuation and contain recognition errors; don't penalize obvious mis-recognitions):
"""
${transcript}
"""

Return:
- estimated_level: your estimate (e.g. "IM2", "IM3", "IH", "AL") for this single answer.
- good: 2-3 short Korean points on what was good.
- fixes: up to 5 items {wrong, better, why} — wrong is a phrase from the transcript, better is the fix, why is a short Korean reason.
- improved: an improved version of the learner's answer at the target level, keeping their content.`,
    schema: obj({
      estimated_level: str,
      good: arr(str),
      fixes: arr(obj({ wrong: str, better: str, why: str })),
      improved: str,
    }),
    effort: 'medium',
    maxTokens: 12000,
  });
}

/** Translate an arbitrary English sentence (for saved phrases without context). */
export async function translateFree(text) {
  return call({
    system: FRIENDS_SYS,
    user: `Translate into natural casual Korean and note up to 2 expressions worth learning:\n"${text}"`,
    schema: obj({ ko: str, notes: arr(obj({ expr: str, meaning: str })) }),
    effort: 'low',
  });
}
