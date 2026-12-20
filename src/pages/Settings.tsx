import { useEffect, useState } from "react";
import { Check, Database, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import type { AppInfo, Preferences } from "../types";
export default function Settings({
  info,
  preferences: p,
  saving,
  save,
}: {
  info: AppInfo | null;
  preferences: Preferences;
  saving: boolean;
  save: (p: Preferences) => Promise<void>;
}) {
  const [shortcut, setShortcut] = useState(p.shortcut);
  useEffect(() => setShortcut(p.shortcut), [p.shortcut]);
  return (
    <>
      <section className="surface settings-section">
        <h2>外观与显示</h2>
        <div className="setting-row">
          <div>
            <strong>主题</strong>
            <p>选择外观，或跟随 Windows 系统设置。</p>
          </div>
          <div className="segmented">
            {(
              [
                { value: "light", title: "浅色", icon: Sun },
                { value: "dark", title: "深色", icon: Moon },
                { value: "system", title: "跟随系统", icon: Monitor },
              ] as const
            ).map((t) => (
              <button
                key={t.value}
                disabled={saving}
                aria-pressed={p.theme === t.value}
                className={p.theme === t.value ? "selected" : ""}
                onClick={() => void save({ ...p, theme: t.value })}
              >
                <t.icon size={15} />
                {t.title}
              </button>
            ))}
          </div>
        </div>
        <div className="setting-row">
          <div>
            <strong>强调色</strong>
            <p>为常用操作设置清晰的视觉标识。</p>
          </div>
          <div className="color-picker">
            {(["blue", "green", "orange"] as const).map((v, i) => (
              <button
                key={v}
                disabled={saving}
                aria-label={["蓝色", "绿色", "橙色"][i]}
                aria-pressed={p.accent === v}
                className={"swatch " + v}
                onClick={() => void save({ ...p, accent: v })}
              >
                {p.accent === v && <Check size={17} />}
              </button>
            ))}
          </div>
        </div>
        {(
          [
            {
              key: "compact",
              label: "紧凑布局",
              desc: "减少间距，在窗口中显示更多信息。",
            },
            {
              key: "reducedMotion",
              label: "减少动画",
              desc: "关闭过渡动画，减少视觉干扰。",
            },
            {
              key: "highContrast",
              label: "高对比度",
              desc: "增强边框与文字的辨识度。",
            },
          ] as const
        ).map((item) => (
          <label className="setting-row" key={item.key}>
            <span>
              <strong>{item.label}</strong>
              <p>{item.desc}</p>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={p[item.key]}
              disabled={saving}
              onChange={(e) =>
                void save({ ...p, [item.key]: e.target.checked })
              }
            />
          </label>
        ))}
      </section>
      <section className="surface settings-section">
        <h2>快捷键</h2>
        <div className="setting-row">
          <div>
            <strong>唤起命令面板</strong>
            <p>如果被其他软件占用，会保留原设置并提示你。</p>
          </div>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ ...p, shortcut });
            }}
          >
            <input
              aria-label="全局快捷键"
              disabled={saving}
              value={shortcut}
              onChange={(e) => setShortcut(e.target.value)}
              placeholder="Alt+Space"
              maxLength={64}
            />
            <button className="button" disabled={saving} type="submit">
              保存
            </button>
          </form>
        </div>
      </section>
      <section className="surface settings-section">
        <h2>数据与隐私</h2>
        <div className="setting-row">
          <div>
            <strong>数据目录</strong>
            <p className="path" title={info?.dataDir}>
              {info?.dataDir ?? "桌面应用首次启动时选择"}
            </p>
          </div>
          <span className="status-badge">
            <Database size={14} />
            SQLite · v{info?.dbVersion ?? "—"}
          </span>
        </div>
        <div className="setting-row">
          <div>
            <strong>目录选择与迁移</strong>
            <p>
              开发版使用项目 data，发布版首次启动选择目录。M1
              暂不迁移已有数据，避免静默搬运或覆盖。
            </p>
          </div>
        </div>
        <div className="setting-row">
          <div>
            <strong>本地优先</strong>
            <p>
              不上传文件或搜索记录，无遥测。仅控制本应用文件，其他软件仍可能向 C
              盘写入。
            </p>
          </div>
          <ShieldCheck size={20} />
        </div>
      </section>
      <section className="surface settings-section" aria-label="关于 CodePivot">
        <h2>关于 CodePivot</h2>
        <div className="setting-row">
          <div>
            <strong>CodePivot / 码枢</strong>
            <p>本地优先的开发者工作台</p>
          </div>
          <span className="status-badge" aria-label="应用版本">
            v{info?.version ?? "0.1.0"}
          </span>
        </div>
      </section>
    </>
  );
}
