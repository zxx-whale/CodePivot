export type IntegrityIssue = {
  resourceId: number | null;
  sceneId: number | null;
  key: string;
  name: string;
  reason: string;
  fingerprint: string;
};
export function issueKey(issue: IntegrityIssue) {
  return JSON.stringify([issue.sceneId, issue.resourceId, issue.key]);
}
export function selectedSceneIssues(
  issues: IntegrityIssue[],
  selected: string[],
) {
  return issues.filter(
    (issue) => issue.sceneId !== null && selected.includes(issueKey(issue)),
  );
}
