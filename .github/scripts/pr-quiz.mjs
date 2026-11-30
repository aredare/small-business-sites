// PR Quiz bot — generates a 5-question system-understanding quiz for a PR (via Claude)
// and grades answers submitted as a "/quiz A B C D A" comment.
// Pass = 5/5. Failure exits 1 (failed action) and sets the "PR Quiz" status to failure.
// The answer key is never posted — only per-question HMACs (salted with the API key).

import fs from 'node:fs';
import crypto from 'node:crypto';

const GH = 'https://api.github.com';
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const apiKey = process.env.ANTHROPIC_API_KEY;
const model = process.env.QUIZ_MODEL || 'claude-sonnet-5';
const eventName = process.env.GITHUB_EVENT_NAME;
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));

const MARKER = '<!-- pr-quiz';
const STATUS_CONTEXT = 'PR Quiz';

function fail(msg) { console.error(msg); process.exit(1); }

async function gh(path, opts = {}) {
  const res = await fetch(GH + path, {
    method: opts.method || 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      accept: opts.accept || 'application/vnd.github+json',
      'content-type': 'application/json'
    },
    body: opts.body
  });
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status}: ${await res.text()}`);
  const ct = res.headers.get('content-type') || '';
  return ct.includes('json') ? res.json() : res.text();
}

function hmac(prNumber, idx, letter) {
  return crypto.createHmac('sha256', apiKey)
    .update(`${prNumber}:${idx}:${letter}`).digest('hex').slice(0, 16);
}

async function setStatus(sha, state, description) {
  await gh(`/repos/${repo}/statuses/${sha}`, {
    method: 'POST',
    body: JSON.stringify({ state, context: STATUS_CONTEXT, description })
  });
}

async function findQuizComment(prNumber) {
  const comments = await gh(`/repos/${repo}/issues/${prNumber}/comments?per_page=100`);
  return comments.find(c => c.body && c.body.startsWith(MARKER));
}

async function generate(prNumber, headSha) {
  if (!apiKey) fail('ANTHROPIC_API_KEY secret is not set on this repository — cannot generate the quiz.');

  const pr = await gh(`/repos/${repo}/pulls/${prNumber}`);
  let diff = await gh(`/repos/${repo}/pulls/${prNumber}`, { accept: 'application/vnd.github.v3.diff' });
  if (typeof diff !== 'string') diff = String(diff);
  if (diff.length > 60000) diff = diff.slice(0, 60000) + '\n...[diff truncated]';
  // The README describes the wider system. The quiz uses it to explain what the PR
  // changes, and draws questions from it only when the PR alone cannot fill five.
  let readme = '(none)';
  try { readme = fs.readFileSync('README.md', 'utf8').slice(0, 8000); } catch {}

  const prompt =
`You are writing a merge-gate quiz for a GitHub pull request. The quiz tests SYSTEM UNDERSTANDING: the person merging must be able to explain, in plain language, how this PR changes the way the system behaves, and why. It does not test knowledge of the code.

Repository README (background on the wider system):
${readme}

PR title: ${pr.title}
PR description:
${(pr.body || '(none)').slice(0, 3000)}

PR diff:
${diff}

Write EXACTLY 5 multiple-choice questions of MEDIUM difficulty.

Primary questions: ask about how THIS PR changes system behavior. Each primary question covers one of these:
- What the system does now that it did not do before, seen from the outside (a user, an operator, or another service).
- How data or control flows differently because of this PR: which part now does what, and in what order.
- Why the change is designed this way: the problem it solves and what would break without it.
- What happens in a specific situation after this PR, such as a failure, a restart, a retry, or an edge case. Use a concrete example with real numbers where it helps.
- How this change affects other parts of the system.

Write as many primary questions as the PR supports, up to 5. Do not stretch a small PR into repetitive or trivial questions.

Fallback questions: only if the PR supports fewer than 5 distinct primary questions, fill the remaining slots with questions about the overall system that the PR touches, using the README. Prefer the parts of the system closest to what the PR changes. Never write a fallback question while a distinct primary question is still available.

Do NOT ask about implementation details:
- No function, class, variable, file, or config-key names, and no line numbers.
- No language syntax, library APIs, or framework mechanics.
- No question whose answer depends on recognising how the code is written.
If a concept matters, describe it in words ("the job that retries failed uploads"), not by its code name.

Write questions and options in the Google developer documentation style:
- Plain words, active voice, present tense. Say who does what.
- One idea per option. Keep options short and parallel in form.
- Define any term that the README or PR description does not already define.
- No idioms, no "simply" or "just".

Calibration:
- Someone who understands the system and this PR well enough to explain it to a new teammate gets 5/5.
- Someone who skimmed the title, or who read the code without understanding its purpose, does not.
- Each question has options A–D with exactly one correct answer and three plausible distractors. Distractors are believable misunderstandings of the system, not obviously wrong statements.
- Vary which letter is correct across questions.

Return exactly 5 items in "questions".`;

  // Structured outputs make the API return JSON that matches this schema, so the
  // script no longer has to fish JSON out of free text.
  const option = { type: 'string' };
  const schema = {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: { q: option, A: option, B: option, C: option, D: option, answer: { type: 'string', enum: ['A', 'B', 'C', 'D'] } },
          required: ['q', 'A', 'B', 'C', 'D', 'answer'],
          additionalProperties: false
        }
      }
    },
    required: ['questions'],
    additionalProperties: false
  };

  // max_tokens leaves room for thinking, which the model runs before writing the quiz.
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      output_config: { format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content: prompt }]
    })
  });
  if (!resp.ok) fail(`Claude API error ${resp.status}: ${await resp.text()}`);
  const data = await resp.json();
  if (data.stop_reason !== 'end_turn') {
    fail(`Quiz generation stopped early (stop_reason=${data.stop_reason}` +
      (data.stop_details ? `, ${JSON.stringify(data.stop_details)}` : '') + '). Retry with /quiz-new.');
  }
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  let quiz;
  try { quiz = JSON.parse(text); } catch (e) { fail('Quiz JSON did not parse: ' + e.message); }
  const qs = quiz.questions;
  if (!Array.isArray(qs) || qs.length !== 5) fail(`Model returned ${qs && qs.length} questions, expected 5.`);
  for (const q of qs) {
    if (!q.q || !q.A || !q.B || !q.C || !q.D || !/^[A-D]$/.test(String(q.answer).trim().toUpperCase())) {
      fail('A question is malformed: ' + JSON.stringify(q));
    }
  }

  const keys = qs.map((q, i) => hmac(prNumber, i, String(q.answer).trim().toUpperCase()));
  let body = `${MARKER} keys=${keys.join(',')} sha=${headSha} -->\n` +
    `## PR quiz — last gate before merge\n\n` +
    `Five questions about how this PR changes the way the system behaves, and why. They test understanding, not the code. **All 5 must be correct** for the \`${STATUS_CONTEXT}\` check to pass.\n\n`;
  qs.forEach((q, i) => {
    body += `**${i + 1}. ${q.q}**\n` +
      `- A) ${q.A}\n- B) ${q.B}\n- C) ${q.C}\n- D) ${q.D}\n\n`;
  });
  body += `---\n**Answer** by commenting: \`/quiz A B C D A\` (your five letters, in order).\n` +
    `Regenerate with \`/quiz-new\`. Pushing new commits resets the gate.\n`;

  const existing = await findQuizComment(prNumber);
  if (existing) {
    await gh(`/repos/${repo}/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
  } else {
    await gh(`/repos/${repo}/issues/${prNumber}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  }
  await setStatus(headSha, 'pending', 'Awaiting quiz answers — comment /quiz <5 letters>');
  console.log(`Quiz posted for PR #${prNumber} @ ${headSha}.`);
}

async function grade() {
  if (!apiKey) fail('ANTHROPIC_API_KEY secret is not set — cannot verify answers.');
  const prNumber = event.issue.number;
  const letters = (event.comment.body.replace(/^\/quiz/i, '').toUpperCase().match(/\b[A-D]\b/g)) || [];
  if (letters.length !== 5) {
    await gh(`/repos/${repo}/issues/${prNumber}/comments`, { method: 'POST', body: JSON.stringify({
      body: `Expected exactly 5 answers A–D, found ${letters.length}. Reply like: \`/quiz A B C D A\`` }) });
    fail(`Bad answer format: ${letters.length} letters.`);
  }
  const pr = await gh(`/repos/${repo}/pulls/${prNumber}`);
  const headSha = pr.head.sha;
  const qc = await findQuizComment(prNumber);
  if (!qc) fail('No quiz found on this PR — comment /quiz-new to generate one.');
  const km = qc.body.match(/keys=([0-9a-f,]+)/);
  if (!km) fail('Quiz comment is missing its answer keys — regenerate with /quiz-new.');
  const keys = km[1].split(',');

  let score = 0;
  letters.forEach((L, i) => { if (hmac(prNumber, i, L) === keys[i]) score++; });
  const pass = score === 5;

  await gh(`/repos/${repo}/issues/${prNumber}/comments`, { method: 'POST', body: JSON.stringify({
    body: pass
      ? `**PR quiz passed — 5/5.** The \`${STATUS_CONTEXT}\` check is green; clear to merge. ✅`
      : `**PR quiz failed — ${score}/5** (100% required). Re-read the PR description and the README, then answer again with \`/quiz <letters>\`, or regenerate with \`/quiz-new\`. ❌`
  })});
  await setStatus(headSha, pass ? 'success' : 'failure',
    pass ? 'Passed 5/5' : `Failed ${score}/5 — 100% required`);
  if (!pass) fail(`Quiz failed: ${score}/5.`);
  console.log('Quiz passed 5/5.');
}

(async () => {
  if (eventName === 'pull_request') {
    await generate(event.pull_request.number, event.pull_request.head.sha);
  } else if (eventName === 'issue_comment') {
    const body = (event.comment.body || '').trim();
    if (!event.issue.pull_request) return;
    if (/^\/quiz-new\b/i.test(body)) {
      const pr = await gh(`/repos/${repo}/pulls/${event.issue.number}`);
      await generate(pr.number, pr.head.sha);
    } else if (/^\/quiz\b/i.test(body)) {
      await grade();
    }
  }
})().catch(e => fail(e.stack || String(e)));
