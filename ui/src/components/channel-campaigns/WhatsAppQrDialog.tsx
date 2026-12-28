"use client";

import { CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import type { WhatsAppQrState } from "./api";
import { ChannelMark } from "./ChannelMark";

/** Link WhatsApp by scanning a QR code (WhatsApp Web style, for testing). */
export function WhatsAppQrDialog({ open, onClose, start, status, onLinked }: {
  open: boolean;
  onClose: () => void;
  start: () => Promise<WhatsAppQrState>;
  status: () => Promise<WhatsAppQrState>;
  onLinked: () => void;
}) {
  const [state, setState] = useState<WhatsAppQrState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const linkedRef = useRef(false);

  const poll = useCallback(async (first: boolean) => {
    try {
      const next = first ? await start() : await status();
      setState(next);
      setError(null);
      if (next.status === "connected" && !linkedRef.current) {
        linkedRef.current = true;
        onLinked();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach the WhatsApp QR bridge.");
    }
  }, [start, status, onLinked]);

  useEffect(() => {
    if (!open) return;
    linkedRef.current = false;
    setState(null);
    setError(null);
    void poll(true);
    const timer = setInterval(() => void poll(false), 2500);
    return () => clearInterval(timer);
  }, [open, poll]);

  if (!open) return null;
  const connected = state?.status === "connected";

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ChannelMark id="whatsapp" className="h-6 w-6" />Link WhatsApp by QR code</DialogTitle>
          <DialogDescription>On your phone open WhatsApp → Settings (or ⋮) → Linked devices → Link a device, then scan this code.</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-[300px] items-center justify-center rounded-xl border border-border bg-white p-3">
          {connected ? (
            <div className="flex flex-col items-center gap-2 text-center text-emerald-700">
              <CheckCircle2 className="h-12 w-12" />
              <p className="font-semibold">Linked to +{state?.phone}</p>
              <p className="text-sm text-neutral-600">You can now send WhatsApp tests and campaigns.</p>
            </div>
          ) : state?.qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={state.qr} alt="WhatsApp QR code" className="h-[280px] w-[280px]" />
          ) : (
            <div className="flex flex-col items-center gap-2 text-sm text-neutral-600">
              <Loader2 className="h-6 w-6 animate-spin" />
              {state?.status === "connecting" ? "Connecting to WhatsApp…" : "Preparing the QR code…"}
            </div>
          )}
        </div>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}

        <div className="flex gap-2 rounded-lg border border-warning/30 bg-accent p-3 text-xs text-muted-foreground">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>For testing only. This uses WhatsApp Web, not Meta&apos;s official API, and WhatsApp may ban numbers that send bulk or unsolicited messages this way. Use a spare number and keep sends small.</p>
        </div>

        <DialogFooter>
          <Button variant={connected ? "default" : "outline"} onClick={onClose}>{connected ? "Done" : "Close"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
