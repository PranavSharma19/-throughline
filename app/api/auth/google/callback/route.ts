import { NextRequest, NextResponse } from "next/server";
import { sealSession, verifyState } from "@/lib/session";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (!code || !state || !(await verifyState(state))) return NextResponse.redirect(new URL("/?error=oauth", request.url));
  const redirectUri = new URL("/api/auth/google/callback", process.env.APP_URL ?? request.nextUrl.origin).toString();
  const token = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: "authorization_code" }) }).then(async r => r.ok ? r.json() : Promise.reject(new Error(await r.text())));
  const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } }).then(r => r.json());
  const response = NextResponse.redirect(new URL("/", request.url));
  response.cookies.set("mailmate_session", await sealSession({ accessToken: token.access_token, refreshToken: token.refresh_token, email: profile.email, name: profile.name }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 7 });
  return response;
}
