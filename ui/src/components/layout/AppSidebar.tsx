"use client";

import {
  AlertTriangle,
  ArrowUpCircle,
  BarChart3,
  Bot,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Contact,
  GitBranch,
  Home,
  Library,
  LogOut,
  type LucideIcon,
  Mail,
  MessageCircle,
  MessageSquareText,
  Package,
  PhoneCall,
  PhoneOutgoing,
  ReceiptText,
  Settings,
  ShoppingBag,
  UserSearch,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React from "react";

import { BrandLogo } from "@/components/BrandLogo";
import { SidebarTeamSwitcher } from "@/components/layout/SidebarTeamSwitcher";
import { SidebarUsageCard } from "@/components/layout/SidebarUsageCard";
import { SupportChatDialog } from "@/components/layout/SupportChatDialog";
import { ThemeMenuItems } from "@/components/layout/ThemeMenuItems";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppConfig } from "@/context/AppConfigContext";
import { useTelephonyConfigWarnings } from "@/context/TelephonyConfigWarningsContext";
import { useLatestReleaseVersion } from "@/hooks/useLatestReleaseVersion";
import type { LocalUser } from "@/lib/auth";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type SidebarNavItem = {
  title: string;
  url: string;
  icon: LucideIcon;
  badge?: string;
  showsTelephonyWarning?: boolean;
  children?: { title: string; url: string; showsTelephonyWarning?: boolean }[];
};

const TELEPHONY_WARNING_COPY = "Action required";

// Pages kept in the app but taken out of the menu for now. Remove a URL here
// to show its menu item again.
const HIDDEN_NAV_URLS = new Set(["/quotes", "/agentic-ai", "/files"]);

const ALL_NAV_ITEMS: SidebarNavItem[] = [
  { title: "Home", url: "/overview", icon: Home },
  { title: "Lead Management", url: "/crm", icon: Contact },
  { title: "Orders", url: "/orders", icon: ShoppingBag },
  { title: "Menu", url: "/products", icon: Package },
  {
    title: "Recruitment",
    url: "/recruitment/candidates",
    icon: UserSearch,
    children: [{ title: "Candidates", url: "/recruitment/candidates" }],
  },
  { title: "Dialer", url: "/dialer", icon: PhoneCall },
  { title: "Quote & Invoice", url: "/quotes", icon: ReceiptText },
  {
    title: "Calling Agent",
    url: "/campaigns",
    icon: PhoneOutgoing,
    showsTelephonyWarning: true,
    children: [
      { title: "Voice campaigns", url: "/campaigns" },
      { title: "Call history", url: "/usage" },
      { title: "Recordings", url: "/recordings" },
      { title: "Transcripts", url: "/transcripts" },
      { title: "Telephony", url: "/telephony-configurations", showsTelephonyWarning: true },
    ],
  },
  {
    title: "WhatsApp Agent",
    url: "/campaigns/channels?channel=whatsapp",
    icon: MessageCircle,
    children: [
      { title: "Inbox", url: "/whatsapp" },
      { title: "WhatsApp campaigns", url: "/campaigns/channels?channel=whatsapp" },
      { title: "Connection", url: "/campaigns/channels?channel=whatsapp&tab=connections" },
    ],
  },
  {
    title: "SMS Agent",
    url: "/campaigns/channels?channel=bulk_sms",
    icon: MessageSquareText,
    children: [
      { title: "Inbox", url: "/sms" },
      { title: "SMS campaigns", url: "/campaigns/channels?channel=bulk_sms" },
      { title: "Connection", url: "/campaigns/channels?channel=bulk_sms&tab=connections" },
    ],
  },
  {
    title: "Email Agent",
    url: "/campaigns/channels?channel=bulk_email",
    icon: Mail,
    children: [
      { title: "Inbox", url: "/email" },
      { title: "Email campaigns", url: "/campaigns/channels?channel=bulk_email" },
      { title: "All messaging", url: "/campaigns/channels" },
      { title: "Connection", url: "/campaigns/channels?channel=bulk_email&tab=connections" },
    ],
  },
  {
    title: "Analytics",
    url: "/reports",
    icon: BarChart3,
    children: [
      { title: "Daily reports", url: "/reports" },
      { title: "Call feedback", url: "/call-analytics" },
    ],
  },
  { title: "Calendar", url: "/calendar", icon: CalendarDays },
  { title: "Agentic AI", url: "/agentic-ai", icon: GitBranch },
  { title: "AI Agents", url: "/workflow", icon: Bot },
  { title: "Knowledge Base", url: "/files", icon: Library },
];

const NAV_ITEMS = ALL_NAV_ITEMS.filter((item) => !HIDDEN_NAV_URLS.has(item.url));

function splitUrl(url: string) {
  const [path, query = ""] = url.split("?");
  return { path, params: new URLSearchParams(query) };
}

/** The single most specific nav URL matching the current location. */
function bestMatch(pathname: string, search: string): string | null {
  const current = new URLSearchParams(search);
  const urls = NAV_ITEMS.flatMap((item) => [item.url, ...(item.children ?? []).map((c) => c.url)]);
  let best: string | null = null;
  let bestScore = -1;
  for (const url of urls) {
    const { path, params } = splitUrl(url);
    if (pathname !== path && !pathname.startsWith(`${path}/`)) continue;
    let ok = true;
    params.forEach((value, key) => { if (current.get(key) !== value) ok = false; });
    if (!ok) continue;
    const score = path.length * 10 + Array.from(params.keys()).length;
    if (score > bestScore) { bestScore = score; best = url; }
  }
  return best;
}

export function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const { provider, logout, user } = useAuth();
  const { config } = useAppConfig();
  const [supportChatOpen, setSupportChatOpen] = React.useState(false);
  const {
    telnyxMissingWebhookPublicKeyCount,
    vonageMissingSignatureSecretCount,
  } = useTelephonyConfigWarnings();
  const hasTelephonyWarning =
    telnyxMissingWebhookPublicKeyCount > 0 ||
    vonageMissingSignatureSecretCount > 0;
  const isCollapsed = !isMobile && state === "collapsed";

  // Version info from app config context
  const versionInfo = config ? { ui: config.uiVersion, api: config.apiVersion } : null;

  // Check for updates only on self-hosted (OSS) deployments — cloud is managed for the user.
  const { latest: latestRelease, isBehind, isLatest } = useLatestReleaseVersion(
    versionInfo?.ui,
    { enabled: config?.deploymentMode === "oss" },
  );

  // Query-aware active state (WhatsApp/Email views share one route). Read
  // from window to avoid a Suspense boundary around useSearchParams.
  const [search, setSearch] = React.useState("");
  React.useEffect(() => {
    const sync = () => setSearch(window.location.search);
    sync();
    const timer = window.setInterval(sync, 500);
    return () => window.clearInterval(timer);
  }, [pathname]);
  const activeUrl = bestMatch(pathname, search);
  const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>({});
  const isGroupOpen = (item: SidebarNavItem) =>
    openGroups[item.title] ?? (item.children ?? []).some((child) => child.url === activeUrl);

  const handleMobileNavClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  const SidebarLink = ({ item }: { item: SidebarNavItem }) => {
    const isItemActive =
      activeUrl === item.url ||
      (item.children ?? []).some((child) => child.url === activeUrl);
    const hasChildren = Boolean(item.children?.length) && !isCollapsed;
    const open = hasChildren && isGroupOpen(item);
    const Icon = item.icon;
    const showWarningDot = item.showsTelephonyWarning && hasTelephonyWarning;
    const tooltip = {
      children: (
        <div className="notranslate" translate="no">
          <p>{item.title}</p>
          {showWarningDot && (
            <p className="text-warning">{TELEPHONY_WARNING_COPY}</p>
          )}
        </div>
      ),
    };
    const warningIndicator = (
      <AlertTriangle
        aria-label="Action required on a telephony configuration"
        className={cn(
            "text-warning",
          isCollapsed ? "absolute -right-0.5 -top-0.5 h-3 w-3" : "ml-auto h-3.5 w-3.5"
        )}
      />
    );

    return (
      <SidebarMenuButton
        asChild
        tooltip={tooltip}
        className={cn(
          "rounded-xl transition-colors hover:bg-accent hover:text-accent-foreground",
          isItemActive &&
            "bg-cta/15 font-semibold text-foreground hover:bg-cta/20 hover:text-foreground"
        )}
      >
        <Link
          href={item.url}
          onClick={(event) => {
            if (hasChildren) {
              event.preventDefault();
              setOpenGroups((prev) => ({ ...prev, [item.title]: !open }));
              return;
            }
            handleMobileNavClick();
          }}
          aria-expanded={hasChildren ? open : undefined}
          className={cn("relative", isCollapsed && "justify-center")}
          translate="no"
        >
          {isItemActive && !isCollapsed && (
            <span
              className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-cta"
              aria-hidden
            />
          )}
          <Icon
            className={cn(
              "h-4 w-4 shrink-0",
              isItemActive && "text-brand drop-shadow-[0_0_6px_rgba(214,168,79,0.55)]"
            )}
          />
          <span
            className={cn("notranslate min-w-0 flex-1 truncate", isCollapsed && "sr-only")}
            translate="no"
          >
            {item.title}
          </span>
          {item.badge && !isCollapsed && (
            <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-[9px] font-bold tracking-wider text-brand">
              {item.badge}
            </span>
          )}
          {hasChildren && (
            <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          )}
          {showWarningDot && !hasChildren && (
            isCollapsed ? (
              warningIndicator
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  {warningIndicator}
                </TooltipTrigger>
                <TooltipContent side="right">
                  <p>{TELEPHONY_WARNING_COPY}</p>
                </TooltipContent>
              </Tooltip>
            )
          )}
        </Link>
      </SidebarMenuButton>
    );
  };

  // Footer identity trigger: avatar initials only (no name), in a subtle
  // bordered circle. Same treatment expanded and collapsed.
  const displayIdentity =
    user?.displayName ||
    (user as { primaryEmail?: string } | undefined)?.primaryEmail ||
    (user as LocalUser | undefined)?.email ||
    "";
  const userInitials =
    displayIdentity
      .split(/[\s@]/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s: string) => s[0]?.toUpperCase())
      .join("") || "U";

  const userChipTrigger = (
    <Button
      variant="ghost"
      size="icon"
      className="h-7 w-7 shrink-0 cursor-pointer rounded-full border border-border/80 bg-muted/40 hover:bg-muted/60"
    >
      <span className="text-xs font-medium">{userInitials}</span>
    </Button>
  );

  // The support chat occupies the former footer CTA position.
  const supportChatButton = isCollapsed ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          className="h-7 w-7 rounded-full"
          onClick={() => setSupportChatOpen(true)}
          aria-label="Open support chat"
        >
          <MessageCircle className="h-3.5 w-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">
        <p>Support Chat</p>
      </TooltipContent>
    </Tooltip>
  ) : (
    <Button
      size="sm"
      className="h-7 gap-1.5 rounded-full px-3 text-xs"
      onClick={() => setSupportChatOpen(true)}
    >
      <MessageCircle className="h-3.5 w-3.5" />
      Support Chat
    </Button>
  );

  return (
    <Sidebar collapsible="icon" variant="sidebar" className="app-sidebar-dock">
      <SidebarHeader className="px-2 py-3 notranslate" translate="no">
        <div className="flex items-center justify-between">
          <div className={cn("flex items-center gap-2", isCollapsed && "hidden")}>
            <Link
              href="/"
              className="notranslate flex items-center gap-2 px-1"
              translate="no"
            >
              <BrandLogo className="h-12 max-w-[200px] shrink-0" />
            </Link>
            {isBehind && latestRelease && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <a
                    href="https://fcoused.com/deployment/update"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-warning/30 bg-accent px-1.5 py-0.5 text-[10px] font-medium leading-none text-warning transition-opacity hover:opacity-80"
                  >
                    <ArrowUpCircle className="h-3 w-3" />
                    Update
                  </a>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>Latest: {latestRelease} - click to see the update guide</p>
                </TooltipContent>
              </Tooltip>
            )}
            {isLatest && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center rounded-md border border-success/30 bg-success/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-success">
                    Latest
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>You&apos;re running the latest release</p>
                </TooltipContent>
              </Tooltip>
            )}
          </div>

          <SidebarTrigger className={cn("hover:bg-accent", isCollapsed && "mx-auto")}>
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </SidebarTrigger>
        </div>

        {provider === "stack" && (
          <div className={cn("mt-3 notranslate", isCollapsed && "hidden")} translate="no">
            <SidebarTeamSwitcher />
          </div>
        )}
      </SidebarHeader>

      <SidebarContent className={cn("notranslate", isCollapsed && "px-0")} translate="no">
        <SidebarGroup className="mt-2">
          <SidebarMenu>
            {NAV_ITEMS.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarLink item={item} />
                {item.children && !isCollapsed && isGroupOpen(item) && (
                  <SidebarMenuSub>
                    {item.children.map((child) => {
                      const childActive = activeUrl === child.url;
                      return (
                        <SidebarMenuSubItem key={child.url}>
                          <SidebarMenuSubButton
                            asChild
                            isActive={childActive}
                            className={cn(
                              "rounded-lg hover:bg-accent hover:text-accent-foreground",
                              childActive && "bg-cta/15 font-medium text-foreground"
                            )}
                          >
                            <Link href={child.url} onClick={handleMobileNavClick} translate="no">
                              <span className="truncate">{child.title}</span>
                              {child.showsTelephonyWarning && hasTelephonyWarning && (
                                <AlertTriangle aria-label="Action required" className="ml-auto h-3 w-3 text-warning" />
                              )}
                            </Link>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      );
                    })}
                  </SidebarMenuSub>
                )}
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter
        className={cn("p-3 notranslate", isCollapsed && "p-2")}
        translate="no"
      >
        <div className="space-y-2">
          {!isCollapsed && <SidebarUsageCard />}
          {provider !== "stack" && (
            <div
              className={cn(
                "flex items-center justify-between gap-1 rounded-full border border-border/60 bg-muted/30 p-1",
                isCollapsed && "flex-col"
              )}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  {userChipTrigger}
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      {(user as LocalUser | undefined)?.email && (
                        <p className="text-xs text-muted-foreground">{(user as LocalUser).email}</p>
                      )}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <ThemeMenuItems />
                  <DropdownMenuItem onClick={() => logout()} className="cursor-pointer">
                    <LogOut className="mr-2 h-4 w-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {supportChatButton}
            </div>
          )}

          {provider === "stack" && (
            <div
              className={cn(
                "flex items-center justify-between gap-1 rounded-full border border-border/60 bg-muted/30 p-1",
                isCollapsed && "flex-col"
              )}
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  {userChipTrigger}
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      {user?.displayName && (
                        <p className="text-sm font-medium">{user.displayName}</p>
                      )}
                      {(user as { primaryEmail?: string })?.primaryEmail && (
                        <p className="text-xs text-muted-foreground">{(user as { primaryEmail?: string }).primaryEmail}</p>
                      )}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <ThemeMenuItems />
                  <DropdownMenuItem onClick={() => router.push("/handler/account-settings")} className="cursor-pointer">
                    <Settings className="mr-2 h-4 w-4" />
                    Account settings
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => logout()} className="cursor-pointer">
                    <LogOut className="mr-2 h-4 w-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {supportChatButton}
            </div>
          )}

        </div>
      </SidebarFooter>
      <SupportChatDialog
        open={supportChatOpen}
        onOpenChange={setSupportChatOpen}
        userEmail={
          (user as LocalUser | undefined)?.email ??
          (user as { primaryEmail?: string } | undefined)?.primaryEmail
        }
      />
      <SidebarRail />
    </Sidebar>
  );
}
