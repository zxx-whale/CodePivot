import { Row } from "./Catalog";
import { relativeTime, type Item } from "../catalog";
import { useState } from "react";
import {
  History,
  ArrowRight,
  FileText,
  FolderOpen,
  Heart,
  Keyboard,
  Layers,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";
import Empty from "../components/Empty";
import type { Page } from "../types";
import Workspaces from "../components/Workspaces";
import WorkflowPanel from "../components/Workflow";

const tabs = [
  { id: "workflow", title: "需求下发", icon: Workflow },
  { id: "workspace", title: "场景布置", icon: Layers },
  { id: "favorites", title: "常用收藏", icon: Heart },
  { id: "recent", title: "最近使用", icon: History },
] as const;

type HomeTab = (typeof tabs)[number]["id"];

export default function Home({
  navigate,
  shortcut,
  items,
  launch,
  reload,
  notify,
}: {
  navigate: (page: Page) => void;
  shortcut: string;
  items: Item[];
  launch: (item: Item, action?: string) => void;
  reload: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const favorites = items.filter((r) => r.favorite).slice(0, 6);
  const recent = [...items]
    .filter((r) => r.lastUsedAt)
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .slice(0, 8);
  const [sceneCount, setSceneCount] = useState<number | null>(null);
  const [homeTab, setHomeTab] = useState<HomeTab>("workflow");
  const empty = items.length === 0 && sceneCount === 0;

  return (
    <>
      <section className="home-tabs surface" aria-label="工作台模块">
        <div className="home-tab-list" role="tablist" aria-label="工作台视图">
          {tabs.map(({ id, title, icon: Icon }, index) => (
            <button
              key={id}
              role="tab"
              id={`home-${id}-tab`}
              aria-selected={homeTab === id}
              aria-controls={`home-${id}-panel`}
              tabIndex={homeTab === id ? 0 : -1}
              onClick={() => setHomeTab(id)}
              onKeyDown={(event) => {
                let next: number;
                switch (event.key) {
                  case "ArrowLeft":
                    next = (index + tabs.length - 1) % tabs.length;
                    break;
                  case "ArrowRight":
                    next = (index + 1) % tabs.length;
                    break;
                  case "Home":
                    next = 0;
                    break;
                  case "End":
                    next = tabs.length - 1;
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                const tab = tabs[next];
                setHomeTab(tab.id);
                document.getElementById(`home-${tab.id}-tab`)?.focus();
              }}
            >
              <Icon size={17} aria-hidden="true" />
              {title}
            </button>
          ))}
        </div>
        <div
          id="home-workflow-panel"
          role="tabpanel"
          aria-labelledby="home-workflow-tab"
          hidden={homeTab !== "workflow"}
        >
          <WorkflowPanel items={items} notify={notify} />
        </div>
        <div
          id="home-workspace-panel"
          role="tabpanel"
          aria-labelledby="home-workspace-tab"
          hidden={homeTab !== "workspace"}
        >
          <Workspaces
            items={items}
            reload={reload}
            notify={notify}
            onCount={setSceneCount}
          />
        </div>
        <div
          id="home-favorites-panel"
          role="tabpanel"
          aria-labelledby="home-favorites-tab"
          hidden={homeTab !== "favorites"}
        >
          <div className="home-list-bar">
            <span>{favorites.length} 项</span>
            <button
              className="text-button"
              onClick={() => navigate("resources")}
            >
              查看全部
              <ArrowRight size={14} />
            </button>
          </div>
          {favorites.length ? (
            favorites.map((r) => (
              <Row
                key={r.id}
                item={r}
                launch={() => launch(r)}
                onAction={(action) => launch(r, action)}
                notify={notify}
              />
            ))
          ) : (
            <Empty
              title="为常用入口留个位置"
              text="在资源菜单中收藏项目、目录、网站或应用。"
              icon={Heart}
            />
          )}
        </div>
        <div
          id="home-recent-panel"
          role="tabpanel"
          aria-labelledby="home-recent-tab"
          hidden={homeTab !== "recent"}
          tabIndex={recent.length ? undefined : 0}
        >
          <div className="home-list-bar">
            <span>{recent.length} 项</span>
            <span>继续上次的工作</span>
          </div>
          {recent.length ? (
            recent.map((r) => (
              <Row
                key={r.id}
                item={r}
                launch={() => launch(r)}
                onAction={(action) => launch(r, action)}
                notify={notify}
              >
                <small
                  className="recent-time"
                  title={new Date(r.lastUsedAt * 1000).toLocaleString()}
                >
                  {relativeTime(r.lastUsedAt)}
                </small>
              </Row>
            ))
          ) : (
            <div className="recent-empty">
              <FileText size={19} />
              <span>打开过的文件、目录、网站和应用会出现在这里。</span>
            </div>
          )}
          <div className="surface-footer">
            <Keyboard size={15} />
            <span>按下</span>
            <kbd>{shortcut}</kbd>
            <span>搜索资源或执行动作</span>
          </div>
        </div>
      </section>
      {empty && (
        <section className="surface first-run-guide">
          <div className="section-heading">
            <h2>
              <Sparkles size={17} />
              开始使用
            </h2>
            <span className="subtle-badge">三步准备工作台</span>
          </div>
          <div className="guide-content">
            <h3>把每天要用的入口集中起来。</h3>
            <p>添加一个目录、网站或应用，之后从工作台快速打开。</p>
            {[
              ["添加文件与目录", "保存课程资料、项目和常用文件", "projects"],
              ["添加网站与资料", "收好文档、会议页面和常用网址", "websites"],
              ["调整工作台", "设置主题、快捷键和显示习惯", "settings"],
            ].map(([title, text, page], index) => (
              <button
                className="guide-link"
                key={page}
                onClick={() => navigate(page as Page)}
              >
                <span className="step-number">0{index + 1}</span>
                <div>
                  <strong>{title}</strong>
                  <small>{text}</small>
                </div>
                <ArrowRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
      {!empty && (
        <div className="home-shortcuts" aria-label="快速入口">
          <button onClick={() => navigate("resources")}>
            <LayoutGrid size={15} />
            资源管理
          </button>
          <button onClick={() => navigate("projects")}>
            <FolderOpen size={15} />
            文件与目录
          </button>
          <span>
            <ShieldCheck size={14} />
            数据保存在本机
          </span>
        </div>
      )}
    </>
  );
}
