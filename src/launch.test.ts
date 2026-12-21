import { expect, test } from "vitest";
import { runLaunch } from "./launch";

test("同资源同动作的并发请求只执行一次，完成后允许重试", async () => {
  let release!: () => void;
  let calls = 0;
  const first = runLaunch("resource:1:open", async () => {
    calls++;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  expect(
    await runLaunch("resource:1:open", async () => {
      calls++;
    }),
  ).toBe(false);
  expect(
    await runLaunch("resource:1:locate", async () => {
      calls++;
    }),
  ).toBe(true);
  release();
  expect(await first).toBe(true);
  expect(
    await runLaunch("resource:1:open", async () => {
      calls++;
    }),
  ).toBe(true);
  expect(calls).toBe(3);
});

test("失败后释放场景锁", async () => {
  await expect(
    runLaunch("scene", async () => {
      throw Error("启动失败");
    }),
  ).rejects.toThrow("启动失败");
  expect(await runLaunch("scene", async () => {})).toBe(true);
});
