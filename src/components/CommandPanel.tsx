import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Command, Search } from "lucide-react";
import Empty from "./Empty";
export default function CommandPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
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
        <span className="selected">全部资源</span>
        <span>名称 · 拼音 · 路径 · 标签</span>
      </div>
      <Empty
        title={query ? "没有找到匹配资源" : "输入关键词，快速开始"}
        text="资源搜索将在 P0 核心阶段接入。"
        icon={Search}
      />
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
