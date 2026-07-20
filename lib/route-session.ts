import { NextResponse } from "next/server";
import { sealSession, type Session } from "./session";

export async function jsonWithSession(body: unknown, session: Session, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.cookies.set("mailmate_session", await sealSession(session), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7
  });
  return response;
}
