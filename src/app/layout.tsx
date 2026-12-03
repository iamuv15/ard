import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ClientFetchInterceptor } from "@/components/ClientFetchInterceptor";
import { GlobalConceptSearch } from "@/components/concepts/GlobalConceptSearch";
import { SelectionSearchTooltip } from "@/components/concepts/SelectionSearchTooltip";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LiveShala ARD - Agriculture & Rural Development Practice",
  description: "AI-Powered Practice & Revision Platform for NABARD, ICAR & Agricultural Exams",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ClientFetchInterceptor />
        {children}
        <GlobalConceptSearch />
        <SelectionSearchTooltip />
      </body>
    </html>
  );
}
