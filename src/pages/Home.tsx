import { Row } from "./Catalog";
import type { Item } from "../catalog";
import {
  Activity,
  ArrowRight,
  ChevronRight,
  FileText,
  FolderCode,
  Globe2,
  Heart,
  Keyboard,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import Empty from "../components/Empty";
import type { Page } from "../types";
import Workspaces from "../components/Workspaces";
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
  launch: (item: Item) => void;
  reload: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const favorites = items.filter((r) => r.favorite).slice(0, 5);
  const recent = items
    .filter((r) => r.lastUsedAt)
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .slice(0, 8);
  const cards = [
    {
      title: "全部资源",
      icon: LayoutGrid,
      caption: "文件、目录与快捷入口",
      page: "resources",
    },
    {
      title: "我的项目",
      icon: FolderCode,
      caption: "专注于你的下一次构建",
      page: "projects",
    },
    {
      title: "网站收藏",
      icon: Globe2,
      caption: "常用文档与灵感",
      page: "websites",
    },
    {
      title: "本地工具",
      icon: Terminal,
      caption: "开发环境与 Agent",
      page: "tools",
    },
  ] as const;
  return (
    <>
      <Workspaces items={items} reload={reload} notify={notify} />
      <div className="summary-grid">
        {cards.map((card, i) => (
          <button
            className="summary-card"
            key={card.title}
            onClick={() => navigate(card.page)}
          >
            <span className={"metric-icon tone-" + i}>
              <card.icon size={18} />
            </span>
            <span className="metric-title">{card.title}</span>
            <strong>
              {
                [
                  items.length,
                  items.filter((r) => r.kind === "project").length,
                  items.filter((r) => r.kind === "web").length,
                  items.filter((r) => ["app", "command"].includes(r.kind))
                    .length,
                ][i]
              }
            </strong>
            <small>
              {card.caption}
              <ArrowRight size={13} />
            </small>
          </button>
        ))}
      </div>
      <div className="home-columns">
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
              全部资源
              <ArrowRight size={14} />
            </button>
          </div>
          {favorites.length ? (
            favorites.map((r) => (
              <Row key={r.id} item={r} launch={() => launch(r)} />
            ))
          ) : (
            <Empty
              title="为常用资源留个位置"
              text="收藏项目、目录和网站，下次打开更快一步。"
              icon={Heart}
            />
          )}
          <div className="surface-footer">
            <Keyboard size={15} />
            <span>试试按下</span>
            <kbd>{shortcut}</kbd>
            <span>随时唤起搜索</span>
          </div>
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Sparkles size={17} />
              开始使用
            </h2>
            <span className="subtle-badge">快速入口</span>
          </div>
          <div className="guide-content">
            <h3>一个入口，连接你的开发日常。</h3>
            <p>从整理第一个项目开始，逐步建立自己的工作空间。</p>
            {[
              {
                title: "整理你的项目",
                text: "添加目录，随时打开",
                page: "projects",
              },
              {
                title: "收好常用网站",
                text: "让开发文档触手可及",
                page: "websites",
              },
              {
                title: "调整为你的习惯",
                text: "主题、快捷键与显示偏好",
                page: "settings",
              },
            ].map((item, i) => (
              <button
                className="guide-link"
                key={item.page}
                onClick={() => navigate(item.page as Page)}
              >
                <span className="step-number">0{i + 1}</span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.text}</small>
                </div>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      </div>
      <section className="surface">
        <div className="section-heading">
          <h2>
            <Activity size={17} />
            最近使用
          </h2>
          <span className="muted small">按打开时间排序</span>
        </div>
        {recent.length ? (
          recent.map((r) => (
            <Row key={r.id} item={r} launch={() => launch(r)}>
              <small>
                {new Date(r.lastUsedAt * 1000).toLocaleDateString()}
              </small>
            </Row>
          ))
        ) : (
          <div className="recent-empty">
            <FileText size={19} />
            <span>还没有使用记录，去探索你的工作台吧。</span>
          </div>
        )}
      </section>
      <div className="privacy-footer">
        <ShieldCheck size={13} />
        本地存储 · 由你掌控<span>READY WHEN YOU ARE</span>
      </div>
    </>
  );
}
