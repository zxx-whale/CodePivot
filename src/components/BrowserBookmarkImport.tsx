import { useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, Globe2, LoaderCircle, Square, X } from "lucide-react";
import { api } from "../services/api";
import { readableError } from "../utils";

export type BrowserBookmark = {
  browser: string;
  title: string;
  url: string;
  category: string;
};

export default function BrowserBookmarkImport({
  existingUrls,
  onImport,
  onClose,
}: {
  existingUrls: string[];
  onImport: (bookmarks: BrowserBookmark[]) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const existingKey = JSON.stringify(existingUrls.map(normalizeUrl).sort());
  const existing = useMemo(
    () => new Set<string>(JSON.parse(existingKey)),
    [existingKey],
  );
  const unique = useMemo(() => {
    const seen = new Set(existing);
    return bookmarks.map((item) => {
      const duplicate = seen.has(normalizeUrl(item.url));
      seen.add(normalizeUrl(item.url));
      return { ...item, duplicate };
    });
  }, [bookmarks, existing]);

  useEffect(() => {
    dialog.current?.showModal();
    void api
      .browserBookmarks()
      .then((result) => {
        setBookmarks(result.bookmarks);
        setErrors(result.errors);
        setSelected(
          new Set(
            result.bookmarks
              .filter((item) => !existing.has(normalizeUrl(item.url)))
              .map((item) => item.browser + "\0" + item.url),
          ),
        );
      })
      .catch((reason) => setError(readableError(reason)))
      .finally(() => setLoading(false));
    return () => dialog.current?.close();
  }, [existing]);

  function key(item: BrowserBookmark) {
    return item.browser + "\0" + item.url;
  }
  function toggle(item: BrowserBookmark) {
    const id = key(item);
    setSelected((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  async function submit() {
    const items = unique
      .filter((item) => !item.duplicate && selected.has(key(item)))
      .map(({ duplicate: _duplicate, ...item }) => item);
    if (!items.length) return;
    setBusy(true);
    setError("");
    try {
      await onImport(items);
      onClose();
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setBusy(false);
    }
  }
  const available = unique.filter((item) => !item.duplicate);
  const allSelected =
    available.length > 0 && available.every((item) => selected.has(key(item)));

  return (
    <dialog
      ref={dialog}
      className="editor library bookmark-dialog"
      aria-labelledby="bookmark-import-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <h2 id="bookmark-import-title">导入浏览器收藏</h2>
      <p>收藏仅从本机浏览器读取，重复网址会自动跳过。</p>
      {errors.length > 0 && (
        <div className="bookmark-errors" role="status">
          {errors.map((message, index) => (
            <small key={index}>{message}</small>
          ))}
        </div>
      )}
      {loading ? (
        <div className="bookmark-loading">
          <LoaderCircle className="spin" size={18} />
          正在读取本地收藏…
        </div>
      ) : error ? (
        <p className="danger" role="alert">
          {error}
        </p>
      ) : unique.length === 0 ? (
        <div className="bookmark-empty">
          <Globe2 size={24} />
          <span>没有找到可导入的网站收藏</span>
        </div>
      ) : (
        <>
          <div className="bookmark-select-all">
            <button
              type="button"
              className="text-button"
              disabled={busy || !available.length}
              onClick={() =>
                setSelected(
                  allSelected ? new Set() : new Set(available.map(key)),
                )
              }
            >
              {allSelected ? <CheckSquare size={16} /> : <Square size={16} />}
              {allSelected ? "取消全选" : "全选可导入项"}
            </button>
            <small>
              {available.length} 个可导入 · {unique.length - available.length}{" "}
              个重复
            </small>
          </div>
          <div className="bookmark-list">
            {unique.map((item) => (
              <label
                className={
                  "bookmark-item " + (item.duplicate ? "is-duplicate" : "")
                }
                key={key(item)}
              >
                <input
                  type="checkbox"
                  disabled={busy || item.duplicate}
                  checked={!item.duplicate && selected.has(key(item))}
                  onChange={() => toggle(item)}
                />
                <span className="bookmark-copy">
                  <b title={item.title}>{item.title}</b>
                  <small title={item.url}>{item.url}</small>
                </span>
                <em
                  title={[item.browser, item.category]
                    .filter(Boolean)
                    .join(" · ")}
                >
                  {[item.browser, item.category].filter(Boolean).join(" · ") ||
                    item.browser}
                </em>
                {item.duplicate && (
                  <small className="bookmark-duplicate">已存在</small>
                )}
              </label>
            ))}
          </div>
        </>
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
        <button
          type="button"
          className="button primary"
          disabled={busy || loading || error !== "" || !selected.size}
          onClick={() => void submit()}
        >
          {busy ? "导入中…" : `导入已选 (${selected.size})`}
        </button>
        <button
          type="button"
          className="bookmark-close"
          aria-label="关闭导入窗口"
          disabled={busy}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
    </dialog>
  );
}

function normalizeUrl(value: string) {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}
