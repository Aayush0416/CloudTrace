/**
 * Writes the cloud-side setup files in /infra from the code that defines what the collectors read.
 * Run `npm run cloud:policies` after changing a collector; tests/cloud-infra.test.ts fails if they drift.
 */
import { mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { setupGuide } from "../src/services/cloud/setup";

export const infraFiles = (): Record<string, string> => {
  const aws = setupGuide("aws");
  const pick = (name: string) => aws.artifacts.find((a) => a.filename === name)!.content.replace(/\n?$/, "\n");
  return {
    "aws/cloudtrace-readonly.yaml": pick("cloudtrace-readonly.yaml"),
    "aws/cloudtrace-readonly-policy.json": pick("cloudtrace-readonly-policy.json"),
    "aws/cloudtrace-trust-policy.json": pick("cloudtrace-trust-policy.json"),
  };
};

if (require.main === module) {
  const root = join(__dirname, "../../infra");
  for (const [f, content] of Object.entries(infraFiles())) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), content);
    console.log("wrote infra/" + f);
  }
}
