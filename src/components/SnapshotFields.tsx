import { useEffect, useState } from "react";
import type { Item } from "../catalog";
import {
  resourceItem,
  sceneLimits,
  type Monitor,
  type SceneItem,
  type Snapshot,
} from "../workspaces";

function ArgumentsInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(JSON.stringify(value));
  useEffect(() => {
    setText(JSON.stringify(value));
  }, [value]);
  return (
    <textarea
      aria-label={label}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        try {
          const args: unknown = JSON.parse(event.target.value);
          if (
            !Array.isArray(args) ||
            args.length > 64 ||
            !args.every(
              (arg) => typeof arg === "string" && !/[\r\n\0]/.test(arg),
            )
          )
            throw new Error();
          event.target.setCustomValidity("");
          onChange(args);
        } catch {
          event.target.setCustomValidity(
            "请填写字符串数组，最多 64 项，参数不能包含换行或 NUL",
          );
        }
      }}
    />
  );
}

export default function SnapshotFields({
  value,
  items,
  monitors,
  onChange,
}: {
  value: Snapshot;
  items: Item[];
  monitors: Monitor[];
  onChange: (value: Snapshot) => void;
}) {
  function change(index: number, patch: Partial<SceneItem>) {
    onChange({
      ...value,
      items: value.items.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    });
  }
  function move(index: number, direction: number) {
    const next = [...value.items];
    [next[index], next[index + direction]] = [
      next[index + direction],
      next[index],
    ];
    onChange({ ...value, items: next });
  }
  return (
    <>
      <p className="notice">{sceneLimits}</p>
      <p className="scene-private">
        窗口标题可能包含文档名、网址或人名，只用于本机场景识别，不进入全局搜索或正文索引。请勿把密码或
        Token 写入参数。
      </p>
      <div className="pair">
        <label>
          总超时（秒）
          <input
            aria-label="场景总超时"
            type="number"
            required
            min={1}
            max={300}
            value={value.timeoutMs / 1000}
            onChange={(event) =>
              onChange({
                ...value,
                timeoutMs: Number(event.target.value) * 1000,
              })
            }
          />
        </label>
        <label>
          添加资源启动项
          <select
            aria-label="添加快照资源"
            value=""
            onChange={(event) => {
              const item = items.find(
                (r) => r.id === Number(event.target.value),
              );
              if (item)
                onChange({
                  ...value,
                  items: [...value.items, resourceItem(item)],
                });
            }}
          >
            <option value="" disabled>
              选择资源
            </option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ol className="scene-items">
        {value.items.map((item, index) => {
          const bound = items.find((r) => r.id === item.resourceId);
          const canArgs =
            !item.resourceId ||
            (!!bound && ["app", "command"].includes(bound.kind));
          return (
            <li key={item.key} className="scene-item">
              <div className="scene-item-head">
                <label className="scene-check">
                  <input
                    aria-label={`启用第 ${index + 1} 项`}
                    type="checkbox"
                    checked={item.enabled}
                    onChange={(event) =>
                      change(index, { enabled: event.target.checked })
                    }
                  />
                  <strong title={item.title || bound?.title || item.exe}>
                    {item.title || bound?.title || item.exe}
                  </strong>
                </label>
                <div className="scene-order">
                  <button
                    className="button"
                    type="button"
                    aria-label={`上移第 ${index + 1} 项`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    上移
                  </button>
                  <button
                    className="button"
                    type="button"
                    aria-label={`下移第 ${index + 1} 项`}
                    disabled={index === value.items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    下移
                  </button>
                  <button
                    className="button danger"
                    type="button"
                    aria-label={`移除第 ${index + 1} 项`}
                    onClick={() =>
                      onChange({
                        ...value,
                        items: value.items.filter((_, i) => i !== index),
                      })
                    }
                  >
                    移除
                  </button>
                </div>
              </div>
              <details>
                <summary>启动与布局设置</summary>
                <div className="scene-fields">
                  <label>
                    绑定资源
                    <select
                      aria-label={`第 ${index + 1} 项绑定资源`}
                      value={item.resourceId || ""}
                      onChange={(event) => {
                        const id = Number(event.target.value);
                        const resource = items.find((r) => r.id === id);
                        change(index, {
                          resourceId: id || null,
                          ...(resource
                            ? {
                                args: ["app", "command"].includes(resource.kind)
                                  ? [...resource.args]
                                  : [],
                                cwd: ["app", "command"].includes(resource.kind)
                                  ? resource.cwd
                                  : "",
                              }
                            : {}),
                        });
                      }}
                    >
                      <option value="">使用捕获到的程序</option>
                      {item.resourceId && !bound && (
                        <option value={item.resourceId}>资源已移除</option>
                      )}
                      {items.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    匹配应用路径
                    <input
                      aria-label={`第 ${index + 1} 项程序路径`}
                      value={item.exe}
                      onChange={(event) =>
                        change(index, { exe: event.target.value })
                      }
                      placeholder="用于可靠识别窗口的 EXE 路径"
                    />
                  </label>
                  <label>
                    匹配窗口标题
                    <input
                      aria-label={`第 ${index + 1} 项窗口标题`}
                      value={item.title}
                      onChange={(event) =>
                        change(index, { title: event.target.value })
                      }
                    />
                  </label>
                  <div className="pair">
                    <label>
                      逐项行为
                      <select
                        aria-label={`第 ${index + 1} 项行为`}
                        value={item.behavior}
                        onChange={(event) =>
                          change(index, {
                            behavior: event.target
                              .value as SceneItem["behavior"],
                          })
                        }
                      >
                        <option value="moveExisting">
                          已运行时移动现有窗口
                        </option>
                        <option value="alwaysLaunch">总是启动新实例</option>
                        <option value="arrangeOnly">跳过启动，仅整理</option>
                      </select>
                    </label>
                    <label>
                      单项超时（秒）
                      <input
                        aria-label={`第 ${index + 1} 项超时`}
                        type="number"
                        required
                        min={0.5}
                        max={120}
                        step={0.5}
                        value={item.timeoutMs / 1000}
                        onChange={(event) =>
                          change(index, {
                            timeoutMs: Number(event.target.value) * 1000,
                          })
                        }
                      />
                    </label>
                  </div>
                  {canArgs ? (
                    <>
                      <label>
                        参数数组（JSON，支持空字符串）
                        <ArgumentsInput
                          label={`第 ${index + 1} 项参数`}
                          value={item.args}
                          onChange={(args) => change(index, { args })}
                        />
                      </label>
                      <label>
                        工作目录
                        <input
                          aria-label={`第 ${index + 1} 项工作目录`}
                          value={item.cwd}
                          onChange={(event) =>
                            change(index, { cwd: event.target.value })
                          }
                        />
                      </label>
                    </>
                  ) : (
                    <small>
                      此项使用绑定资源的启动设置，文件、目录和网站的参数请在资源中配置。
                    </small>
                  )}
                  {item.layout ? (
                    <>
                      <label>
                        目标显示器
                        <select
                          aria-label={`第 ${index + 1} 项显示器`}
                          value={item.layout.monitor.name}
                          onChange={(event) => {
                            const monitor = monitors.find(
                              (m) => m.name === event.target.value,
                            );
                            if (monitor && item.layout)
                              change(index, {
                                layout: {
                                  ...item.layout,
                                  monitor,
                                  rect: {
                                    ...item.layout.rect,
                                    x: monitor.work.x,
                                    y: monitor.work.y,
                                  },
                                },
                              });
                          }}
                        >
                          <option value={item.layout.monitor.name}>
                            {item.layout.monitor.name} ·{" "}
                            {item.layout.monitor.dpi} DPI（保存值）
                          </option>
                          {monitors
                            .filter((m) => m.name !== item.layout?.monitor.name)
                            .map((m) => (
                              <option key={m.name} value={m.name}>
                                {m.name} · {m.dpi} DPI
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="scene-coordinates">
                        {(["x", "y", "width", "height"] as const).map((key) => (
                          <label key={key}>
                            {
                              {
                                x: "横坐标",
                                y: "纵坐标",
                                width: "宽度",
                                height: "高度",
                              }[key]
                            }
                            <input
                              aria-label={`第 ${index + 1} 项${key}`}
                              type="number"
                              required
                              min={key === "x" || key === "y" ? -100000 : 1}
                              max={key === "x" || key === "y" ? 100000 : 32768}
                              value={item.layout!.rect[key]}
                              onChange={(event) => {
                                if (item.layout)
                                  change(index, {
                                    layout: {
                                      ...item.layout,
                                      rect: {
                                        ...item.layout.rect,
                                        [key]: Number(event.target.value),
                                      },
                                    },
                                  });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                      <label className="scene-check">
                        <input
                          type="checkbox"
                          checked={item.layout.maximized}
                          onChange={(event) => {
                            if (item.layout)
                              change(index, {
                                layout: {
                                  ...item.layout,
                                  maximized: event.target.checked,
                                },
                              });
                          }}
                        />
                        最大化
                      </label>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => change(index, { layout: null })}
                      >
                        移除此项布局
                      </button>
                    </>
                  ) : (
                    <p>
                      此项没有布局，可启动资源。使用“更新窗口位置”补充可靠匹配的窗口布局。
                    </p>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </>
  );
}
