import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { baseUrl } from "@/lib/base-url";
import "../globals.css";

export const metadata: Metadata = {
  title: {
    default: "OpenClaw CRM",
    template: "%s | OpenClaw CRM",
  },
  description:
    "The CRM your AI agent already knows how to use. Open-source, self-hosted, with native OpenClaw Bot integration.",
  metadataBase: new URL(baseUrl),
  openGraph: {
    title: "OpenClaw CRM",
    description:
      "The CRM your AI agent already knows how to use. Open-source, self-hosted, with native OpenClaw Bot integration.",
    siteName: "OpenClaw CRM",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "OpenClaw CRM",
    description:
      "The CRM your AI agent already knows how to use. Open-source, self-hosted, with native OpenClaw Bot integration.",
  },
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? {
        verification: {
          google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
        },
      }
    : {}),
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
