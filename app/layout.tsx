import type { Metadata } from "next";
import "./styles.css";

export const metadata: Metadata = { title: "Throughline", description: "Draft Gmail replies with plain-language instructions" };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
