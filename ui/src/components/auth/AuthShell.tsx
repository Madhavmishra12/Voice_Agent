// Shared two-column Fcoused auth shell, used by BOTH the Stack Auth handler
// (/handler/[...stack], cloud) and the local/OSS auth pages (/auth/login,
// /auth/signup). LEFT: a centered card that wraps the auth form (`children`).
// RIGHT (lg+ only): a brand/value panel with the Fcoused logo and product story.
// Mobile collapses to the single card column. The form column scrolls and stays
// centered so tall (sign-up) forms never clip on short viewports. Follows
// ui/DESIGN.md: no glow, chips or eyebrow labels.

import type { ReactNode } from "react";

import { BrandLogo } from "@/components/BrandLogo";

const CAPABILITIES = [
  { title: "Answers your phone", text: "A voice agent in Hindi or English takes calls, answers questions and books orders." },
  { title: "Writes everything down", text: "Every call becomes an order, a lead or a follow-up, with the recording and transcript." },
  { title: "Reads resumes", text: "Upload resumes and get searchable candidate profiles in minutes." },
];

export function AuthShell({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen w-full bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* Form column: scrolls and stays centered so tall forms never clip. */}
      <main className="flex min-h-screen flex-col overflow-y-auto bg-background">
        <div className="flex min-h-full items-center justify-center px-6 py-10 sm:px-10">
          <div className="w-full max-w-sm space-y-7">
            <div className="lg:hidden">
              <BrandLogo className="h-12 max-w-full" />
            </div>
            {children}
          </div>
        </div>
      </main>

      {/* Brand panel, wide screens only: what the product does, in plain words. */}
      <aside className="hidden flex-col justify-between border-l border-border bg-sidebar p-10 lg:flex xl:p-14">
        <BrandLogo className="h-14 max-w-full self-start" />

        <div className="max-w-md">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-foreground xl:text-4xl">
            Your calls, orders and leads, handled by AI and kept in one place.
          </h1>
          <dl className="mt-10 space-y-6">
            {CAPABILITIES.map((item) => (
              <div key={item.title} className="border-l-2 border-primary/70 pl-4">
                <dt className="text-sm font-medium text-foreground">{item.title}</dt>
                <dd className="mt-0.5 text-sm leading-6 text-muted-foreground">{item.text}</dd>
              </div>
            ))}
          </dl>
        </div>

        <p className="text-xs text-muted-foreground">Fcoused | Intelligence Amplified</p>
      </aside>
    </div>
  );
}
