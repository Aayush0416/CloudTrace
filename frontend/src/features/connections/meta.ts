import type { CloudProvider, Connection } from "../../lib/types";

export const PROVIDER_LABEL: Record<CloudProvider, string> = { aws: "AWS" };
export const PROVIDER_LONG: Record<CloudProvider, string> = { aws: "Amazon Web Services" };

export const STATUS_LABEL: Record<Connection["status"], string> = {
  pending: "Not synced yet",
  connected: "Connected",
  partial: "Partial: permissions missing",
  error: "Last sync failed",
};
export const STATUS_TONE: Record<Connection["status"], "muted" | "ok" | "med" | "crit"> = { pending: "muted", connected: "ok", partial: "med", error: "crit" };
