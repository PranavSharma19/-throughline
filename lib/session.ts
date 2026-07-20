import { EncryptJWT, jwtDecrypt, SignJWT, jwtVerify } from "jose";
import { createHash } from "crypto";

export type Session = { accessToken: string; refreshToken?: string; email: string; name?: string };
const refreshes = new WeakMap<Session, Promise<void>>();

// A SHA-256 digest gives A256GCM the exact 256-bit key size it requires while
// still letting users supply a normal high-entropy environment secret.
const secret = () => createHash("sha256").update(process.env.SESSION_SECRET!).digest();

function requireSecret() {
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
}

export async function sealSession(session: Session) {
  requireSecret();
  return new EncryptJWT(session).setProtectedHeader({ alg: "dir", enc: "A256GCM" }).setIssuedAt().setExpirationTime("7d").encrypt(secret());
}

export async function unsealSession(value?: string): Promise<Session | null> {
  if (!value) return null;
  requireSecret();
  try {
    const { payload } = await jwtDecrypt(value, secret());
    if (typeof payload.accessToken !== "string" || typeof payload.email !== "string") return null;
    return { accessToken: payload.accessToken, refreshToken: typeof payload.refreshToken === "string" ? payload.refreshToken : undefined, email: payload.email, name: typeof payload.name === "string" ? payload.name : undefined };
  } catch { return null; }
}

export async function refreshAccessToken(session: Session) {
  const inFlight = refreshes.get(session);
  if (inFlight) return inFlight;
  const refresh = refreshSession(session);
  refreshes.set(session, refresh);
  try { await refresh; } finally { refreshes.delete(session); }
}

async function refreshSession(session: Session) {
  if (!session.refreshToken) throw new Error("GMAIL_RECONNECT_REQUIRED");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: session.refreshToken,
      grant_type: "refresh_token"
    })
  });
  if (!response.ok) throw new Error("GMAIL_RECONNECT_REQUIRED");
  const data = await response.json();
  if (typeof data.access_token !== "string") throw new Error("GMAIL_RECONNECT_REQUIRED");
  session.accessToken = data.access_token;
}

export async function makeState() {
  requireSecret();
  return new SignJWT({ purpose: "google-oauth" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("10m").sign(secret());
}

export async function verifyState(value: string) {
  requireSecret();
  const { payload } = await jwtVerify(value, secret());
  return payload.purpose === "google-oauth";
}
