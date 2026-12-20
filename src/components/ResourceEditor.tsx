import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  categoryName,
  pathName,
  suggestedName,
  validWebsite,
  type Item,
} from "../catalog";
import { readableError } from "../utils";

export default function ResourceEditor({
  item,
  items,
  onSave,
  onClose,
}: {
  item: Item;
  items: Item[];
  onSave: (item: Item) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(item);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const basic = ["project", "app", "command", "web"].includes(draft.kind);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function pick(key: "target" | "program") {
    try {
      const path = await open({
        directory:
          key === "target" && ["project", "folder"].includes(draft.kind),
        multiple: false,
      });
      if (path)
        setDraft((value) => ({
          ...value,
          [key]: path,
          title:
            key === "target" && !value.title.trim()
              ? suggestedName(path, value.kind)
              : value.title,
        }));
    } catch (e) {
      setError(readableError(e));
    }
  }
  function field(
    key:
      | "title"
      | "target"
      | "program"
      | "category"
      | "subcategory"
      | "tags"
      | "aliases"
      | "note",
    label: string,
    choose = false,
  ) {
    return (
      <label>
        {label}
        <span className="input-group">
          <input
            aria-label={label}
            required={key === "title" || key === "target"}
            maxLength={key === "title" ? 512 : undefined}
            value={draft[key]}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
          />
          {choose && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void pick(key as "target" | "program")}
            >
              选择
            </button>
          )}
        </span>
      </label>
    );
  }
  const browsers = [
    ...new Set(
      items.filter((r) => r.kind === "web" && r.program).map((r) => r.program),
    ),
  ];
  return (
    <dialog
      ref={dialog}
      className="editor library"
      aria-labelledby="resource-editor-title"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          if (!draft.title.trim() || !draft.target.trim()) {
            setError("请填写名称和目标地址");
            return;
          }
          if (draft.kind === "web" && !validWebsite(draft.target.trim())) {
            setError(
              "网址无效，请填写 HTTP 或 HTTPS 网址，网址中不能包含账号密码",
            );
            return;
          }
          setBusy(true);
          try {
            await onSave(draft);
          } catch (error) {
            setError(readableError(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 id="resource-editor-title">{draft.id ? "编辑入口" : "添加入口"}</h2>
        <fieldset disabled={busy} className="editor-fields">
          {field("title", "名称")}
          {field(
            "target",
            draft.kind === "web" ? "网址" : "目标路径",
            draft.kind !== "web",
          )}
          {draft.kind === "web" && (
            <label>
              浏览器
              <span className="input-group">
                <select
                  aria-label="浏览器"
                  value={draft.program}
                  onChange={(e) =>
                    setDraft({ ...draft, program: e.target.value })
                  }
                >
                  <option value="">系统默认浏览器</option>
                  {[
                    ...new Set([...browsers, draft.program].filter(Boolean)),
                  ].map((path) => (
                    <option key={path} value={path}>
                      {pathName(path)} · {path}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="button"
                  onClick={() => void pick("program")}
                >
                  选择
                </button>
              </span>
            </label>
          )}
          {draft.kind !== "project" && (
            <label>
              分类
              <input
                aria-label="分类"
                list="resource-categories"
                value={draft.category}
                placeholder="未分类"
                onChange={(e) =>
                  setDraft({ ...draft, category: e.target.value })
                }
              />
              <datalist id="resource-categories">
                <option value="未分类" />
                {[...new Set(items.map((r) => categoryName(r.category)))]
                  .filter((v) => v !== "未分类")
                  .map((value) => (
                    <option key={value} value={value} />
                  ))}
              </datalist>
            </label>
          )}
          {!basic && (
            <>
              {field("subcategory", "子分类")}
              {field("tags", "标签")}
              {field("aliases", "别名")}
              {field("note", "备注")}
              <label>
                排序值
                <input
                  aria-label="排序值"
                  type="number"
                  value={draft.sortOrder}
                  onChange={(e) =>
                    setDraft({ ...draft, sortOrder: Number(e.target.value) })
                  }
                />
              </label>
            </>
          )}
        </fieldset>
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <div className="editor-actions">
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
