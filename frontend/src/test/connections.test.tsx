import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn(), post = vi.fn();
vi.mock("../lib/api", () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: vi.fn() },
  errorInfo: (e: any) => ({ message: e?.response?.data?.error ?? e?.message ?? "error" }),
}));

import ConnectDialog from "../features/connections/ConnectDialog";
import ReportView from "../features/connections/ReportView";

const guide = {
  provider: "aws", title: "Amazon Web Services", summary: "Create one read-only IAM role.", steps: ["Create the stack", "Copy the RoleArn"],
  reads: ["Security-group rules"], never: ["Read secret values"], externalId: "ct-abc123abc123abc123abc123abc12345", trustedAccountId: "999988887777", encryptionAvailable: true,
  artifacts: [{ label: "CloudFormation template", filename: "cloudtrace-readonly.yaml", language: "yaml", content: "AWSTemplateFormatVersion: x" }],
};
const report = { identity: "arn:aws:sts::1:assumed-role/CloudTraceReadOnly/s", stats: { discovered: 30, included: 30, omitted: 0, byType: { compute: 4, storage: 3 }, scope: "111122223333 · us-east-1", durationMs: 90 }, gaps: [{ api: "rds:DescribeDBInstances", reason: "AccessDenied" }], warnings: ["Conditions are not evaluated"] };
const wrap = (ui: JSX.Element) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { get.mockReset(); post.mockReset(); get.mockResolvedValue({ data: guide }); });

describe("ReportView", () => {
  it("shows what was found, the exact missing permissions and the caveats", () => {
    render(<ReportView report={report} />);
    expect(screen.getByText("111122223333 · us-east-1")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/1 permission is missing/);
    expect(screen.getByText("rds:DescribeDBInstances")).toBeTruthy();
    expect(screen.getByText(/1 note about this analysis/)).toBeTruthy();
    expect(screen.getByLabelText("Resources by type").textContent).toMatch(/4 compute/);
  });
});

describe("ConnectDialog", () => {
  it("walks through setup instructions to a tested connection, and only allows saving after a test", async () => {
    wrap(<ConnectDialog projectId="p1" hasEnvironment={false} onClose={() => {}} />);
    await screen.findByText("Create one read-only IAM role.");
    expect(screen.getByText(guide.externalId)).toBeTruthy(); // the id to paste into the cloud template
    expect(screen.getByText("999988887777")).toBeTruthy();
    expect(screen.getByText("cloudtrace-readonly.yaml")).toBeTruthy();
    fireEvent.click(screen.getByText("I have set this up, continue"));

    const test = screen.getByRole("button", { name: "Test connection" });
    const save = screen.getByRole("button", { name: "Save" });
    expect((test as HTMLButtonElement).disabled).toBe(true); // role ARN still empty
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Save and sync" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Role ARN"), { target: { value: "arn:aws:iam::123456789012:role/CloudTraceReadOnly" } });
    post.mockResolvedValueOnce({ data: report });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText(/1 permission is missing/);
    expect(post).toHaveBeenCalledWith("/projects/p1/connections/test", expect.objectContaining({ provider: "aws", config: expect.objectContaining({ authType: "role", externalId: guide.externalId, regions: ["us-east-1"] }) }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));

    // editing anything invalidates the test, because the result no longer describes what would be saved
    fireEvent.change(screen.getByLabelText("Role ARN"), { target: { value: "arn:aws:iam::123456789012:role/Other" } });
    expect(screen.queryByText(/1 permission is missing/)).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the server's reason when the test fails", async () => {
    wrap(<ConnectDialog projectId="p1" hasEnvironment={false} onClose={() => {}} />);
    await screen.findByText("Create one read-only IAM role.");
    fireEvent.click(screen.getByText("I have set this up, continue"));
    fireEvent.change(screen.getByLabelText("Role ARN"), { target: { value: "arn:aws:iam::123456789012:role/CloudTraceReadOnly" } });
    post.mockRejectedValueOnce({ response: { data: { error: "AWS refused to let CloudTrace assume the role." } } });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/assume the role/);
  });

  it("masks access keys and warns when the server cannot store them", async () => {
    get.mockResolvedValue({ data: { ...guide, encryptionAvailable: false } });
    wrap(<ConnectDialog projectId="p1" hasEnvironment={false} onClose={() => {}} />);
    await screen.findByText("Create one read-only IAM role.");
    fireEvent.click(screen.getByText("I have set this up, continue"));
    fireEvent.click(screen.getByLabelText("Access keys"));
    expect((screen.getByLabelText("Secret access key") as HTMLInputElement).type).toBe("password");
    expect(screen.getByRole("alert").textContent).toMatch(/CONNECTION_KEY/);
  });

  it("is AWS only: there is no cloud to choose and no other provider's form", async () => {
    wrap(<ConnectDialog projectId="p1" hasEnvironment={false} onClose={() => {}} />);
    await screen.findByText("Create one read-only IAM role.");
    expect(screen.getByRole("dialog", { name: "Connect an AWS account" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Azure|Google Cloud|GCP/i);
    expect(get).toHaveBeenCalledWith("/projects/p1/connections/setup/aws");
  });

  it("asks before replacing an imported environment", async () => {
    wrap(<ConnectDialog projectId="p1" hasEnvironment onClose={() => {}} />);
    await screen.findByText("Create one read-only IAM role.");
    fireEvent.click(screen.getByText("I have set this up, continue"));
    fireEvent.change(screen.getByLabelText("Role ARN"), { target: { value: "arn:aws:iam::123456789012:role/CloudTraceReadOnly" } });
    post.mockResolvedValueOnce({ data: report });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await screen.findByText(/already has an imported environment/);
    expect((screen.getByRole("button", { name: "Save and sync" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /already has an imported environment/ }));
    expect((screen.getByRole("button", { name: "Save and sync" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
