"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { loginApiV1AuthLoginPost } from "@/client/sdk.gen";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { detailFromError } from "@/lib/apiError";

export function LoginForm({ signupEnabled }: { signupEnabled: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const expired = params.get("reason") === "session-expired";
    setSessionExpired(expired);

    if (expired) {
      // Show the redirect explanation once, then remove the stale reason so a
      // refresh does not keep showing an error after the user has returned.
      params.delete("reason");
      const query = params.toString();
      const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const res = await loginApiV1AuthLoginPost({
        body: { email, password },
      });

      if (res.error || !res.data) {
        const status = res.response?.status;
        if (status === 401) {
          toast.error("Invalid email or password");
        } else if (status !== undefined && status >= 500) {
          toast.error("The login service is temporarily unavailable. Please try again shortly.");
        } else {
          toast.error(detailFromError(res.error, "Login failed"));
        }
        return;
      }

      // Set httpOnly cookies via server route
      const sessionResponse = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: res.data.token, user: res.data.user }),
      });
      if (!sessionResponse.ok) {
        toast.error("Sign-in succeeded, but the session could not be saved. Please try again.");
        return;
      }

      const requestedNext = new URLSearchParams(window.location.search).get("next");
      let destination = "/after-sign-in";
      if (requestedNext?.startsWith("/") && !requestedNext.startsWith("//")) {
        const candidate = new URL(requestedNext, window.location.origin);
        if (candidate.origin === window.location.origin) {
          destination = `${candidate.pathname}${candidate.search}${candidate.hash}`;
        }
      }
      window.location.href = destination;
    } catch {
      toast.error("An error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <div className="space-y-1.5 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gq-gold">Welcome back</p>
        <h1 className="text-3xl font-semibold tracking-tight">Sign in to Fcoused</h1>
        <p className="text-sm text-muted-foreground">
          Continue to your workspace and put AI to work.
        </p>
      </div>

      {sessionExpired && (
        <p role="status" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Your session expired. Sign in again to continue your setup.
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Signing in..." : "Sign in"}
        </Button>
      </form>

      {signupEnabled && (
        <p className="text-center text-sm text-muted-foreground">
          Don&apos;t have an account?{" "}
          <Link href="/auth/signup" className="font-medium text-primary underline-offset-4 hover:underline">
            Sign up
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
