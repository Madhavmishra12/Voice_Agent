"use client";

import { Mail, Send } from "lucide-react";
import { type FormEvent,useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

type ChatMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
};

const SUPPORT_EMAIL = "helpdesk@fcoused.com";

export function SupportChatDialog({
  open,
  onOpenChange,
  userEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userEmail?: string;
}) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "intro",
      role: "assistant",
      text: `Hi! Tell us what you need help with. When you are ready, send this conversation to ${SUPPORT_EMAIL}.`,
    },
  ]);

  const addMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;

    const id = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      { id, role: "user", text },
      {
        id: `${id}-reply`,
        role: "assistant",
        text: `Thanks. Your message is in this chat. Choose “Send conversation” to open an email addressed to ${SUPPORT_EMAIL}; review and send it from your email app.`,
      },
    ]);
    setDraft("");
  };

  const sendConversation = () => {
    const conversation = messages
      .filter((message) => message.role === "user")
      .map((message) => `You: ${message.text}`)
      .join("\n\n");
    if (!conversation) return;

    const body = [
      userEmail ? `Submitted by: ${userEmail}` : undefined,
      "",
      "Support chat conversation:",
      conversation,
    ]
      .filter((line) => line !== undefined)
      .join("\n");
    const subject = encodeURIComponent("Fcoused support request");
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${encodeURIComponent(body)}`;
  };

  const hasUserMessage = messages.some((message) => message.role === "user");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 sm:max-w-lg">
        <DialogHeader className="pb-4">
          <DialogTitle>Support Chat</DialogTitle>
          <DialogDescription>
            Ask a question, then send the conversation to {SUPPORT_EMAIL} from your email app.
          </DialogDescription>
        </DialogHeader>

        <div
          className="flex min-h-56 flex-1 flex-col gap-3 overflow-y-auto rounded-lg border border-border/70 bg-muted/20 p-3"
          role="log"
          aria-live="polite"
          aria-label="Support chat conversation"
        >
          {messages.map((message) => (
            <div
              key={message.id}
              className={`max-w-[88%] rounded-xl px-3 py-2 text-sm leading-relaxed ${
                message.role === "user"
                  ? "self-end bg-cta text-foreground"
                  : "self-start bg-muted text-foreground"
              }`}
            >
              {message.text}
            </div>
          ))}
        </div>

        <form onSubmit={addMessage} className="mt-3 flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Type your question…"
            aria-label="Your support question"
            maxLength={4000}
            rows={2}
            className="min-h-12 resize-none"
          />
          <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Add message to chat">
            <Send className="h-4 w-4" />
          </Button>
        </form>

        <DialogFooter className="mt-3 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Your email app will open with the conversation ready to send.
          </p>
          <Button type="button" onClick={sendConversation} disabled={!hasUserMessage}>
            <Mail className="mr-2 h-4 w-4" />
            Send conversation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
