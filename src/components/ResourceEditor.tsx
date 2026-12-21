import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  categoryName,
  pathName,
  suggestedName,
  validWebsite,
  parseArgs,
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
  const [argsText, setArgsText] = useState(item.args.join("\n"));
  const [argsEdited, setArgsEdited] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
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
  async function pickOptional(key: "cwd" | "program" | "terminal") {
    try {
      const path = await open({
        directory: key === "cwd",
        multiple: false,
      });
      if (path) setDraft((value) => ({ ...value, [key]: path }));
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
      | "note"
      | "site",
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
            const args =
              draft.kind === "app" || draft.kind === "command"
                ? parseArgs(argsText, item.args, argsEdited)
                : draft.args;
            if (
              (argsEdited || !draft.id) &&
              args.some((value) => /[\0\r\n]/.test(value))
            ) {
              setError("启动参数不能包含空字符或换行");
              return;
            }
            await onSave({ ...draft, args });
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
          {["app", "command", "web"].includes(draft.kind) && (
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
          {["project", "folder"].includes(draft.kind) && (
            <details className="startup-settings">
              <summary>启动设置</summary>
              <p className="field-hint">
                可选配置 IDE、终端和项目常用网站。没有配置 IDE
                时仍可用系统默认方式打开目录。
              </p>
              <label>
                IDE 程序路径
                <span className="input-group">
                  <input
                    aria-label="IDE 程序路径"
                    value={draft.program}
                    onChange={(e) =>
                      setDraft({ ...draft, program: e.target.value })
                    }
                    placeholder="例如 C:\\Program Files\\Microsoft VS Code\\Code.exe"
                  />
                  <button
                    type="button"
                    className="button"
                    onClick={() => void pickOptional("program")}
                  >
                    选择
                  </button>
                </span>
              </label>
              <label>
                终端程序路径
                <span className="input-group">
                  <input
                    aria-label="终端程序路径"
                    value={draft.terminal}
                    onChange={(e) =>
                      setDraft({ ...draft, terminal: e.target.value })
                    }
                    placeholder="可选，例如 Windows Terminal"
                  />
                  <button
                    type="button"
                    className="button"
                    onClick={() => void pickOptional("terminal")}
                  >
                    选择
                  </button>
                </span>
              </label>
              {field("site", "项目常用网站")}
            </details>
          )}
          {(draft.kind === "app" || draft.kind === "command") && (
            <details className="startup-settings">
              <summary>启动设置</summary>
              <p className="field-hint">
                每行一个参数。参数会原样传给程序，不经过命令解释器。请勿填写密码、Token
                或密钥。
                空行会作为空字符串参数保留，清空文本表示不传参数。快捷方式和脚本使用系统打开方式，不支持此处参数和工作目录。
              </p>
              <label>
                工作目录
                <span className="input-group">
                  <input
                    aria-label="工作目录"
                    value={draft.cwd}
                    onChange={(e) =>
                      setDraft({ ...draft, cwd: e.target.value })
                    }
                    placeholder="可选"
                  />
                  <button
                    type="button"
                    className="button"
                    onClick={() => void pickOptional("cwd")}
                  >
                    选择
                  </button>
                </span>
              </label>
              <label>
                启动参数
                <textarea
                  aria-label="启动参数"
                  rows={4}
                  value={argsText}
                  onChange={(e) => {
                    setArgsText(e.target.value);
                    setArgsEdited(true);
                  }}
                  placeholder="每行一个参数"
                />
              </label>
            </details>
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
