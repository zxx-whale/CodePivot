const menu = document.querySelector(".site-nav");
const toggle = document.querySelector(".menu-toggle");
const mobile = matchMedia("(max-width: 640px)");

function setMenu(open) {
  menu.classList.toggle("is-open", open);
  menu.inert = mobile.matches && !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", open ? "关闭导航菜单" : "打开导航菜单");
}

setMenu(false);
mobile.addEventListener("change", () => setMenu(false));
toggle.addEventListener("click", () =>
  setMenu(!menu.classList.contains("is-open")),
);
document.addEventListener("click", (event) => {
  if (!toggle.contains(event.target) && menu.classList.contains("is-open"))
    setMenu(false);
});
document.addEventListener("focusin", (event) => {
  if (
    !event.target.closest(".site-header") &&
    menu.classList.contains("is-open")
  )
    setMenu(false);
});

const tabs = [...document.querySelectorAll("[data-tab]")];
const search = document.querySelector("[data-demo-search]");

function selectTab(tab) {
  for (const item of tabs) {
    const active = item === tab;
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
    document.getElementById(item.getAttribute("aria-controls")).hidden =
      !active;
  }
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(tabs[next]);
    tabs[next].focus();
  });
});

function showFeature(name) {
  const tab = document.getElementById("tab-" + name);
  selectTab(tab);
  const target = name === "search" ? search : tab;
  target.focus({ preventScroll: true });
  const section =
    name === "search" && mobile.matches
      ? search
      : document.querySelector(".feature-tabs");
  section.scrollIntoView({ block: section === search ? "center" : "start" });
}

document.querySelectorAll("[data-feature]").forEach((link) => {
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    showFeature(link.dataset.feature);
  });
});
document.addEventListener("keydown", (event) => {
  if (event.isComposing || event.defaultPrevented) return;
  if (event.key === "Escape" && menu.classList.contains("is-open")) {
    setMenu(false);
    toggle.focus();
  } else if (
    event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  ) {
    event.preventDefault();
    setMenu(false);
    showFeature("search");
    search.select();
  }
});

// 所有示例只在页面内切换状态，不调用桌面应用或访问本地资源。
const spaces = {
  work: [
    ["本周项目资料", "folder"],
    ["办公软件", "window"],
    ["团队日历", "globe"],
  ],
  study: [
    ["课程笔记", "folder"],
    ["在线课堂", "globe"],
  ],
  ideas: [
    ["配色灵感库", "globe"],
    ["参考图片", "folder"],
    ["绘图软件", "window"],
    ["素材网站", "globe"],
  ],
};
const entryTypes = {
  folder: ["文件夹", "blue"],
  window: ["程序", "sage"],
  globe: ["网站", "amber"],
};
const spaceButtons = document.querySelectorAll("[data-space]");
const entries = document.querySelector(".demo-entries");
const entryTemplate = document.getElementById("entry-template");
const launch = document.querySelector(".demo-launch");
const launchStatus = document.querySelector(".demo-action-row [role=status]");

function setLaunchState(started) {
  entries.classList.toggle("started", started);
  launchStatus.textContent = started
    ? `已模拟打开 ${entries.childElementCount} 个入口`
    : "先看清单，再启动";
  launch.querySelector("span").textContent = started ? "重置演示" : "模拟启动";
}

function selectSpace(button) {
  for (const item of spaceButtons)
    item.setAttribute("aria-pressed", String(item === button));
  document.querySelector(".demo-main h4").textContent =
    button.querySelector("strong").textContent;
  entries.replaceChildren();
  for (const [title, type] of spaces[button.dataset.space]) {
    const entry = entryTemplate.content.cloneNode(true);
    const [label, color] = entryTypes[type];
    entry.querySelector(".entry-icon").classList.add("entry-" + color);
    entry.querySelector("use").setAttribute("href", "#icon-" + type);
    entry.querySelector("strong").textContent = title;
    entry.querySelector(".entry-arrow").textContent = label;
    entries.append(entry);
  }
  setLaunchState(false);
}

spaceButtons.forEach((button) =>
  button.addEventListener("click", () => selectSpace(button)),
);
selectSpace(spaceButtons[0]);
launch.addEventListener("click", () =>
  setLaunchState(!entries.classList.contains("started")),
);

const results = [...document.querySelectorAll(".search-result")];
const searchStatus = document.querySelector(".search-demo-label");
let matches = results;
let selected;

function selectResult(item) {
  selected = item;
  for (const result of results)
    result.setAttribute("aria-selected", String(result === item));
  if (item) search.setAttribute("aria-activedescendant", item.id);
  else search.removeAttribute("aria-activedescendant");
}

function filterResults() {
  const query = search.value.toLowerCase().trim().replaceAll("\\", "/");
  matches = results.filter((item) => {
    const text =
      item.querySelector("span:nth-child(2)").textContent +
      " " +
      item.dataset.keywords;
    item.hidden = !text.toLowerCase().includes(query);
    return !item.hidden;
  });
  document.querySelector("[data-no-results]").hidden = matches.length > 0;
  searchStatus.textContent = query
    ? `匹配到 ${matches.length} 个示例`
    : "常用入口 · 示例";
  selectResult(matches[0]);
}

function openResult(item) {
  selectResult(item);
  searchStatus.textContent =
    "已模拟打开「" + item.querySelector("strong").textContent + "」";
}

filterResults();
search.addEventListener("input", filterResults);
results.forEach((item) =>
  item.addEventListener("click", () => openResult(item)),
);
search.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (!search.value) document.getElementById("tab-search").focus();
    search.value = "";
    filterResults();
  } else if (selected && event.key === "Enter") {
    event.preventDefault();
    openResult(selected);
  } else if (selected && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    selectResult(
      matches[
        (matches.indexOf(selected) + step + matches.length) % matches.length
      ],
    );
  }
});

const layoutButton = document.querySelector(".resource-filter");
layoutButton.addEventListener("click", () => {
  const compact = document
    .querySelector(".resource-grid")
    .classList.toggle("compact");
  layoutButton.setAttribute("aria-pressed", String(compact));
});
document.querySelectorAll(".resource-card").forEach((card) => {
  card.addEventListener("click", () => {
    const favorite = card.getAttribute("aria-pressed") !== "true";
    card.setAttribute("aria-pressed", String(favorite));
    const name = card.querySelector("strong").textContent;
    document.querySelector(".resource-demo-note").textContent =
      (favorite ? "已收藏" : "已取消收藏") +
      "「" +
      name +
      "」 · 仅本次演示有效";
  });
});

const category = document.querySelector(".website-demo-group");
category.addEventListener("change", () => {
  let count = 0;
  for (const row of document.querySelectorAll(".website-row")) {
    row.hidden =
      Boolean(category.value) &&
      row.querySelector("small").textContent !== category.value;
    if (!row.hidden) count++;
  }
  document.querySelector(".website-demo-foot [role=status]").textContent =
    count + " 个示例网站";
});

if (
  "IntersectionObserver" in window &&
  !matchMedia("(prefers-reduced-motion: reduce)").matches
) {
  const observer = new IntersectionObserver(
    (changes) => {
      for (const change of changes) {
        if (!change.isIntersecting) continue;
        change.target.classList.add("is-visible");
        observer.unobserve(change.target);
      }
    },
    { rootMargin: "0px 0px 64px" },
  );
  document
    .querySelectorAll(".reveal")
    .forEach((element) => observer.observe(element));
  document.documentElement.classList.add("motion");
}
