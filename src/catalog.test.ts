import { expect, test } from "vitest";
import { fresh, search, initials } from "./catalog";
const project = {
  ...fresh("project"),
  title: "码枢开发",
  initials: await initials("码枢开发"),
  target: "F:\\资料 库",
  aliases: "pivot",
  tags: "工作",
  note: "开发者",
};
test("名称、首字母、别名、路径、备注、标签与模糊查询", () => {
  for (const q of [
    "码枢",
    "mskf",
    "pivot",
    "资料 库",
    "开发者",
    "工作",
    "码开",
  ])
    expect(search([project], q)).toHaveLength(1);
});
test("网址和收藏、频次、相关度", () => {
  const web = {
    ...fresh("web"),
    target: "https://example.org",
    title: "文档",
    favorite: true,
  };
  expect(search([project, web], "example")[0]).toBe(web);
  expect(search([project, web], "")[0]).toBe(web);
  expect(search([project, { ...project, uses: 2 }], "码枢")[0].uses).toBe(2);
  expect(
    search([project, { ...web, title: "码枢开发者" }], "码枢开发")[0],
  ).toBe(project);
});

test("五万条资源内按路径查找", () => {
  const data = Array.from({ length: 50000 }, (_, id) => ({
    ...project,
    id,
    target: "F:\\projects\\work-" + id,
  }));
  const start = performance.now();
  const hit = search(data, "work-49999");
  console.log("单次 50000 条内存查询耗时", performance.now() - start, "ms");
  expect(hit.map((r) => r.id)).toEqual([49999]);
});
