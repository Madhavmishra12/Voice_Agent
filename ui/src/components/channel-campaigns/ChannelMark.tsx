import { Mail, Phone, Smartphone } from "lucide-react";
import { useId } from "react";

import { cn } from "@/lib/utils";

/** Brand mark for an outreach channel id (voice_call, whatsapp, bulk_email, bulk_sms, facebook, instagram, x). */
export function ChannelMark({ id, className }: { id: string; className?: string }) {
  const gradientId = `ig-gradient-${useId().replace(/:/g, "")}`;
  const size = className ?? "h-7 w-7";
  if (id === "whatsapp") return <WhatsAppMark className={size} />;
  if (id === "voice_call") return <Phone className={cn(className ?? "h-5 w-5", "text-primary")} aria-hidden="true" />;
  if (id === "bulk_email") return <Mail className={cn(className ?? "h-5 w-5", "text-primary")} aria-hidden="true" />;
  if (id === "bulk_sms") return <Smartphone className={cn(className ?? "h-5 w-5", "text-primary")} aria-hidden="true" />;
  if (id === "facebook") {
    return (
      <svg viewBox="0 0 24 24" className={size} aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="#1877F2" />
        <path d="M13.4 19v-5.6h1.9l.3-2.2h-2.2V9.8c0-.64.18-1.07 1.1-1.07h1.17V6.77a15.6 15.6 0 0 0-1.71-.09c-1.69 0-2.85 1.03-2.85 2.93v1.6H9.2v2.2h1.91V19h2.29Z" fill="white" />
      </svg>
    );
  }
  if (id === "instagram") {
    return (
      <svg viewBox="0 0 24 24" className={size} aria-hidden="true">
        <defs><linearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FEDA75" /><stop offset=".35" stopColor="#FA7E1E" /><stop offset=".6" stopColor="#D62976" /><stop offset="1" stopColor="#4F5BD5" /></linearGradient></defs>
        <rect x="1" y="1" width="22" height="22" rx="6.5" fill={`url(#${gradientId})`} />
        <rect x="6" y="6" width="12" height="12" rx="3.6" fill="none" stroke="white" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="2.9" fill="none" stroke="white" strokeWidth="1.8" />
        <circle cx="16.1" cy="7.9" r="0.95" fill="white" />
      </svg>
    );
  }
  if (id === "x") {
    return (
      <svg viewBox="0 0 24 24" className={cn(className ?? "h-6 w-6", "text-foreground")} aria-hidden="true">
        <path fill="currentColor" d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.18h1.7L7.4 4.73H5.58l11.09 14.45Z" />
      </svg>
    );
  }
  return null;
}

export function WhatsAppMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#25D366" />
      <path d="M12 4.1a7.45 7.45 0 0 0-6.38 11.3l-.7 2.55 2.62-.69A7.45 7.45 0 1 0 12 4.1Z" fill="white" />
      <path d="M9.25 8.15c-.2-.43-.4-.44-.59-.44h-.5c-.18 0-.47.07-.72.34-.25.28-.95.93-.95 2.27 0 1.33.97 2.62 1.1 2.8.14.18 1.87 3 4.62 4.08 2.28.9 2.75.72 3.25.67.5-.05 1.62-.66 1.85-1.3.23-.65.23-1.2.16-1.31-.07-.12-.25-.19-.53-.33l-1.87-.92c-.25-.1-.43-.16-.62.12-.18.28-.7.9-.86 1.09-.16.19-.32.21-.59.07-.28-.14-1.17-.43-2.23-1.37-.82-.73-1.38-1.63-1.54-1.9-.16-.28-.02-.43.12-.57.12-.12.28-.32.42-.48.14-.16.18-.28.28-.46.09-.19.04-.35-.02-.49l-.82-1.97Z" fill="#25D366" />
    </svg>
  );
}

