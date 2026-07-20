"use client";

import { useEffect, useState } from "react";

type ThreadListItem = { id: string; subject: string; from: string; snippet: string };
type Message = { from: string; to: string; subject: string; date: string; body: string };
type Thread = { id: string; messages: Message[] };
type ContextThread = { id: string; subject: string; date: string; source: "recipient" | "keyword" };

function EmailBody({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return <p>{parts.map((part, index) => {
    if (!/^https?:\/\//.test(part)) return part;
    try { const url = new URL(part); return <a href={url.toString()} target="_blank" rel="noreferrer" key={index}>[Link: {url.hostname}]</a>; }
    catch { return part; }
  })}</p>;
}

export default function Home() {
  const [threads, setThreads] = useState<ThreadListItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [mode, setMode] = useState<"reply" | "new">("reply");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [instruction, setInstruction] = useState("Reply positively, say I am interested in the opportunity, and that I would love to connect.");
  const [useStyleExamples, setUseStyleExamples] = useState(false);
  const [usePastContext, setUsePastContext] = useState(false);
  const [contextThreads, setContextThreads] = useState<ContextThread[]>([]);
  const [styleSources, setStyleSources] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [connected, setConnected] = useState(false);

  useEffect(() => { void loadThreads(); }, []);

  async function loadThreads(pageToken?: string) {
    const response = await fetch(`/api/threads${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ""}`);
    if (!response.ok) return;
    const data = await response.json();
    setConnected(true);
    setThreads(current => pageToken ? [...current, ...data.threads] : data.threads);
    setNextPageToken(data.nextPageToken ?? null);
  }

  async function choose(id: string) {
    setMode("reply"); setStatus("Loading thread..."); setDraft(""); setContextThreads([]); setStyleSources([]);
    const response = await fetch(`/api/threads/${id}`); const data = await response.json();
    if (!response.ok) return setStatus(data.error ?? "Could not load thread.");
    setThread(data); setStatus("");
  }

  async function generate() {
    if (mode === "reply" && !thread) return;
    setStatus(usePastContext ? "Finding relevant past conversations..." : "Writing your draft...");
    const payload = mode === "reply"
      ? { threadId: thread!.id, instruction, usePastContext, useStyleExamples }
      : { to, subject, instruction, usePastContext, useStyleExamples };
    const response = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (!response.ok) return setStatus(data.error ?? "Could not generate draft.");
    setDraft(data.text); setContextThreads(data.contextThreads ?? []); setStyleSources(data.styleSources ?? []);
    setStatus("Review the draft, then save it to Gmail when you are happy.");
  }

  async function saveDraft() {
    if ((mode === "reply" && !thread) || !draft.trim()) return;
    setStatus("Saving draft to Gmail...");
    const payload = mode === "reply" ? { threadId: thread!.id, text: draft } : { to, subject, text: draft };
    const response = await fetch("/api/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await response.json();
    setStatus(response.ok ? "Saved as a Gmail draft. Open Gmail to review and send it." : data.error ?? "Could not save draft.");
  }

  const newEmail = () => { setMode("new"); setThread(null); setDraft(""); setContextThreads([]); setStyleSources([]); setStatus(""); };
  const canGenerate = Boolean(instruction.trim()) && (mode === "reply" ? Boolean(thread) : Boolean(to.trim() && subject.trim()));

  if (!connected) return <main className="landing"><p className="eyebrow">THROUGHLINE / PRIVATE BETA</p><h1>Turn intent into a Gmail draft.</h1><p className="lede">Throughline reads the thread you choose and creates a draft - never sends email.</p><a className="button" href="/api/auth/google">Connect Gmail</a><p className="quiet">The app has no send code. Gmail's compose permission is still required to create drafts.</p></main>;

  return <main className="app">
    <header><div><p className="eyebrow">THROUGHLINE</p><h1>Draft, then decide.</h1></div><form action="/api/auth/logout" method="post"><button className="link">Disconnect</button></form></header>
    <div className="workspace">
      <aside>
        <button className="button new" onClick={newEmail}>+ New email</button><h2>Inbox</h2>
        {threads.length === 0 && <p className="quiet">No inbox threads found.</p>}
        {threads.map(item => <button className={`thread ${mode === "reply" && thread?.id === item.id ? "active" : ""}`} onClick={() => void choose(item.id)} key={item.id}><strong>{item.subject}</strong><span>{item.from}</span><small>{item.snippet}</small></button>)}
        {nextPageToken && <button className="more" onClick={() => void loadThreads(nextPageToken)}>Load 25 more</button>}
      </aside>
      <section className="composer">
        {mode === "reply" && !thread ? <div className="empty">Choose an email thread, or start a new email.</div> : <>
          {mode === "reply" && thread ? <div className="conversation"><h2>{thread.messages.at(-1)?.subject}</h2>{thread.messages.map((message, index) => <article key={index}><div><strong>{message.from}</strong><span>{message.date}</span></div><EmailBody text={message.body} /></article>)}</div> : <div className="new-email"><h2>New email</h2><label>To *<input required value={to} onChange={event => setTo(event.target.value)} placeholder="name@example.com" /></label><label>Subject *<input required value={subject} onChange={event => setSubject(event.target.value)} placeholder="What is this about?" /></label></div>}
          <label>Your instruction<textarea value={instruction} onChange={event => setInstruction(event.target.value)} placeholder="Describe what you want to say..." /></label>
          <section className="privacy-controls"><strong>Model context for this draft</strong><p className="quiet">Current thread and your instruction only.</p><button className="link" type="button" onClick={() => setUseStyleExamples(value => !value)} aria-pressed={useStyleExamples}>{useStyleExamples ? "Sent writing examples: approved" : "Allow Sent writing examples"}</button><p className="quiet">Uses up to three Sent emails for style only. Sensitive values are redacted.</p><button className="link" type="button" onClick={() => setUsePastContext(value => !value)} aria-pressed={usePastContext}>{usePastContext ? "Past conversations: approved" : "Allow past conversations"}</button><p className="quiet">Uses up to three recipient threads and two related-topic threads for this draft only. Sensitive values are redacted.</p></section>
          <button className="button" disabled={!canGenerate} onClick={() => void generate()}>Generate {mode === "reply" ? "reply" : "email"}</button>
          {(contextThreads.length > 0 || styleSources.length > 0) && <div className="context-used"><strong>What the model saw</strong>{styleSources.map((subject, index) => <p key={`${subject}-${index}`}>Sent style example: {subject}</p>)}{contextThreads.map(item => <p key={item.id}>{item.source === "recipient" ? "Conversation with recipient" : "Related topic"}: {item.subject} <small>{item.date}</small></p>)}</div>}
          {draft && <label className="draft-label">Review draft<textarea className="draft" value={draft} onChange={event => setDraft(event.target.value)} /><button className="button" onClick={() => void saveDraft()}>Save to Gmail drafts</button></label>}
        </>}
      </section>
    </div>
    {status && <p className="status">{status}</p>}
  </main>;
}
