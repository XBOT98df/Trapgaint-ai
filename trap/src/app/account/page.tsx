import type { Metadata } from "next";
import { Account } from "@/components/Account";

export const metadata: Metadata = { title: "Account and usage", robots: { index: false, follow: false } };
export default function AccountPage() {
  return <Account />;
}
