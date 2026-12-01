import { prisma } from "../db";
import { analyze } from "../analyze";
import { parseEnvironment } from "./parser";

export const summarize = (result: any) =>
  result
    ? {
        resources: result.resources.length,
        findings: result.findings.length,
        paths: result.paths.length,
        criticalPaths: result.paths.filter(
          (p: any) => p.risk.severity === "critical",
        ).length,
      }
    : null;

/**
 * Runs the deterministic pipeline on a project's environment and records the scan.
 * Shared by the manual "Run scan" button and cloud-connection sync so both behave identically.
 */
export async function runScan(projectId: string, environment: unknown) {
  const startedAt = new Date();
  const out = analyze(environment);
  const env = parseEnvironment(environment);
  const gn = new Map(out.graph.nodes.map((n) => [n.id, n]));
  const resources = env.resources.map((x) => ({
    subnet: gn.get(x.id)?.subnet,
    vpc: gn.get(x.id)?.vpc,
    id: x.id,
    name: x.name,
    type: x.type,
    subtype: x.subtype,
    public: x.public,
    criticality: x.criticality,
    findingCount: out.findings.filter((f) => f.resourceId === x.id).length,
    pathCount: out.paths.filter((a) => a.nodes.includes(x.id)).length,
  }));
  const summary = summarize({ ...out, resources });
  const scan = await prisma.scan.create({
    data: {
      projectId,
      startedAt,
      completedAt: new Date(),
      result: { ...out, resources } as any,
      summary: summary as any,
    },
  });
  return { scan, summary };
}
