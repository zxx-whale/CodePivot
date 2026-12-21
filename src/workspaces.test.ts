import { afterEach, expect, test, vi } from "vitest";
import { fresh } from "./catalog";
import {
  capturedItem,
  launchWorkspace,
  removeReference,
  resourceItem,
  updateLayouts,
  withSnapshot,
  type Candidate,
} from "./workspaces";
import { call } from "./services/api";
import { runLaunch } from "./launch";

vi.mock("./services/api", () => ({ call: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const items = [1, 2].map((id) => ({
  ...fresh("file"),
  id,
  title: `文件 ${id}`,
  target: `C:\\测试\\${id}`,
}));
const scene = { id: 1, name: "场景", ids: [2, 999, 1] };
const candidate: Candidate = {
  key: "capture-1",
  title: "测试文档",
  exe: "C:\\test.exe",
  unsupported: null,
  layout: {
    rect: { x: 10, y: 20, width: 800, height: 600 },
    monitor: {
      name: "monitor",
      work: { x: 0, y: 0, width: 1920, height: 1040 },
      dpi: 96,
      primary: true,
    },
    maximized: false,
  },
};
function snapshotScene() {
  return withSnapshot(scene, {
    version: 1,
    items: [
      {
        ...capturedItem(candidate),
        resourceId: 1,
        args: ["中文 参数", ""],
        cwd: "C:\\test",
      },
      resourceItem(items[1]),
    ],
    timeoutMs: 60000,
    updatedAt: 0,
  });
}

test("快照引用由启动项派生，移除绑定项不会丢失其余布局", () => {
  const snapshot = snapshotScene();
  expect(snapshot.ids).toEqual([1, 2]);
  const updated = removeReference(snapshot, 2);
  expect(updated.ids).toEqual([1]);
  expect(updated.snapshot?.items[0].layout).toEqual(candidate.layout);
  expect(updated.snapshot?.items[0].args).toEqual(["中文 参数", ""]);
  expect(snapshot.snapshot?.items).toHaveLength(2);
});
test("更新位置保留参数、绑定和排序，仅接受唯一标题匹配", () => {
  const snapshot = snapshotScene();
  const next = {
    ...candidate,
    layout: {
      ...candidate.layout,
      rect: { x: 100, y: 200, width: 600, height: 400 },
    },
  };
  const updated = updateLayouts(snapshot, [next]);
  expect(updated.updated).toBe(1);
  expect(updated.workspace.snapshot?.items[0]).toEqual({
    ...snapshot.snapshot!.items[0],
    layout: next.layout,
  });
  expect(
    updateLayouts(snapshot, [next, { ...next, key: "second" }]).updated,
  ).toBe(0);
  expect(
    updateLayouts(snapshot, [{ ...next, title: "其他文档" }]).updated,
  ).toBe(0);
  expect(
    updateLayouts(snapshot, [{ ...next, unsupported: "权限不足" }]).updated,
  ).toBe(0);
});
test("捕获快照复制布局，原始预览不会被编辑污染", () => {
  const item = capturedItem(candidate);
  item.layout!.rect.x = 999;
  expect(candidate.layout.rect.x).toBe(10);
  expect(item.resourceId).toBeNull();
  expect(item.behavior).toBe("moveExisting");
});
test("快照恢复和仅整理分发全局任务，不调用旧清单启动", async () => {
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", { dispatchEvent });
  vi.stubGlobal(
    "CustomEvent",
    class {
      constructor(
        public type: string,
        public init: unknown,
      ) {}
    },
  );
  await launchWorkspace(snapshotScene(), items, vi.fn(), vi.fn(), "arrange");
  expect(dispatchEvent).toHaveBeenCalledOnce();
  expect(dispatchEvent.mock.calls[0][0].init.detail.mode).toBe("arrange");
  expect(call).not.toHaveBeenCalled();
});

test("场景按旧 ID 顺序启动、跳过缺失引用并刷新", async () => {
  vi.stubGlobal("window", { confirm: vi.fn(() => true) });
  const reload = vi.fn(async () => {});
  await launchWorkspace(scene, items, reload, vi.fn());
  expect(vi.mocked(call).mock.calls).toEqual([
    ["open_resource", { id: 2, action: "open" }],
    ["open_resource", { id: 1, action: "open" }],
  ]);
  expect(reload).toHaveBeenCalledOnce();
});

test("取消确认不启动也不刷新", async () => {
  vi.stubGlobal("window", { confirm: () => false });
  const reload = vi.fn(async () => {});
  await launchWorkspace(scene, items, reload, vi.fn());
  expect(call).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test("跨入口并发场景任务只执行一份", async () => {
  vi.stubGlobal("window", { confirm: vi.fn(() => true) });
  let release!: () => void;
  vi.mocked(call).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const reload = vi.fn(async () => {});
  const first = launchWorkspace(scene, items, reload, vi.fn());
  const notify = vi.fn();
  await launchWorkspace({ ...scene, id: 2 }, items, reload, notify);
  expect(notify).toHaveBeenCalledWith("场景正在启动，请稍候");
  expect(call).toHaveBeenCalledTimes(1);
  release();
  await first;
});

test("失败逐项报告并继续后续入口，运行锁随后释放", async () => {
  vi.stubGlobal("window", { confirm: () => true });
  vi.mocked(call).mockRejectedValueOnce(new Error("路径失效"));
  await expect(
    launchWorkspace(
      scene,
      items,
      vi.fn(async () => {}),
      vi.fn(),
    ),
  ).rejects.toThrow("文件 2（路径失效）");
  expect(call).toHaveBeenCalledTimes(2);
  await launchWorkspace(
    { ...scene, ids: [1] },
    items,
    vi.fn(async () => {}),
    vi.fn(),
  );
  expect(call).toHaveBeenCalledTimes(3);
});

test("场景与单个资源共用启动锁", async () => {
  vi.stubGlobal("window", { confirm: () => true });
  let release!: () => void;
  const resource = runLaunch(
    "resource:1:open",
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  try {
    await expect(
      launchWorkspace(
        { ...scene, ids: [1] },
        items,
        vi.fn(async () => {}),
        vi.fn(),
      ),
    ).rejects.toThrow("已在启动中，已跳过");
    expect(call).not.toHaveBeenCalled();
  } finally {
    release();
    await resource;
  }
});
