import type { Metadata } from "next";
import { Account } from "@/components/Account";

export const metadata: Metadata = { title: "Sign in to TrapGaint", robots: { index: false, follow: false } };
export default function LoginPage() {
  return <Account login />;
}
