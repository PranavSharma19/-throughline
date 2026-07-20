import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getAttentionActions } from "@/lib/gmail";
import { unsealSession } from "@/lib/session";
import { jsonWithSession } from "@/lib/route-session";

export async function GET() {
  const session = await unsealSession((await cookies()).get("mailmate_session")?.value);
  if (!session) return NextResponse.json({ error: "Not connected" }, { status: 401 });
  try { return jsonWithSession(await getAttentionActions(session), session); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load attention queue." }, { status: 500 }); }
}
