import { describe, expect, it } from "vitest";
import { formatBytes, readableError } from "./utils";
describe("显示工具", () => {
  it("格式化空间大小", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1024 ** 3)).toBe("1.0 GB");
  });
  it("处理异常大小", () => {
    expect(formatBytes(-1)).toBe("未知");
    expect(formatBytes(NaN)).toBe("未知");
  });
  it("保留后端错误含义", () => {
    expect(readableError("目录不可用")).toBe("目录不可用");
    expect(readableError(new Error("测试错误"))).toBe("测试错误");
    expect(readableError(null)).toBe("操作未完成，请重试。");
  });
});
