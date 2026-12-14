import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TreatmentsWise MCP",
  description:
    "Read-only MCP server for published TreatmentsWise provider prices, billing, cancellation, and refund terms.",
  icons: {
    icon: "https://treatmentswise.com/cdn-assets/treatmentswise/favicon.svg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
