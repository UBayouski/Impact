import type { AsyncEvent } from "@forge/events";
import { Queue } from "@forge/events";
import { runAssessment } from "./actions";
import { isControlled } from "./confluence";
import { getSettings } from "./settings";
import type { AssessJob } from "./types";

const queue = new Queue<AssessJob>({ key: "impact-assessments" });

interface PageUpdatedEvent {
  /** Account id of the person who published the change. */
  atlassianId?: string;
  content?: { id?: string | number; type?: string; version?: { number?: number } };
}

/**
 * No `concurrency` key here: with `{ key: page, limit: 1 }` jobs pushed after the first one were
 * accepted but never delivered (seen 2026-12-04). Duplicates are harmless: runAssessment returns
 * the stored assessment when one exists for that version.
 */
export async function enqueue(job: AssessJob): Promise<void> {
  await queue.push({ body: job });
}

/** Confluence page published: if it is a controlled page, queue an impact assessment. Must stay fast. */
export async function onPageUpdated(event: PageUpdatedEvent): Promise<void> {
  const pageId = event.content?.id ? String(event.content.id) : undefined;
  if (!pageId || (event.content?.type && event.content.type !== "page")) return;
  const settings = await getSettings();
  if (!settings.enabled) return;
  if (!(await isControlled(pageId, settings))) return;
  const job: AssessJob = { pageId };
  const version = Number(event.content?.version?.number);
  if (Number.isInteger(version) && version > 0) job.version = version;
  if (event.atlassianId) job.changedBy = event.atlassianId;
  console.log(`[trigger] controlled page ${pageId} updated${job.version ? ` (v${job.version})` : ""}: assessment queued`);
  await enqueue(job);
}

/** Queue consumer. */
export async function assessWorker(event: AsyncEvent<AssessJob>): Promise<void> {
  const { pageId, version } = event.body;
  const started = Date.now();
  console.log(`[worker] page ${pageId}${version ? ` v${version}` : ""}: started`);
  await runAssessment(event.body);
  console.log(`[worker] page ${pageId}${version ? ` v${version}` : ""}: done in ${Date.now() - started} ms`);
}
