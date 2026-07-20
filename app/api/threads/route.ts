import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { listThreads } from "@/lib/gmail";
import { unsealSession } from "@/lib/session";
import { jsonWithSession } from "@/lib/route-session";

export async function GET(request: Request) {
  const session = await unsealSession((await cookies()).get("mailmate_session")?.value);
  if (!session) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try { return jsonWithSession(await listThreads(session, new URL(request.url).searchParams.get("pageToken") ?? undefined), session); }
  catch (error) { return NextResponse.json({ error: error instanceof Error && error.message === "GMAIL_RECONNECT_REQUIRED" ? "Gmail authorization expired. Please reconnect Gmail." : error instanceof Error ? error.message : "Could not load inbox" }, { status: 500 }); }
}
