"use client";

import { useEffect, useRef, useState } from "react";

type ThreadListItem = { id: string; subject: string; from: string; snippet: string };
type Message = { from: string; to: string; subject: string; date: string; body: string };
type Thread = { id: string; messages: Message[] };
type ContextThread = { id: string; subject: string; date: string; source: "recipient" | "keyword" };
type AttentionAction = { id: string; subject: string; from: string; action: string; instruction: string; priority: string; snippet: string };
const FEEDBACK_KEY = "throughline-approved-edits";

function approvedEdits() {
  try { return (JSON.parse(localStorage.getItem(FEEDBACK_KEY) ?? "[]") as { edited: string }[]).map(item => item.edited).filter(Boolean).slice(-3); }
  catch { return []; }
}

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
  const [actions, setActions] = useState<AttentionAction[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [mode, setMode] = useState<"reply" | "new">("reply");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [instruction, setInstruction] = useState("Write an appropriate, concise reply that directly addresses the sender's message.");
  const [useStyleExamples, setUseStyleExamples] = useState(false);
  const [usePastContext, setUsePastContext] = useState(false);
  const [contextThreads, setContextThreads] = useState<ContextThread[]>([]);
  const [styleSources, setStyleSources] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [originalDraft, setOriginalDraft] = useState("");
  const [editSaved, setEditSaved] = useState(false);
  const [status, setStatus] = useState("");
  const [connected, setConnected] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [autoDraft, setAutoDraft] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const generationId = useRef(0);
  const generatedRef = useRef("");

  useEffect(() => { void loadThreads(); void loadActions(); }, []);
  useEffect(() => { if (autoDraft && thread) { setAutoDraft(false); void generate(true); } }, [autoDraft, thread]);

  async function loadActions() {
    const response = await fetch("/api/actions");
    if (!response.ok) return;
    setActions(await response.json());
  }

  async function loadThreads(pageToken?: string) {
    const response = await fetch(`/api/threads${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ""}`);
    if (!response.ok) return;
    const data = await response.json();
    setConnected(true);
    setThreads(current => pageToken ? [...current, ...data.threads] : data.threads);
    setNextPageToken(data.nextPageToken ?? null);
  }

  async function choose(id: string) {
    generationId.current++; setMode("reply"); setStatus("Loading thread..."); setDraft(""); setContextThreads([]); setStyleSources([]);
    const response = await fetch(`/api/threads/${id}`); const data = await response.json();
    if (!response.ok) return setStatus(data.error ?? "Could not load thread.");
    setThread(data); setStatus("");
  }

  async function openAction(action: AttentionAction) {
    setInstruction(action.instruction);
    await choose(action.id);
    setAutoDraft(true);
  }

  async function generate(quick = false) {
    if (mode === "reply" && !thread) return;
    const id = ++generationId.current; const controller = new AbortController(); abortRef.current = controller;
    setIsGenerating(true); setDraft(""); setOriginalDraft(""); setEditSaved(false); generatedRef.current = ""; setContextThreads([]); setStyleSources([]); setStatus(quick ? "Writing a quick draft..." : "Gathering approved context...");
    const payload = mode === "reply"
      ? { threadId: thread!.id, instruction, usePastContext: quick ? false : usePastContext, useStyleExamples: quick ? false : useStyleExamples, learnedExamples: approvedEdits() }
      : { to, subject, instruction, usePastContext: quick ? false : usePastContext, useStyleExamples: quick ? false : useStyleExamples, learnedExamples: approvedEdits() };
    try {
      const response = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
      if (!response.ok || !response.body) { const data = await response.json(); throw new Error(data.error ?? "Could not generate draft."); }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n"); buffer = events.pop() ?? "";
        for (const event of events) {
          const type = event.match(/event: (.+)/)?.[1]; const dataLine = event.match(/data: (.+)/)?.[1]; if (!dataLine) continue;
          const data = JSON.parse(dataLine); if (id !== generationId.current) continue;
          if (type === "token") { generatedRef.current += data.text; setDraft(current => current + data.text); setStatus("Writing draft..."); }
          if (type === "replace") { generatedRef.current = data.text; setDraft(data.text); setStatus(data.repaired ? "Draft repaired for quality issues." : "Draft formatted."); }
          if (type === "done") { setOriginalDraft(generatedRef.current); setContextThreads(data.contextThreads ?? []); setStyleSources(data.styleSources ?? []); setStatus("Review the draft, then save it to Gmail when you are happy."); }
          if (type === "error") throw new Error(data.error);
        }
      }
    } catch (error) { if (id === generationId.current && (error as Error).name !== "AbortError") setStatus(error instanceof Error ? error.message : "Could not generate draft."); }
    finally { if (id === generationId.current) { setIsGenerating(false); abortRef.current = null; } }
  }

  async function saveDraft() {
    if ((mode === "reply" && !thread) || !draft.trim()) return;
    setStatus("Saving draft to Gmail...");
    const payload = mode === "reply" ? { threadId: thread!.id, text: draft } : { to, subject, text: draft };
    const response = await fetch("/api/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await response.json();
    setStatus(response.ok ? "Saved as a Gmail draft. Open Gmail to review and send it." : data.error ?? "Could not save draft.");
  }

  function saveEditFeedback() {
    if (!originalDraft || draft.trim() === originalDraft.trim()) return;
    try {
      const current = JSON.parse(localStorage.getItem(FEEDBACK_KEY) ?? "[]") as { original: string; edited: string; createdAt: string }[];
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify([...current.slice(-9), { original: originalDraft, edited: draft, createdAt: new Date().toISOString() }]));
      setEditSaved(true); setStatus("Saved locally as an approved writing example for future drafts.");
    } catch { setStatus("Could not save this writing example locally."); }
  }

  const newEmail = () => { generationId.current++; setAutoDraft(false); setMode("new"); setThread(null); setDraft(""); setContextThreads([]); setStyleSources([]); setStatus(""); };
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
        {mode === "reply" && !thread ? <div className="action-queue"><div className="action-heading"><div><p className="eyebrow">YOUR QUEUE</p><h2>Needs attention</h2></div><button className="link" onClick={() => void loadActions()}>Refresh</button></div>{actions.length === 0 ? <div className="empty">Nothing urgent in your current inbox.</div> : actions.map(action => <article className="action-card" key={action.id}><div className="action-meta"><span>{action.priority}</span><small>{action.from}</small></div><h3>{action.subject}</h3><p>{action.snippet}</p><button className="link" onClick={() => void openAction(action)}>{action.action} →</button></article>)}</div> : <>
          {mode === "reply" && thread ? <div className="conversation"><h2>{thread.messages.at(-1)?.subject}</h2>{thread.messages.map((message, index) => <article key={index}><div><strong>{message.from}</strong><span>{message.date}</span></div><EmailBody text={message.body} /></article>)}</div> : <div className="new-email"><h2>New email</h2><label>To *<input required value={to} onChange={event => setTo(event.target.value)} placeholder="name@example.com" /></label><label>Subject *<input required value={subject} onChange={event => setSubject(event.target.value)} placeholder="What is this about?" /></label></div>}
          <label>Your instruction<textarea value={instruction} onChange={event => setInstruction(event.target.value)} placeholder="Describe what you want to say..." /></label>
          <details className="privacy-controls"><summary>Optional context and privacy controls</summary><p className="quiet">Current thread and your instruction only by default.</p><button className="link" type="button" onClick={() => setUseStyleExamples(value => !value)} aria-pressed={useStyleExamples}>{useStyleExamples ? "Sent writing examples: approved" : "Allow Sent writing examples"}</button><p className="quiet">Uses up to three Sent emails for style only. Sensitive values are redacted.</p><button className="link" type="button" onClick={() => setUsePastContext(value => !value)} aria-pressed={usePastContext}>{usePastContext ? "Past conversations: approved" : "Allow past conversations"}</button><p className="quiet">Uses up to three recipient threads and two related-topic threads for this draft only. Sensitive values are redacted.</p></details>
          <div className="generate-actions"><button className="button" disabled={!canGenerate || isGenerating} onClick={() => void generate(true)}>Draft reply</button><button className="more" disabled={!canGenerate || isGenerating} onClick={() => void generate(false)}>Refine</button>{isGenerating && <button className="link" type="button" onClick={() => abortRef.current?.abort()}>Cancel</button>}</div>
          {(contextThreads.length > 0 || styleSources.length > 0) && <div className="context-used"><strong>What the model saw</strong>{styleSources.map((subject, index) => <p key={`${subject}-${index}`}>Sent style example: {subject}</p>)}{contextThreads.map(item => <p key={item.id}>{item.source === "recipient" ? "Conversation with recipient" : "Related topic"}: {item.subject} <small>{item.date}</small></p>)}</div>}
          {draft && <label className="draft-label">Review draft<textarea className="draft" value={draft} onChange={event => { setDraft(event.target.value); setEditSaved(false); }} />{draft.trim() !== originalDraft.trim() && !editSaved && <button className="link" type="button" onClick={saveEditFeedback}>Use my edits to improve future drafts</button>} {editSaved && <p className="quiet">This edit is saved locally as an approved writing example.</p>}<button className="button" onClick={() => void saveDraft()}>Save to Gmail drafts</button></label>}
        </>}
      </section>
    </div>
    {status && <p className="status">{status}</p>}
  </main>;
}
