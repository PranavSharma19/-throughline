import { NextResponse } from "next/server";
import { makeState } from "@/lib/session";

export async function GET() {
  if (!process.env.GOOGLE_CLIENT_ID) return NextResponse.json({ error: "GOOGLE_CLIENT_ID is not configured." }, { status: 500 });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: new URL("/api/auth/google/callback", process.env.APP_URL ?? "http://localhost:3000").toString(), response_type: "code", scope: "openid email profile https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose", access_type: "offline", prompt: "consent", state: await makeState() }).toString();
  return NextResponse.redirect(url);
}
