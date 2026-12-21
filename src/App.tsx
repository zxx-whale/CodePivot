import Desk from "./pages/Desk";
import { useEffect, useState } from "react";
import { runLaunch } from "./launch";
import {
  Check,
  ChevronRight,
  FolderCode,
  Globe2,
  HardDrive,
  Home as HomeIcon,
  LayoutGrid,
  LoaderCircle,
  Monitor,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, desktop } from "./services/api";
import {
  defaultPreferences,
  type AppInfo,
  type Page,
  type Preferences,
} from "./types";
import { readableError } from "./utils";
import Catalog from "./pages/Catalog";
import type { Item } from "./catalog";
import { call } from "./services/api";
import "./styles/library.css";
import Storage from "./pages/Storage";
import CommandPanel from "./components/CommandPanel";
import SceneTask from "./components/SceneTask";
import Home from "./pages/Home";
import Settings from "./pages/Settings";
const navigation = [
  { id: "home", title: "工作台", icon: HomeIcon },
  { id: "resources", title: "全部资源", icon: LayoutGrid },
  { id: "projects", title: "文件与目录", icon: FolderCode },
  { id: "websites", title: "网站与资料", icon: Globe2 },
  { id: "tools", title: "应用与命令", icon: Terminal },
  { id: "desk", title: "片段与保险箱", icon: ShieldCheck },
  { id: "storage", title: "磁盘与清理", icon: HardDrive },
] as const;

function CodePivotMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.5 5.5L11.5 12L5.5 18.5"
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 12H18.2"
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      <circle cx="18.5" cy="12" r="1.35" fill="#A9C0FF" />
    </svg>
  );
}

export default function App() {
  const [items, update] = useState<Item[]>([]);
  async function reload() {
    update(await call<Item[]>("resources"));
  }
  useEffect(() => {
    if (desktop) void reload().catch((e) => setError(readableError(e)));
  }, []);
  async function launch(r: Item, action = "open") {
    setPanel(false);
    setToast(`正在启动「${r.title}」`);
    try {
      const started = await runLaunch(
        `resource:${r.id}:${action}`,
        async () => {
          await call("open_resource", { id: r.id, action });
          await reload();
        },
      );
      setToast(started ? `已打开「${r.title}」` : "该入口正在启动，请稍候");
    } catch (e) {
      setError(readableError(e));
    }
  }
  const [page, setPage] = useState<Page>("home");
  const [prefs, setPrefs] = useState(defaultPreferences);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [loading, setLoading] = useState(desktop);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [panel, setPanel] = useState(false);
  const [importRequested, setImportRequested] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (desktop)
      void api
        .info()
        .then((value) => {
          setInfo(value);
          setPrefs(value.preferences);
          const requested = window.location.hash.slice(1);
          setPage(
            ([...navigation.map((n) => n.id), "settings"].includes(requested)
              ? requested
              : value.preferences.lastPage) as Page,
          );
        })
        .catch((e) => setError(readableError(e)))
        .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = prefs.theme;
    root.dataset.accent = prefs.accent;
    root.dataset.compact = String(prefs.compact);
    root.dataset.motion = prefs.reducedMotion ? "reduced" : "full";
    root.dataset.contrast = prefs.highContrast ? "high" : "normal";
  }, [prefs]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPanel((v) => !v);
      }
    };
    window.addEventListener("keydown", key);
    const unlisten = desktop
      ? listen<boolean>("command-panel", (event) =>
          setPanel((prev) => (event.payload ? !prev : true)),
        )
      : null;
    return () => {
      window.removeEventListener("keydown", key);
      void unlisten?.then((fn) => fn());
    };
  }, []);
  async function save(next: Preferences, notify = true) {
    if (!desktop) {
      setPrefs(next);
      if (notify) setToast("预览设置仅本次有效，持久化请使用桌面应用");
      return;
    }
    setSaving(true);
    try {
      const value = await api.savePreferences(next);
      setInfo(value);
      setPrefs(value.preferences);
      if (notify) setToast("设置已保存");
    } catch (e) {
      setError(readableError(e));
    } finally {
      setSaving(false);
    }
  }
  function navigate(next: Page) {
    setPage(next);
    window.location.hash = next;
    if (!saving) void save({ ...prefs, lastPage: next }, false);
  }
  useEffect(() => {
    const sync = () => {
      const next = window.location.hash.slice(1);
      if ([...navigation.map((n) => n.id), "settings"].includes(next))
        setPage(next as Page);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const title =
    page === "settings" ? "设置" : navigation.find((n) => n.id === page)?.title;
  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        跳到主内容
      </a>
      <aside className="sidebar" aria-label="主导航">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate("home");
          }}
          aria-label="CodePivot 首页"
        >
          <span className="brand-symbol">
            <CodePivotMark />
          </span>
          <span>
            CodePivot<small>码枢 · 工作台</small>
          </span>
        </a>
        <div className="sidebar-caption">
          日常使用 <span>LOCAL</span>
        </div>
        <nav>
          {navigation.map((item) => (
            <div key={item.id}>
              {item.id === "storage" && (
                <div className="sidebar-caption maintenance-label">
                  维护工具
                </div>
              )}
              <button
                key={item.id}
                aria-current={page === item.id ? "page" : undefined}
                className={"nav-item " + (page === item.id ? "active" : "")}
                title={item.title}
                aria-label={item.title}
                onClick={() => navigate(item.id)}
              >
                <item.icon size={18} />
                <span>{item.title}</span>
              </button>
            </div>
          ))}
        </nav>
        <div className="sidebar-note">
          <ShieldCheck size={18} />
          <strong>只属于你的工作台</strong>
          <p>
            资源与设置保存在本机
            <br />
            无需账号，无遥测
          </p>
          <span>
            <i />
            本地运行
          </span>
        </div>
        <div className="sidebar-bottom">
          <button
            className={"nav-item " + (page === "settings" ? "active" : "")}
            title="设置"
            aria-label="设置"
            aria-current={page === "settings" ? "page" : undefined}
            onClick={() => navigate("settings")}
          >
            <SettingsIcon size={18} />
            <span>设置</span>
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            我的空间
            <ChevronRight size={13} />
            <span>{title}</span>
          </div>
          <button className="global-search" onClick={() => setPanel(true)}>
            <Search size={15} />
            <span>搜索资源、场景与动作…</span>
            <kbd>Ctrl K</kbd>
          </button>
        </header>
        <main
          id="main-content"
          className={page === "home" ? "home-page" : undefined}
          tabIndex={-1}
        >
          {!desktop && (
            <div className="notice">
              <Monitor size={16} />
              浏览器界面预览。文件、数据库和系统能力仅在桌面应用中可用。
            </div>
          )}
          {error && (
            <div role="alert" className="notice error">
              <span>{error}</span>
              <button aria-label="关闭错误提示" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {info?.shortcutError && (
            <div role="alert" className="notice error">
              {info.shortcutError}
              <button onClick={() => navigate("settings")}>修改快捷键</button>
            </div>
          )}
          {loading ? (
            <div className="loading">
              <LoaderCircle className="spin" />
              正在连接本地数据库…
            </div>
          ) : (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">
                    {page === "home"
                      ? "CONTINUE WHERE YOU LEFT OFF"
                      : "LOCAL WORKSPACE"}
                  </div>
                  <h1>
                    {page === "home" ? (
                      <>
                        继续工作<span className="heading-dot">.</span>
                      </>
                    ) : (
                      title
                    )}
                  </h1>
                  <p>
                    {page === "home"
                      ? "场景、最近使用和常用入口都在这里。"
                      : page === "settings"
                        ? "让工作台融入你的工作习惯。"
                        : "集中管理常用入口，所有数据保存在本机。"}
                  </p>
                </div>
                {page === "home" && (
                  <button
                    className="button primary"
                    onClick={() => navigate("resources")}
                  >
                    <Plus size={16} />
                    管理资源
                  </button>
                )}
              </div>
              {page === "home" ? (
                <Home
                  items={items}
                  launch={launch}
                  navigate={navigate}
                  shortcut={prefs.shortcut}
                  reload={reload}
                  notify={setToast}
                />
              ) : page === "settings" ? (
                <Settings
                  items={items}
                  reload={reload}
                  info={info}
                  preferences={prefs}
                  saving={saving}
                  save={save}
                />
              ) : page === "desk" ? (
                <Desk />
              ) : page === "storage" ? (
                <Storage />
              ) : (
                <Catalog
                  key={page}
                  items={items}
                  page={page}
                  reload={reload}
                  launch={launch}
                  notify={setToast}
                  importRequested={importRequested}
                  onImportHandled={() => setImportRequested(false)}
                />
              )}
            </>
          )}
        </main>
      </div>
      <SceneTask reload={reload} notify={setToast} />
      <CommandPanel
        items={items}
        launch={launch}
        open={panel}
        onClose={() => setPanel(false)}
        reload={reload}
        notify={setToast}
        onError={setError}
        navigate={navigate}
        importBookmarks={() => {
          navigate("websites");
          setImportRequested(true);
        }}
      />
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
