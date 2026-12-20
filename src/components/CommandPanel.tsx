import { Row } from "../pages/Catalog";
import { search, kinds, type Item } from "../catalog";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Command, Search } from "lucide-react";
import Empty from "./Empty";
export default function CommandPanel({
  open,
  onClose,
  items,
  launch,
}: {
  open: boolean;
  onClose: () => void;
  items: Item[];
  launch: (r: Item) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
  const [index, pick] = useState(0);
  const [kind, filter] = useState("");
  const [history, remember] = useState<string[]>([]);
  const rows = search(
    items.filter((x) => !kind || x.kind === kind),
    query,
  ).slice(0, 60);
  function choose(r: Item) {
    if (query.trim())
      remember((old) => [query, ...old.filter((x) => x !== query)].slice(0, 5));
    launch(r);
  }
  useEffect(() => {
    dialog.current
      ?.querySelector(".chosen")
      ?.scrollIntoView({ block: "nearest" });
  }, [index]);
  useEffect(() => pick(0), [kind, query, open]);
  useEffect(() => {
    if (open) {
      previous.current = document.activeElement as HTMLElement;
      dialog.current?.showModal();
      input.current?.focus();
    } else if (dialog.current?.open) {
      dialog.current.close();
      previous.current?.focus();
    }
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className="command-dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label="命令面板"
    >
      <div className="command-search">
        <Search size={23} />
        <input
          ref={input}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !rows.length) return;
            if (["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              pick(
                (index + (e.key === "ArrowUp" ? -1 : 1) + rows.length) %
                  rows.length,
              );
            }
            if (e.key === "Enter" && rows[index]) choose(rows[index]);
          }}
          aria-label="搜索所有资源"
          placeholder="你想打开什么？"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button aria-label="关闭命令面板" onClick={onClose}>
          <kbd>Esc</kbd>
        </button>
      </div>
      <div className="command-filter">
        <select
          aria-label="类型"
          value={kind}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">全部资源</option>
          {Object.entries(kinds).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <span>名称 · 拼音 · 路径 · 标签</span>
      </div>
      {!query && history.length > 0 && (
        <div className="tools-bar">
          {history.map((h) => (
            <button key={h} className="text-button" onClick={() => setQuery(h)}>
              {h.slice(0, 24)}
            </button>
          ))}
          <button className="text-button" onClick={() => remember([])}>
            清空历史
          </button>
        </div>
      )}
      <div className="matches">
        {rows.length ? (
          rows.map((r, i) => (
            <Row
              key={r.id}
              item={r}
              active={i === index}
              launch={() => choose(r)}
            />
          ))
        ) : (
          <Empty
            title="暂无匹配资源"
            text="可先到资源库中添加入口。"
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
        <span>↵ 打开</span>
        <span>
          <Command size={12} />
          CodePivot
        </span>
      </div>
    </dialog>
  );
}
