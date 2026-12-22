import { Row } from "./Catalog";
import { relativeTime, type Item } from "../catalog";
import { useState } from "react";
import {
  Activity,
  ArrowRight,
  FileText,
  FolderOpen,
  Heart,
  Keyboard,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Empty from "../components/Empty";
import type { Page } from "../types";
import Workspaces from "../components/Workspaces";
import WorkflowPanel from "../components/Workflow";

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
  const empty = items.length === 0 && sceneCount === 0;

  return (
    <>
      <WorkflowPanel items={items} notify={notify} />
      <Workspaces
        items={items}
        reload={reload}
        notify={notify}
        onCount={setSceneCount}
      />
      <div className="home-columns home-priority">
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Activity size={17} />
              最近使用
            </h2>
            <span className="muted small">继续上次的工作</span>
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
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Heart size={17} />
              常用收藏
            </h2>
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
        </section>
      </div>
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
            全部资源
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
