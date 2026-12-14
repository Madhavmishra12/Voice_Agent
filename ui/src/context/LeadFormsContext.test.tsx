import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet,
  getWorkflowCountApiV1WorkflowCountGet,
} from "@/client/sdk.gen";

import { LeadFormsProvider } from "./LeadFormsContext";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  getAccessToken: vi.fn(async () => "test-token"),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/overview",
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "user-1" }, loading: false, getAccessToken: mocks.getAccessToken }),
}));
vi.mock("@/client/sdk.gen", () => ({
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet: vi.fn(),
  getWorkflowCountApiV1WorkflowCountGet: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/lib/metaPixel", () => ({ trackMetaCompleteRegistration: vi.fn() }));
vi.mock("@/components/lead-forms/EnterpriseModal", () => ({ EnterpriseModal: () => null }));
vi.mock("@/components/lead-forms/HireExpertModal", () => ({ HireExpertModal: () => null }));

describe("first-run setup routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("resumes partially saved setup even when its first workflow already exists", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: {
        current_step: 9,
        completed_steps: [1, 2, 3, 4, 5, 6, 7, 8],
        answers: { "1": { business_name: "Northstar" }, "9": { workflow_id: 54 } },
        completed_at: null,
      },
    } as never);

    render(<LeadFormsProvider><div>Overview</div></LeadFormsProvider>);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/onboarding/setup"));
    expect(getWorkflowCountApiV1WorkflowCountGet).not.toHaveBeenCalled();
  });

  it("leaves an established organization with existing workflows on the dashboard", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: { current_step: 1, completed_steps: [], answers: {}, completed_at: null },
    } as never);
    vi.mocked(getWorkflowCountApiV1WorkflowCountGet).mockResolvedValue({
      data: { total: 3 },
    } as never);

    render(<LeadFormsProvider><div>Overview</div></LeadFormsProvider>);

    await waitFor(() => expect(getWorkflowCountApiV1WorkflowCountGet).toHaveBeenCalledOnce());
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("starts setup for a new organization with no workflows", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: { current_step: 1, completed_steps: [], answers: {}, completed_at: null },
    } as never);
    vi.mocked(getWorkflowCountApiV1WorkflowCountGet).mockResolvedValue({
      data: { total: 0 },
    } as never);

    render(<LeadFormsProvider><div>Overview</div></LeadFormsProvider>);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/onboarding/setup"));
  });
});
