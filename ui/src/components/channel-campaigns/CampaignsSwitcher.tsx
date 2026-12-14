"use client";

import { MessageSquareShare, PhoneCall } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

/** Switches between voice campaigns and messaging/social campaigns. */
export function CampaignsSwitcher({ active }: { active: "voice" | "channels" }) {
  const items = [
    { id: "voice", href: "/campaigns", label: "Voice calls", icon: PhoneCall },
    { id: "channels", href: "/campaigns/channels", label: "Messaging & social", icon: MessageSquareShare },
  ] as const;
  return (
    <nav aria-label="Campaign types" className="inline-flex rounded-xl bg-raised p-1">
      {items.map(({ id, href, label, icon: Icon }) => (
        <Link key={id} href={href} aria-current={active === id ? "page" : undefined}
          className={cn("flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium transition", active === id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          <Icon className="h-4 w-4" />{label}
        </Link>
      ))}
    </nav>
  );
}
