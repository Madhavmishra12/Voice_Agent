import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createWorkflowApiV1WorkflowCreateDefinitionPost,
  finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost,
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet,
  getPresignedUploadUrlApiV1S3PresignedUploadUrlPost,
  saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut,
  savePreferencesApiV1OrganizationsPreferencesPut,
} from "@/client/sdk.gen";

import ProductSetupOnboardingPage from "./page";

const { push, replace, getAccessToken, createChannelCampaign } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  getAccessToken: vi.fn(async () => "test-token"),
  createChannelCampaign: vi.fn(async () => ({ id: 1 })),
}));

const { clientPost } = vi.hoisted(() => ({ clientPost: vi.fn() }));
vi.mock("@/client/client.gen", () => ({ client: { post: clientPost } }));
vi.mock("@/components/channel-campaigns/api", () => ({ channelCampaignApi: { create: createChannelCampaign } }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "user-1" }, loading: false, getAccessToken, logout: vi.fn(), provider: "local" }),
}));
vi.mock("@/client/sdk.gen", () => ({
  createWorkflowApiV1WorkflowCreateDefinitionPost: vi.fn(),
  finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost: vi.fn(),
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet: vi.fn(),
  getPresignedUploadUrlApiV1S3PresignedUploadUrlPost: vi.fn(),
  saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut: vi.fn(),
  savePreferencesApiV1OrganizationsPreferencesPut: vi.fn(),
}));

function clickContinue() {
  fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));
}

describe("organization setup onboarding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: { current_step: 1, completed_steps: [], answers: {}, completed_at: null },
    } as never);
    vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mockResolvedValue({
      data: { current_step: 2, completed_steps: [1], answers: {} },
    } as never);
    vi.mocked(savePreferencesApiV1OrganizationsPreferencesPut).mockResolvedValue({ data: { timezone: "Asia/Kolkata" } } as never);
    vi.mocked(createWorkflowApiV1WorkflowCreateDefinitionPost).mockResolvedValue({ data: { id: 54 } } as never);
    vi.mocked(finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost).mockResolvedValue({
      data: { completed_at: "2026-12-10T00:00:00Z" },
    } as never);
  });

  it("saves every step, creates a workflow, and routes to it without starting calls", async () => {
    render(<ProductSetupOnboardingPage />);
    await screen.findByRole("heading", { name: "Tell us about your business" });
    expect(screen.queryByRole("button", { name: /Save and exit/i })).not.toBeNull();

    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "Northstar Clinic" } });
    clickContinue();
    await screen.findByRole("heading", { name: "What kind of business?" });

    fireEvent.click(screen.getByRole("button", { name: "Healthcare" }));
    fireEvent.click(screen.getByRole("button", { name: /Clinics & practices/ }));
    fireEvent.change(screen.getByLabelText("Describe what your business does"), { target: { value: "A neighborhood dental clinic." } });
    clickContinue();
    await screen.findByRole("heading", { name: "What should the AI learn?" });

    fireEvent.change(screen.getByLabelText("What should your AI caller help with?"), { target: { value: "Customer support" } });
    fireEvent.change(screen.getByLabelText("What do you offer?"), { target: { value: "Dental checkups and cleaning." } });
    fireEvent.click(screen.getByRole("button", { name: "Answer common questions" }));
    clickContinue();
    await screen.findByRole("heading", { name: "Map your lead funnel" });
    expect(screen.getByRole("button", { name: /Built-in Fcoused CRM/ }).getAttribute("aria-pressed")).toBe("true");

    clickContinue();
    await screen.findByRole("heading", { name: "Channels and your first campaign" });
    expect(screen.queryByRole("heading", { name: /which CRM/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /HubSpot|Salesforce|Zoho CRM|Pipedrive|Set up later/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open WhatsApp connection settings/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp agent/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bulk email/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bulk SMS/ }));
    fireEvent.click(screen.getByRole("button", { name: /Facebook/ }));
    fireEvent.click(screen.getByRole("button", { name: /LinkedIn/ }));
    fireEvent.change(screen.getByLabelText("Facebook Page URL"), { target: { value: "facebook.com/maya-clinic" } });
    fireEvent.change(screen.getByLabelText("LinkedIn page"), { target: { value: "linkedin.com/company/mayaclinic" } });
    fireEvent.change(screen.getByLabelText("Campaign message (optional)"), { target: { value: "x".repeat(3001) } });
    clickContinue();
    await screen.findByText(/Shorten the campaign message to 3000 characters/);
    fireEvent.change(screen.getByLabelText("Campaign message (optional)"), { target: { value: "Book a clinic visit this week." } });
    clickContinue();
    await screen.findByRole("heading", { name: "Share a sample call flow" });
    expect(screen.queryByRole("button", { name: /Open model settings/i })).toBeNull();

    fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "Maya" } });
    fireEvent.change(screen.getByLabelText("3. If the caller is interested"), { target: { value: "Offer a clinic appointment." } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add an interested step" }));
    fireEvent.change(screen.getByLabelText("Extra interested step 1"), { target: { value: "Confirm the preferred day." } });
    clickContinue();
    await screen.findByRole("heading", { name: "Upload leads and your call script" });
    const script = new File(["Agent: Hi, this is Maya from Northstar Clinic.\nAsk: When did you last visit a dentist?"], "maya-script.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText("Choose script file"), { target: { files: [script] } });
    await screen.findByText("maya-script.txt");
    expect((screen.getByLabelText("Script") as HTMLTextAreaElement).value).toContain("When did you last visit a dentist?");
    clickContinue();
    await screen.findByRole("heading", { name: "Review the terms" });

    fireEvent.click(screen.getByRole("checkbox"));
    clickContinue();
    await screen.findByRole("heading", { name: "Go live" });
    fireEvent.click(screen.getByRole("button", { name: /Create agent/ }));

    await waitFor(() => expect(createWorkflowApiV1WorkflowCreateDefinitionPost).toHaveBeenCalledOnce());
    await waitFor(() => expect(finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost).toHaveBeenCalledOnce());
    expect(savePreferencesApiV1OrganizationsPreferencesPut).toHaveBeenCalledWith(expect.objectContaining({ body: { timezone: "Asia/Kolkata" } }));
    const workflowRequest = vi.mocked(createWorkflowApiV1WorkflowCreateDefinitionPost).mock.calls[0][0];
    expect(workflowRequest?.body?.name).toContain("Maya");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Healthcare");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Clinics & practices");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("What are you looking for help with?");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Offer a clinic appointment.");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Confirm the preferred day.");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("New → Contacted → Interested");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Voice call agent, WhatsApp agent, Bulk email, Bulk SMS");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).not.toContain("CRM preference");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("Call script provided by the business");
    expect(JSON.stringify(workflowRequest?.body?.workflow_definition)).toContain("When did you last visit a dentist?");
    const scriptSave = vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mock.calls.find(
      ([request]) => request?.body?.step === 7,
    )?.[0]?.body?.answers;
    expect(scriptSave).toMatchObject({ agent_script_name: "maya-script.txt" });
    const channelsSave = vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mock.calls.find(
      ([request]) => request?.body?.step === 5,
    )?.[0]?.body?.answers;
    expect(channelsSave).toMatchObject({
      selected_channels: ["voice_call", "whatsapp", "bulk_email", "bulk_sms", "facebook", "linkedin"],
    });
    expect(channelsSave).not.toHaveProperty("crm_provider");
    const crmSave = vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mock.calls.find(
      ([request]) => request?.body?.step === 4,
    )?.[0]?.body?.answers;
    expect(crmSave).toMatchObject({ crm_mode: "fcoused_builtin" });
    const campaignSave = vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mock.calls.find(
      ([request]) => request?.body?.step === 5,
    )?.[0]?.body?.answers;
    expect(campaignSave).toMatchObject({
      selected_channels: ["voice_call", "whatsapp", "bulk_email", "bulk_sms", "facebook", "linkedin"],
      facebook_page: "facebook.com/maya-clinic",
      linkedin_url: "linkedin.com/company/mayaclinic",
      objective: "lead_generation",
      launch_mode: "draft",
    });
    const termsSave = vi.mocked(saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut).mock.calls.find(
      ([request]) => request?.body?.step === 8,
    )?.[0]?.body?.answers;
    expect(termsSave).toMatchObject({
      accepted_terms: true,
      terms_url: "https://fcoused.com/terms-of-service",
      accepted_at: expect.any(String),
    });
    expect(push).toHaveBeenCalledWith("/overview?welcome=1&agent=54");
    // The campaign planned in Channels is saved as a draft with that step's values.
    expect(createChannelCampaign).toHaveBeenCalledWith(getAccessToken, expect.objectContaining({
      source: "onboarding",
      workflow_id: 54,
      channels: ["voice_call", "whatsapp", "bulk_email", "bulk_sms", "facebook", "linkedin"],
      message: "Book a clinic visit this week.",
      timezone: "Asia/Kolkata",
    }));
  });

  it("reads a PDF call script on the server and fills in the script", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: { current_step: 7, completed_steps: [1, 2, 3, 4, 5, 6], answers: { "1": { workspace_name: "Northstar" } }, completed_at: null },
    } as never);
    clientPost.mockResolvedValue({ data: { file_name: "Voice Agent Script.pdf", text: "Namaste! This is a short feedback call.", truncated: false } });

    render(<ProductSetupOnboardingPage />);
    await screen.findByRole("heading", { name: "Upload leads and your call script" });
    const pdf = new File(["%PDF-1.7"], "Voice Agent Script.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Choose script file"), { target: { files: [pdf] } });

    await screen.findByText("Voice Agent Script.pdf");
    expect((screen.getByLabelText("Script") as HTMLTextAreaElement).value).toBe("Namaste! This is a short feedback call.");
    expect(clientPost).toHaveBeenCalledWith(expect.objectContaining({
      url: "/api/v1/organizations/setup-onboarding/script-text",
      body: { file: pdf },
      headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
    }));
  });

  it("explains why an unreadable PDF script was rejected", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      data: { current_step: 7, completed_steps: [1, 2, 3, 4, 5, 6], answers: { "1": { workspace_name: "Northstar" } }, completed_at: null },
    } as never);
    clientPost.mockResolvedValue({ error: { detail: "No text was found in this file. If it is a scanned document, paste the script instead." } });

    render(<ProductSetupOnboardingPage />);
    await screen.findByRole("heading", { name: "Upload leads and your call script" });
    fireEvent.change(screen.getByLabelText("Choose script file"), { target: { files: [new File(["%PDF"], "scan.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByText(/scanned document, paste the script instead/)).toBeTruthy();
    expect((screen.getByLabelText("Script") as HTMLTextAreaElement).value).toBe("");
  });

  it("uploads a lead file through a signed URL and carries it into campaign setup", async () => {
    vi.mocked(getPresignedUploadUrlApiV1S3PresignedUploadUrlPost).mockResolvedValue({
      data: { upload_url: "https://upload.example.test/signed", file_key: "campaigns/7/leads.csv" },
    } as never);
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState({}, "", "/onboarding/setup");

    render(<ProductSetupOnboardingPage />);
    await screen.findByRole("heading", { name: "Tell us about your business" });
    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "Northstar" } });
    clickContinue();
    await screen.findByRole("heading", { name: "What kind of business?" });
    fireEvent.click(screen.getByRole("button", { name: "Healthcare" }));
    fireEvent.click(screen.getByRole("button", { name: /Clinics & practices/ }));
    clickContinue();
    await screen.findByRole("heading", { name: "What should the AI learn?" });
    fireEvent.change(screen.getByLabelText("What should your AI caller help with?"), { target: { value: "Customer support" } });
    clickContinue();
    await screen.findByRole("heading", { name: "Map your lead funnel" });
    clickContinue();
    await screen.findByRole("heading", { name: "Channels and your first campaign" });
    clickContinue();
    await screen.findByRole("heading", { name: "Share a sample call flow" });
    clickContinue();
    await screen.findByRole("heading", { name: "Upload leads and your call script" });

    const file = new File(["phone_number,parent_name\n+14155550123,Alex"], "leads.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText("Choose contact file"), { target: { files: [file] } });
    await screen.findByText("leads.csv");
    expect(fetchMock).toHaveBeenCalledWith("https://upload.example.test/signed", expect.objectContaining({ method: "PUT" }));
    clickContinue();
    await screen.findByRole("heading", { name: "Review the terms" });
    fireEvent.click(screen.getByRole("checkbox"));
    clickContinue();
    await screen.findByRole("heading", { name: "Go live" });
    fireEvent.click(screen.getByRole("button", { name: /Create agent/ }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/overview?welcome=1&agent=54"));
    expect(JSON.parse(sessionStorage.getItem("fcoused-onboarding-campaign") ?? "{}")).toMatchObject({
      workflow_id: 54,
      business_name: "Northstar",
      contact_file: { file_key: "campaigns/7/leads.csv", file_name: "leads.csv", source_type: "csv" },
    });
    vi.unstubAllGlobals();
  });

  it("clears an invalid local session and returns to setup after sign-in", async () => {
    vi.mocked(getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet).mockResolvedValue({
      error: { detail: "Invalid or expired token" },
    } as never);
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProductSetupOnboardingPage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
      expect(replace).toHaveBeenCalledWith(
        "/auth/login?reason=session-expired&next=%2Fonboarding%2Fsetup",
      );
    });

    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });
});
