// Shared dark two-column Fcoused auth shell, used by BOTH the Stack Auth handler
// (/handler/[...stack], cloud) and the local/OSS auth pages (/auth/login,
// /auth/signup). LEFT: a centered card that wraps the auth form (`children`).
// RIGHT (lg+ only): a brand/value panel with the Fcoused logo and product story.
// Mobile collapses to the single card column. The form column scrolls and stays
// centered so tall (sign-up) forms never clip on short viewports. The charcoal,
// gold, and teal palette stays consistent with the signed-in dashboard.

import type { ReactNode } from "react";

import { BrandLogo } from "@/components/BrandLogo";

const HIGHLIGHTS = [
  "Agentic AI",
  "Growth workflows",
  "Built to scale",
];

export function AuthShell({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen w-full bg-background lg:grid-cols-[55%_45%]">
      {/* Form column (LEFT) — scrolls and stays centered so tall forms never
          clip. */}
      <main className="flex min-h-screen flex-col overflow-y-auto bg-background">
        <div className="flex min-h-full items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md space-y-7 rounded-2xl border border-border bg-card p-6 shadow-xl shadow-black/30 sm:p-9">
            {/* Mobile-only wordmark (brand panel is hidden) */}
            <div className="lg:hidden">
              <BrandLogo className="h-16 max-w-full" />
            </div>
            {children}
          </div>
        </div>
      </main>

      {/* Brand / value panel (RIGHT) — hidden on mobile */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-l border-border bg-sidebar p-10 lg:flex xl:p-14">
        {/* A restrained gold glow echoes the primary action color. */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 top-1/3 size-[28rem] rounded-full opacity-30 blur-3xl"
          style={{ background: "radial-gradient(circle, var(--cta), transparent 70%)" }}
        />

        <div className="relative">
          <BrandLogo className="h-20 max-w-full" />
        </div>

        <div className="relative max-w-md space-y-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gq-gold">
            Grow with intelligence
          </p>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight text-foreground xl:text-5xl">
            Make every customer moment count.
          </h1>
          <p className="max-w-sm text-base leading-7 text-gq-secondary-text">
            Put agentic AI to work across your growth journey, from the first conversation to lasting customer relationships.
          </p>
          <ul className="flex flex-wrap gap-2">
            {HIGHLIGHTS.map((point) => (
              <li
                key={point}
                className="rounded-full border border-border bg-raised px-3 py-1 text-xs font-medium text-gq-secondary-text"
              >
                {point}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative mb-8 max-w-md rounded-2xl border border-border bg-card p-5 shadow-sm xl:mb-12">
          <div className="mb-5 flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">A smarter way to grow</span>
            <span className="size-2 rounded-full bg-success shadow-[0_0_14px_rgba(45,200,166,0.55)]" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {["Connect", "Automate", "Grow"].map((step, index) => (
              <div key={step} className="rounded-xl border border-border bg-raised px-3 py-3">
                <span className="mb-3 block text-[10px] tracking-widest text-gq-gold">0{index + 1}</span>
                <span className="text-xs font-medium text-gq-secondary-text">{step}</span>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
