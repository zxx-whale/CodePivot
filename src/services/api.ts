import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppInfo, Preferences, WorkflowJob } from "../types";
export const desktop = isTauri();
export async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!desktop)
    throw new Error("此操作需要 Windows 桌面应用，请运行 pnpm desktop:dev。");
  return invoke<T>(command, args);
}
export const api = {
  info: () => call<AppInfo>("app_info"),
  savePreferences: (preferences: Preferences) =>
    call<AppInfo>("save_preferences", { preferences }),
  browserBookmarks: () =>
    call<{
      bookmarks: Array<{
        browser: string;
        title: string;
        url: string;
        category: string;
      }>;
      errors: string[];
    }>("browser_bookmarks"),
  workflowJobs: () => call<WorkflowJob[]>("workflow_jobs"),
  workflowCreate: (requirement: string, resourceId: number) =>
    call<WorkflowJob>("workflow_create", { requirement, resourceId }),
  workflowApprove: (id: string, note: string) =>
    call<WorkflowJob>("workflow_approve", { id, note }),
  workflowReject: (id: string, note: string) =>
    call<WorkflowJob>("workflow_reject", { id, note }),
  workflowRetry: (id: string) => call<WorkflowJob>("workflow_retry", { id }),
  workflowTrace: (id: string) => call<string>("workflow_trace", { id }),
};
