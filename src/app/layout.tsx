import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./styles.css";
import "./organizer.css";

export const metadata: Metadata = {
  title: "The Guardrail Challenge",
  description: "Ankura '26 · NIE IEEE Student Branch",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" data-scroll-behavior="smooth"><body>{children}</body></html>;
}
