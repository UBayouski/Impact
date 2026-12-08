import { invoke } from "@forge/bridge";
import type { TaskOutcome } from "../actions";
import type { AssessmentSummary, GraphSuggestion, IssueImpact } from "../resolvers";
import type { Assessment, AuditEntry, DecisionValue } from "../types";

type Done = { ok: boolean; reason?: string };

interface Api {
  getPageImpact: { in: void; out: { controlled: boolean; assessment?: Assessment; headline?: string; history?: AssessmentSummary[]; graph?: boolean; unassessed?: number } };
  getAssessment: { in: { id: string }; out: { assessment?: Assessment; graph?: boolean; error?: string } };
  listAssessments: { in: void; out: { assessments: AssessmentSummary[] } };
  getIssueImpact: { in: void; out: { impacts: IssueImpact[]; hidden?: number; error?: string } };
  assessNow: { in: { pageId?: string }; out: Done & { existing?: boolean; queued?: boolean } };
  createTasks: { in: { id: string; itemIds?: string[] }; out: Done & Partial<TaskOutcome> };
  decide: { in: { id: string; itemId: string; value: DecisionValue; note?: string }; out: Done };
  closeReview: { in: { id: string }; out: Done };
  reopenReview: { in: { id: string }; out: Done };
  getLog: { in: { id: string }; out: { entries: AuditEntry[]; verified: boolean; error?: string } };
  graphSuggestions: { in: { id: string }; out: { suggestions: GraphSuggestion[]; error?: string } };
  addItem: { in: { id: string; key: string }; out: Done };
}

/** Typed wrapper around invoke. */
export function call<K extends keyof Api>(fn: K, payload?: Api[K]["in"]): Promise<Api[K]["out"]> {
  return invoke(fn, payload ?? {}) as Promise<Api[K]["out"]>;
}

export type { Assessment, AssessmentSummary, AuditEntry, GraphSuggestion, IssueImpact };
