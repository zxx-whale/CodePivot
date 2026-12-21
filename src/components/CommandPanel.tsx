import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  File,
  Layers,
  MoreHorizontal,
  Search,
} from "lucide-react";
import { formPatch, initials, kinds, type Item } from "../catalog";
import {
  commandResults,
  resourceActions,
  type CommandResult,
} from "../commands";
import { call, desktop } from "../services/api";
import type { Page } from "../types";
import { readableError } from "../utils";
import { launchWorkspace, type Workspace } from "../workspaces";
import Empty from "./Empty";
import ResourceEditor from "./ResourceEditor";
import ResourceReferences from "./ResourceReferences";
import Workspaces from "./Workspaces";
import "../styles/commands.css";

type Props = {
  open: boolean;
  onClose: () => void;
  items: Item[];
  launch: (item: Item, action?: string) => void;
  reload: () => Promise<void>;
  notify: (message: string) => void;
  onError: (message: string) => void;
  navigate: (page: Page) => void;
  importBookmarks: () => void;
};

export default function CommandPanel({
  open,
  onClose,
  items,
  launch,
  reload,
  notify,
  onError,
  navigate,
  importBookmarks,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const composing = useRef(false);
  const executing = useRef(false);
  const [query, setQuery] = useState("");
  const [index, pick] = useState(0);
  const [kind, filter] = useState("");
  const [scenes, setScenes] = useState<Workspace[]>([]);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<CommandResult | null>(null);
  const [actionIndex, pickAction] = useState(0);
  const [draft, setDraft] = useState<Item | null>(null);
  const [references, setReferences] = useState<Item | null>(null);
  const [sceneRequest, setSceneRequest] = useState<Workspace | null>(null);
  const rows = commandResults(items, scenes, query, kind);
  const selected = rows[Math.min(index, rows.length - 1)];
  const actions =
    menu?.type === "resource"
      ? resourceActions(menu.item)
      : menu?.type === "scene"
        ? [
            {
              id: "open",
              title: menu.scene.snapshot ? "恢复场景" : "启动场景清单",
            },
            ...(menu.scene.snapshot
              ? [{ id: "arrange", title: "仅整理已打开窗口" }]
              : []),
            { id: "edit", title: "编辑场景" },
          ]
        : menu
          ? [{ id: "open", title: "执行" }]
          : [];
  const currentIndex = Math.min(
    menu ? actionIndex : index,
    (menu ? actions : rows).length - 1,
  );

  function restoreFocus() {
    const target = previous.current;
    if (target?.isConnected && !target.closest("dialog:not([open])"))
      target.focus();
    else document.getElementById("main-content")?.focus();
  }
  function dismiss() {
    dialog.current?.close();
    restoreFocus();
    onClose();
  }
  useEffect(() => {
    if (!open) {
      if (dialog.current?.open) {
        dialog.current.close();
        restoreFocus();
      }
      return;
    }
    previous.current = document.activeElement as HTMLElement;
    executing.current = false;
    composing.current = false;
    setQuery("");
    filter("");
    pick(0);
    setMenu(null);
    setError("");
    setScenes([]);
    dialog.current?.showModal();
    input.current?.focus();
    let alive = true;
    if (desktop)
      void call<Workspace[]>("workspaces").then(
        (value) => {
          if (alive) setScenes(value);
        },
        (reason) => {
          if (alive) setError("场景读取失败，" + readableError(reason));
        },
      );
    return () => {
      alive = false;
    };
  }, [open]);
  useEffect(() => {
    dialog.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [currentIndex, menu, query, kind]);

  function showActions(result: CommandResult) {
    setMenu(result);
    pickAction(0);
    input.current?.focus();
  }
  function execute(result: CommandResult, action = "open") {
    if (executing.current) return;
    executing.current = true;
    dismiss();
    if (result.type === "command") {
      if (result.command.id === "create-scene")
        setSceneRequest({ id: 0, name: "", ids: [] });
      else if (result.command.id === "import-bookmarks") importBookmarks();
      else navigate(result.command.page);
    } else if (result.type === "scene") {
      if (action === "edit")
        setSceneRequest({ ...result.scene, ids: [...result.scene.ids] });
      else
        void launchWorkspace(
          result.scene,
          items,
          reload,
          notify,
          action === "arrange" ? "arrange" : "restore",
        ).catch((reason) => onError(readableError(reason)));
    } else {
      const item = result.item;
      if (action === "edit") setDraft(item);
      else if (action === "references") setReferences(item);
      else if (action === "copy")
        void navigator.clipboard.writeText(item.target).then(
          () => notify(item.kind === "web" ? "已复制网址" : "已复制路径"),
          () => onError("无法访问剪贴板，请检查系统权限"),
        );
      else if (action === "favorite")
        void call("patch_resource", {
          id: item.id,
          changes: { favorite: !item.favorite },
        })
          .then(reload)
          .then(() => notify(item.favorite ? "已取消收藏" : "已收藏"))
          .catch((reason) => onError(readableError(reason)));
      else launch(item, action === "ide" ? "open" : action);
    }
  }

  return (
    <>
      <dialog
        ref={dialog}
        className="command-dialog"
        aria-label="命令面板"
        onCancel={(event) => {
          event.preventDefault();
          if (composing.current) return;
          if (menu) {
            setMenu(null);
            input.current?.focus();
          } else dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
        onKeyDown={(event) => {
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (menu) {
              setMenu(null);
              input.current?.focus();
            } else dismiss();
            return;
          }
          if (event.target !== input.current) return;
          const count = menu ? actions.length : rows.length;
          if (["ArrowUp", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            if (count) {
              const next =
                (Math.max(0, currentIndex) +
                  (event.key === "ArrowUp" ? -1 : 1) +
                  count) %
                count;
              if (menu) pickAction(next);
              else pick(next);
            }
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (menu && actions[currentIndex])
              execute(menu, actions[currentIndex].id);
            else if (selected && event.altKey) showActions(selected);
            else if (selected) execute(selected);
          }
        }}
      >
        <div className="command-search">
          <Search size={23} />
          <input
            ref={input}
            aria-label="搜索资源、场景与动作"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={
              currentIndex >= 0
                ? "command-option-" + (menu ? "action-" : "") + currentIndex
                : undefined
            }
            placeholder="搜索资源、场景与动作，输入 > 前往页面"
            value={query}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              pick(0);
              setMenu(null);
            }}
          />
          <button aria-label="关闭命令面板" onClick={dismiss}>
            <kbd>Esc</kbd>
          </button>
        </div>
        <div className="command-filter">
          {menu ? (
            <button
              className="text-button"
              onClick={() => {
                setMenu(null);
                input.current?.focus();
              }}
            >
              返回搜索结果
            </button>
          ) : (
            <select
              aria-label="类型"
              disabled={query.trimStart().startsWith(">")}
              value={kind}
              onChange={(event) => {
                filter(event.target.value);
                pick(0);
                input.current?.focus();
              }}
            >
              <option value="">全部结果</option>
              {Object.entries(kinds).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <span>
            {menu
              ? menu.title
              : query.trimStart().startsWith(">")
                ? "页面与命令"
                : "名称 · 拼音 · 路径 · 标签 · 场景"}
          </span>
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {menu?.type === "scene" && (
          <p className="command-hint">
            {menu.scene.snapshot
              ? "桌面快照可恢复应用和窗口位置。仅整理不会启动新进程，结果将在场景进度中显示。"
              : "此场景为旧启动清单，不含窗口布局。可在编辑页主动转换为桌面快照。"}
          </p>
        )}
        <div
          className="matches"
          id="command-results"
          role="listbox"
          aria-label={menu ? "可用动作" : "搜索结果"}
        >
          {menu ? (
            actions.map((action, i) => (
              <div
                key={action.id}
                id={"command-option-action-" + i}
                role="option"
                aria-selected={i === currentIndex}
                className="command-result"
              >
                <button tabIndex={-1} onClick={() => execute(menu, action.id)}>
                  <ChevronRight size={17} />
                  <strong>{action.title}</strong>
                </button>
              </div>
            ))
          ) : rows.length ? (
            rows.map((result, i) => (
              <div
                key={result.key}
                id={"command-option-" + i}
                role="option"
                aria-selected={i === currentIndex}
                className="command-result"
              >
                <button
                  tabIndex={-1}
                  title={result.title + "\n" + result.detail}
                  onClick={() => execute(result)}
                >
                  {result.type === "scene" ? (
                    <Layers size={18} />
                  ) : result.type === "command" ? (
                    <ChevronRight size={18} />
                  ) : (
                    <File size={18} />
                  )}
                  <span>
                    <strong>{result.title}</strong>
                    <small>{result.detail}</small>
                  </span>
                </button>
                <button
                  tabIndex={-1}
                  className="command-more"
                  aria-label={"可用动作 " + result.title}
                  onClick={() => {
                    pick(i);
                    showActions(result);
                  }}
                >
                  <MoreHorizontal size={18} />
                </button>
              </div>
            ))
          ) : (
            <Empty
              title="暂无匹配结果"
              text="试试名称、路径或输入 > 查找页面和命令。"
              icon={Search}
            />
          )}
        </div>
        <div className="command-footer">
          <span>
            <ArrowUp size={12} />
            <ArrowDown size={12} />
            选择
          </span>
          <span>↵ 执行</span>
          <span>Alt+Enter 动作</span>
          <span>Esc 返回</span>
        </div>
      </dialog>
      {draft && (
        <ResourceEditor
          key={draft.id}
          item={draft}
          items={items}
          onClose={() => setDraft(null)}
          onSave={async (item) => {
            const updated = {
              ...item,
              initials: await initials(item.title.trim()),
            };
            await call("patch_resource", {
              id: item.id,
              changes: formPatch(updated, draft),
            });
            setDraft(null);
            notify("已保存");
            await reload().catch((reason) =>
              onError("已保存，但刷新失败，" + readableError(reason)),
            );
          }}
        />
      )}
      {references && (
        <ResourceReferences
          item={references}
          onClose={() => setReferences(null)}
          notify={notify}
        />
      )}
      <Workspaces
        managerOnly
        items={items}
        request={sceneRequest}
        reload={reload}
        notify={notify}
      />
    </>
  );
}
