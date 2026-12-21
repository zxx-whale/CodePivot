import { describe, expect, it } from "vitest";
import {
  issueKey,
  selectedSceneIssues,
  type IntegrityIssue,
} from "./integrity";
describe("数据检查选择", () => {
  const issue: IntegrityIssue = {
    sceneId: 1,
    resourceId: 2,
    key: "3",
    name: "场景",
    reason: "缺失",
    fingerprint: "original",
  };
  it("区分资源问题和每个场景项", () => {
    expect(issueKey(issue)).not.toBe(issueKey({ ...issue, sceneId: null }));
    expect(issueKey(issue)).not.toBe(issueKey({ ...issue, key: "4" }));
  });
  it("批量清理只提交选中的场景项，保留并发校验内容", () => {
    const resource = { ...issue, sceneId: null };
    expect(
      selectedSceneIssues(
        [issue, resource],
        [issueKey(issue), issueKey(resource)],
      ),
    ).toEqual([issue]);
    expect(selectedSceneIssues([issue], [])).toEqual([]);
  });
});
