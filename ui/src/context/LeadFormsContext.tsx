"use client";

import { usePathname, useRouter } from "next/navigation";
import posthog from "posthog-js";
import { createContext, type ReactNode,useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import {
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet,
  getWorkflowCountApiV1WorkflowCountGet,
} from "@/client/sdk.gen";
import { EnterpriseModal } from "@/components/lead-forms/EnterpriseModal";
import { HireExpertModal } from "@/components/lead-forms/HireExpertModal";
import type { LeadSource } from "@/components/lead-forms/leadFieldOptions";
import { PostHogEvent } from "@/constants/posthog-events";
import { useAuth } from "@/lib/auth";
import { trackMetaCompleteRegistration } from "@/lib/metaPixel";

interface LeadFormsContextValue {
  openHireExpert: (source: LeadSource) => void;
  openEnterprise: (source: LeadSource, prefill?: { company?: string }) => void;
  // True once the hire modal has been opened this session (used to suppress the builder nudge).
  hasOpenedHireRef: React.MutableRefObject<boolean>;
}

const LeadFormsContext = createContext<LeadFormsContextValue | null>(null);

export function LeadFormsProvider({ children }: { children: ReactNode }) {
  const [hireOpen, setHireOpen] = useState(false);
  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  // Track the originating source so the *_OPENED and submit events agree.
  const [hireSource, setHireSource] = useState<LeadSource>("sidebar");
  const [enterpriseSource, setEnterpriseSource] = useState<LeadSource>("sidebar");
  const [enterprisePrefill, setEnterprisePrefill] = useState<{ company?: string } | undefined>(undefined);
  const hasOpenedHireRef = useRef(false);

  // ---- First-run product setup ----
  // New organizations with no workflows enter the resumable setup wizard. The
  // wizard state is organization-scoped, so another member can continue it.
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading: authLoading, getAccessToken } = useAuth();
  const onboardingCheckedRef = useRef(false);

  useEffect(() => {
    if (authLoading || !user || onboardingCheckedRef.current) {
      return;
    }

    // These existing configuration screens are linked from the wizard. Let a
    // new organization visit them before completing setup, then re-run the
    // gate if they navigate to another dashboard route.
    const canConfigureBeforeFinishing = [
      "/provider-connections",
      "/model-configurations",
      "/telephony-configurations",
      "/files",
      "/campaigns/new",
    ].some((path) => pathname === path || pathname.startsWith(`${path}/`));
    if (canConfigureBeforeFinishing) return;

    onboardingCheckedRef.current = true;
    // Existing organizations are left alone. Organizations with no workflows
    // are routed into setup, and a partially completed setup always resumes
    // even if an earlier attempt already created its first workflow.
    (async () => {
      try {
        // "Save and exit" should let the member reach the dashboard for this
        // browser session. The organization progress remains saved and can be
        // resumed from the next sign-in or from the setup reminder.
        if (sessionStorage.getItem("fcoused-setup-save-exit") === "1") {
          sessionStorage.removeItem("fcoused-setup-save-exit");
          return;
        }
        const token = await getAccessToken();
        const setup = await getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet({
          headers: { Authorization: `Bearer ${token}` },
        });
        if (setup.error || setup.data?.completed_at) return;

        const setupHasProgress = Boolean(
          setup.data && (
            Boolean((setup.data as { restarted_at?: string | null }).restarted_at) ||
            (setup.data.current_step ?? 1) > 1 ||
            (setup.data.completed_steps?.length ?? 0) > 0 ||
            Object.keys(setup.data.answers ?? {}).length > 0
          ),
        );
        if (setupHasProgress) {
          router.replace("/onboarding/setup");
          posthog.capture(PostHogEvent.ONBOARDING_SHOWN);
          trackMetaCompleteRegistration();
          return;
        }

        const workflowCount = await getWorkflowCountApiV1WorkflowCountGet({
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!workflowCount.error && workflowCount.data?.total === 0) {
          router.replace("/onboarding/setup");
          posthog.capture(PostHogEvent.ONBOARDING_SHOWN);
          trackMetaCompleteRegistration();
        }
      } catch {
        // A setup-state API problem must not trap an authenticated user.
      }
    })();
  }, [authLoading, getAccessToken, pathname, router, user]);

  const openHireExpert = useCallback((source: LeadSource) => {
    hasOpenedHireRef.current = true;
    setHireSource(source);
    setHireOpen(true);
    posthog.capture(PostHogEvent.HIRE_EXPERT_OPENED, { source });
  }, []);

  const openEnterprise = useCallback((source: LeadSource, prefill?: { company?: string }) => {
    setEnterpriseSource(source);
    setEnterprisePrefill(prefill);
    setEnterpriseOpen(true);
    posthog.capture(PostHogEvent.ENTERPRISE_LEAD_OPENED, { source });
  }, []);

  const value = useMemo(
    () => ({ openHireExpert, openEnterprise, hasOpenedHireRef }),
    [openHireExpert, openEnterprise],
  );

  return (
    <LeadFormsContext.Provider value={value}>
      {children}
      <HireExpertModal
        open={hireOpen}
        onOpenChange={setHireOpen}
        source={hireSource}
        onOpenEnterprise={() => openEnterprise("hire_expert")}
      />
      <EnterpriseModal
        open={enterpriseOpen}
        onOpenChange={setEnterpriseOpen}
        source={enterpriseSource}
        prefill={enterprisePrefill}
      />
    </LeadFormsContext.Provider>
  );
}

export function useLeadForms(): LeadFormsContextValue {
  const ctx = useContext(LeadFormsContext);
  if (!ctx) throw new Error("useLeadForms must be used within a LeadFormsProvider");
  return ctx;
}
