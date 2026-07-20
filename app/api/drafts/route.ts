import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createDraft, getThread } from "@/lib/gmail";
import { unsealSession } from "@/lib/session";
import { jsonWithSession } from "@/lib/route-session";

export async function POST(request: Request) {
  const session = await unsealSession((await cookies()).get("mailmate_session")?.value);
  if (!session) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  const { threadId, text, to, subject } = await request.json();
  if (typeof text !== "string" || !text.trim()) return NextResponse.json({ error: "Draft text is required." }, { status: 400 });
  try {
    if (typeof threadId === "string") {
      const thread = await getThread(session, threadId);
      const latest = thread.messages.at(-1);
      const recipientMessage = [...thread.messages].reverse().find(message => !message.from.includes(session.email)) ?? latest;
      if (!recipientMessage?.from || !latest?.subject) throw new Error("Could not determine the reply recipient.");
      const recipient = recipientMessage.replyTo || recipientMessage.from;
      const references = [latest.references, latest.messageId].filter(Boolean).join(" ");
      const draft = await createDraft(session, { threadId, to: recipient, subject: latest.subject, text, inReplyTo: latest.messageId, references });
      return jsonWithSession({ id: draft.id }, session);
    }
    if (typeof to !== "string" || !to.trim() || typeof subject !== "string" || !subject.trim()) throw new Error("A recipient and subject are required for a new email.");
    const draft = await createDraft(session, { to, subject, text });
    return jsonWithSession({ id: draft.id }, session);
  } catch (error) { return NextResponse.json({ error: error instanceof Error && error.message === "GMAIL_RECONNECT_REQUIRED" ? "Gmail authorization expired. Please reconnect Gmail." : error instanceof Error ? error.message : "Could not create draft" }, { status: 500 }); }
}
