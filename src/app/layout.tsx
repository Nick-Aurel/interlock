import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Interlock — the agent that refuses",
  description: "Agentic permit-to-work custodian. Human authority still authorizes.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
