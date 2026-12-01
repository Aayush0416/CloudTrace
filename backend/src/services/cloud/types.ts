/** CloudTrace connects to AWS only. */
export type Provider = "aws";
export type Action = "read" | "write" | "admin";
export type Criticality = "low" | "medium" | "high" | "critical";
export type ResourceType = "compute" | "identity" | "storage" | "database" | "network" | "secret" | "api";
export type EdgeKind = "reaches" | "uses" | "assumes" | "can_access" | "connects_to" | "runs_on" | "exposed_to" | "contains" | "trusts";

/** Input shape of the analysis engine (see services/parser). The collector produces exactly this. */
export interface ResourceIn {
  id: string;
  provider: string;
  type: ResourceType;
  subtype: string;
  name: string;
  public: boolean;
  criticality: Criticality;
  properties: Record<string, unknown>;
  permissions: { action: Action; target: string }[];
  relationships: { type: EdgeKind; target: string }[];
}

/** A read call the collector could not make (usually a missing permission). The scan continues without that data. */
export interface Gap {
  api: string;
  reason: string;
}

export interface CollectResult {
  environment: { name: string; provider: Provider; resources: ResourceIn[] };
  warnings: string[];
  gaps: Gap[];
  stats: {
    discovered: number;
    included: number;
    omitted: number;
    byType: Record<string, number>;
    scope: string;
    durationMs: number;
  };
  /** The AWS identity the credentials resolved to, so the UI can show the person what they connected. */
  identity: string;
}
