import { refreshAccessToken, type Session } from "./session";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

async function gmail(session: Session, path: string, init?: RequestInit) {
  const request = (token: string) => fetch(`${GMAIL}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers }, cache: "no-store" });
  const token = session.accessToken;
  let response = await request(token);
  if (response.status === 401) {
    if (session.accessToken === token) await refreshAccessToken(session);
    response = await request(session.accessToken);
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after")) || 1;
    await new Promise(resolve => setTimeout(resolve, Math.min(retryAfter * 1000, 3000)));
    response = await request(session.accessToken);
  }
  if (!response.ok) throw new Error(`Gmail request failed (${response.status}): ${await response.text()}`);
  return response.json();
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type Header = { name: string; value: string };
type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: Header[] };
type GmailMessage = { id: string; threadId: string; payload?: Part; snippet?: string; internalDate?: string };

export function header(headers: Header[] | undefined, name: string) {
  return headers?.find((item) => item.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decode(data?: string) {
  if (!data) return "";
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

export function body(part?: Part): string {
  if (!part) return "";
  if (part.mimeType === "text/plain") return decode(part.body?.data);
  if (part.mimeType === "text/html") return htmlToText(decode(part.body?.data));
  const plain = part.parts?.find((child) => child.mimeType === "text/plain");
  if (plain) return body(plain);
  return part.parts?.map(body).find(Boolean) ?? "";
}

function htmlToText(html: string) {
  return html
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#39;/g, "'").replace(/&quot;/gi, '"');
}

export function cleanEmailText(value: string) {
  return value
    .replace(/\r/g, "")
    .replace(/([^\s])((?:https?:\/\/|www\.)[^\s]+)/g, "$1\n$2")
    .split("\n")
    .map(line => line.replace(/^[ \t]+|[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Removes common high-risk values from text before it is included in a model prompt. */
export function redactSensitiveText(value: string) {
  return value
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, "[CARD NUMBER REDACTED]")
    .replace(/\b\d{3}[ -]?\d{2}[ -]?\d{4}\b/g, "[TAX ID REDACTED]")
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, "[BANK ACCOUNT REDACTED]")
    .replace(/\b\d{6,8}\b/g, "[SENSITIVE NUMBER REDACTED]")
    .split("\n")
    .map(line => /\b(tax return|sin number|social security|bank account|routing number|medical record|health card|password|one-time code|verification code)\b/i.test(line) ? "[SENSITIVE LINE REDACTED]" : line)
    .join("\n");
}

export async function listThreads(session: Session, pageToken?: string) {
  const query = new URLSearchParams({ maxResults: "25", q: "in:inbox" });
  if (pageToken) query.set("pageToken", pageToken);
  const listed = await gmail(session, "/threads?" + query);
  const threads = await mapWithConcurrency(listed.threads ?? [], 3, async ({ id }: { id: string }) => {
    const thread = await gmail(session, `/threads/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`);
    const latest: GmailMessage | undefined = thread.messages?.at(-1);
    return { id, subject: header(latest?.payload?.headers, "Subject") || "(no subject)", from: header(latest?.payload?.headers, "From"), snippet: thread.messages?.at(-1)?.snippet ?? "" };
  });
  return { threads, nextPageToken: listed.nextPageToken as string | undefined };
}

export async function getThread(session: Session, id: string) {
  const thread = await gmail(session, `/threads/${encodeURIComponent(id)}?format=full`);
  return {
    id: thread.id,
    messages: (thread.messages as GmailMessage[]).map((message) => ({
      id: message.id,
      from: header(message.payload?.headers, "From"),
      to: header(message.payload?.headers, "To"),
      replyTo: header(message.payload?.headers, "Reply-To"),
      references: header(message.payload?.headers, "References"),
      subject: header(message.payload?.headers, "Subject"),
      messageId: header(message.payload?.headers, "Message-ID"),
      date: header(message.payload?.headers, "Date"),
      body: cleanEmailText(body(message.payload) || message.snippet || ""),
      isAutomated: isAutomatedMessage(message.payload?.headers)
    }))
  };
}

function isAutomatedMessage(headers: Header[] | undefined) {
  const from = header(headers, "From").toLowerCase();
  const autoSubmitted = header(headers, "Auto-Submitted").toLowerCase();
  const precedence = header(headers, "Precedence").toLowerCase();
  return /no[._ -]?reply|do[._ -]?not[._ -]?reply/.test(from)
    || (autoSubmitted && autoSubmitted !== "no")
    || ["bulk", "list", "junk"].includes(precedence)
    || Boolean(header(headers, "List-Unsubscribe"));
}

const styleWords = (value: string) => new Set(
  (value.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []).filter(word => !new Set(["about", "after", "again", "also", "been", "chance", "email", "from", "have", "into", "just", "like", "please", "reply", "that", "their", "there", "they", "this", "with", "would", "your"]).has(word))
);
type SentCandidate = { subject: string; body: string };
const sentSampleCache = new Map<string, { expiresAt: number; samples: SentCandidate[] }>();

function emailAddress(value: string) {
  return value.match(/<([^>]+)>/)?.[1] ?? value.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] ?? "";
}

/** Retrieves style examples only for the current request; nothing is persisted. */
export async function getSentStyleExamples(session: Session, intent: string) {
  const cached = sentSampleCache.get(session.email);
  let candidates: SentCandidate[];
  if (cached && cached.expiresAt > Date.now()) {
    candidates = cached.samples;
  } else {
    const listed = await gmail(session, "/messages?labelIds=SENT&maxResults=30");
    candidates = await mapWithConcurrency(listed.messages ?? [], 2, async ({ id }: { id: string }) => {
      const message: GmailMessage = await gmail(session, `/messages/${id}?format=full`);
      return { subject: header(message.payload?.headers, "Subject"), body: cleanEmailText(body(message.payload) || message.snippet || "") };
    });
    sentSampleCache.set(session.email, { expiresAt: Date.now() + 10 * 60 * 1000, samples: candidates });
  }
  const intentWords = styleWords(intent);
  return candidates
    .filter((sample: { body: string }) => sample.body.trim().length > 20)
    .map((sample: { subject: string; body: string }, index: number) => {
      const haystack = `${sample.subject} ${sample.body}`.toLowerCase();
      const matches = [...intentWords].filter(word => haystack.includes(word)).length;
      return { ...sample, score: matches * 10 - index / 100 };
    })
    .sort((a: { score: number }, b: { score: number }) => b.score - a.score)
    .slice(0, 3)
    .map((sample: { subject: string; body: string }) => ({ subject: redactSensitiveText(sample.subject), body: redactSensitiveText(sample.body).slice(0, 1800) }));
}

/** Retrieves a few relevant prior threads with one contact only when requested. */
export async function getRelationshipContext(session: Session, contact: string, intent: string, excludeThreadId?: string) {
  const email = emailAddress(contact);
  if (!email) return [];
  const query = new URLSearchParams({ maxResults: "15", q: `{from:${email} to:${email}}` });
  const listed = await gmail(session, "/threads?" + query);
  const threads = await mapWithConcurrency(
    (listed.threads ?? []).filter((item: { id: string }) => item.id !== excludeThreadId),
    2,
    ({ id }: { id: string }) => getThread(session, id)
  );
  const intentWords = styleWords(intent);
  return threads
    .filter(thread => !thread.messages.some(message => message.isAutomated))
    .map((thread, index) => {
      const recent = thread.messages.slice(-3);
      const text = recent.map(message => `From: ${message.from}\n${redactSensitiveText(message.body).slice(0, 900)}`).join("\n\n");
      const matches = [...intentWords].filter(word => `${thread.messages.at(-1)?.subject ?? ""} ${text}`.toLowerCase().includes(word)).length;
      return { id: thread.id, subject: redactSensitiveText(thread.messages.at(-1)?.subject || "(no subject)"), date: thread.messages.at(-1)?.date || "", text: text.slice(0, 2200), score: matches * 10 - index / 100 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ id, subject, date, text }) => ({ id, subject, date, text }));
}

/** A smaller, topic-based supplement to recipient history. Gmail excludes spam by default. */
export async function getKeywordContext(session: Session, queryText: string, excludeThreadIds: string[] = []) {
  const keywords = [...styleWords(queryText)].slice(0, 5);
  if (keywords.length === 0) return [];
  const query = new URLSearchParams({ maxResults: "12", q: keywords.join(" OR ") });
  const listed = await gmail(session, "/threads?" + query);
  const threads = await mapWithConcurrency(
    (listed.threads ?? []).filter((item: { id: string }) => !excludeThreadIds.includes(item.id)),
    2,
    ({ id }: { id: string }) => getThread(session, id)
  );
  return threads
    .filter(thread => !thread.messages.some(message => message.isAutomated))
    .map((thread, index) => {
      const recent = thread.messages.slice(-2);
      const text = recent.map(message => `From: ${message.from}\n${redactSensitiveText(message.body).slice(0, 700)}`).join("\n\n");
      const matches = keywords.filter(word => `${thread.messages.at(-1)?.subject ?? ""} ${text}`.toLowerCase().includes(word)).length;
      return { id: thread.id, subject: redactSensitiveText(thread.messages.at(-1)?.subject || "(no subject)"), date: thread.messages.at(-1)?.date || "", text: text.slice(0, 1400), score: matches * 10 - index / 50 };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ id, subject, date, text }) => ({ id, subject, date, text }));
}

export async function getAttentionActions(session: Session) {
  const listed = await gmail(session, "/threads?maxResults=12&q=" + encodeURIComponent("in:inbox"));
  const threads = await mapWithConcurrency(listed.threads ?? [], 2, ({ id }: { id: string }) => getThread(session, id));
  return threads.flatMap(thread => {
    const latest = thread.messages.at(-1);
    const incoming = [...thread.messages].reverse().find(message => !message.from.toLowerCase().includes(session.email.toLowerCase()));
    if (!latest || !incoming || incoming.isAutomated) return [];
    const text = `${latest.subject} ${latest.body}`.toLowerCase();
    let action = "Draft a thoughtful reply";
    let instruction = "Reply clearly and professionally. Address the sender's request directly.";
    let priority = "Reply";
    if (/interview|availability|schedule|calendar|meet|call/.test(text)) { action = "Share availability"; instruction = "Reply positively and propose or request availability for a call or meeting."; priority = "Schedule"; }
    else if (/follow.?up|checking in|circling back/.test(text)) { action = "Write a follow-up"; instruction = "Acknowledge the follow-up and provide a concise status or next step."; priority = "Follow up"; }
    else if (/update|status|progress|deadline/.test(text)) { action = "Prepare an update"; instruction = "Reply with a concise progress update, next step, and any relevant timing."; priority = "Update"; }
    else if (/\?/.test(latest.body)) { action = "Answer their question"; instruction = "Answer the sender's question directly and concisely."; priority = "Question"; }
    return [{ id: thread.id, subject: latest.subject || "(no subject)", from: incoming.from, action, instruction, priority, snippet: latest.body.slice(0, 180) }];
  }).slice(0, 8);
}

const cleanHeader = (value: string) => value.replace(/[\r\n]/g, " ");

export async function createDraft(session: Session, input: { threadId?: string; to: string; subject: string; text: string; inReplyTo?: string; references?: string }) {
  const lines = [
    `To: ${cleanHeader(input.to)}`,
    `Subject: ${cleanHeader(input.threadId && !input.subject.toLowerCase().startsWith("re:") ? `Re: ${input.subject}` : input.subject)}`,
    input.inReplyTo ? `In-Reply-To: ${cleanHeader(input.inReplyTo)}` : "",
    input.references ? `References: ${cleanHeader(input.references)}` : "",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    input.text.replace(/\r?\n/g, "\r\n")
  ].filter(Boolean).join("\r\n");
  const raw = Buffer.from(lines).toString("base64url");
  return gmail(session, "/drafts", { method: "POST", body: JSON.stringify({ message: { ...(input.threadId ? { threadId: input.threadId } : {}), raw } }) });
}
