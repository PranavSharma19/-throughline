import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getThread } from "@/lib/gmail";
import { unsealSession } from "@/lib/session";
import { jsonWithSession } from "@/lib/route-session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await unsealSession((await cookies()).get("mailmate_session")?.value);
  if (!session) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try { return jsonWithSession(await getThread(session, (await params).id), session); }
  catch (error) { return NextResponse.json({ error: error instanceof Error && error.message === "GMAIL_RECONNECT_REQUIRED" ? "Gmail authorization expired. Please reconnect Gmail." : error instanceof Error ? error.message : "Could not load thread" }, { status: 500 }); }
}
