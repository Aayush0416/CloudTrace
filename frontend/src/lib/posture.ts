import type { Severity } from "./types";

/**
 * Posture score: a simple, transparent project model (not an industry standard).
 * Start at 100 and subtract for each attack path by severity: critical 12, high 6, medium 2, low 0.5. Never below 0.
 * It answers "how much attack-path risk is there?", so removing paths always raises it.
 */
export const PATH_PENALTY: Record<Severity, number> = { critical: 12, high: 6, medium: 2, low: 0.5, info: 0 };

export function postureScore(pathsBySeverity: Partial<Record<Severity, number>>): number {
  const penalty = (Object.keys(PATH_PENALTY) as Severity[]).reduce((n, k) => n + (pathsBySeverity[k] ?? 0) * PATH_PENALTY[k], 0);
  return Math.round(Math.max(0, Math.min(100, 100 - penalty)));
}

export type Grade = "A" | "B" | "C" | "D" | "F";
export const gradeOf = (score: number): Grade => (score >= 90 ? "A" : score >= 80 ? "B" : score >= 65 ? "C" : score >= 50 ? "D" : "F");
export const gradeText: Record<Grade, string> = { A: "Strong", B: "Good", C: "Needs attention", D: "At risk", F: "Critical exposure" };
