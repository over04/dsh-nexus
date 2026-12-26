// 由 npm run build 从 TypeScript 生成。

"use strict";
(() => {
  // src/shared.ts
  var path = "/api/nexus/dispatch";
  var presetId = "nexus";
  var maxScenarioLength = 1024;
  function isDispatchValue(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  var maxProfileName = 64;
  function profileById(library, id = library.defaultId) {
    return library.profiles.find((row) => row.id === id);
  }
  function sameRoute(a, b) {
    return a.provider === b.provider && a.model === b.model;
  }
  function contains(routes, route2) {
    return routes.some((item) => sameRoute(item, route2));
  }
  function settingFor(data, route2) {
    return data.modelSettings?.find((row) => sameRoute(row, route2));
  }
  function editSettings(rows, patch) {
    const previous = rows.find((row) => sameRoute(row, patch));
    const reasoningEffort = patch.reasoningEffort?.trim() ?? previous?.reasoningEffort;
    const scenario = patch.scenario?.trim() ?? previous?.scenario;
    if (previous?.reasoningEffort === reasoningEffort && previous?.scenario === scenario) return rows;
    const next = rows.filter((row) => !sameRoute(row, patch));
    if (reasoningEffort || scenario) next.push({
      provider: patch.provider,
      model: patch.model,
      ...reasoningEffort ? { reasoningEffort } : {},
      ...scenario ? { scenario } : {}
    });
    return next;
  }
  function modelPreference(current, change = {}) {
    const models = change.models ?? current.models;
    const followParent = change.models === void 0 ? current.followParent : change.followParent;
    let rows = current.modelSettings ?? [];
    const [single] = current.models;
    if (current.models.length === 1 && current.reasoningEffort) {
      rows = editSettings(rows, { ...single, reasoningEffort: current.reasoningEffort });
    }
    if (change.setting) rows = editSettings(rows, change.setting);
    if (models.length === 1 && change.reasoningEffort !== void 0) {
      rows = editSettings(rows, { ...models[0], reasoningEffort: change.reasoningEffort });
    }
    const reasoningEffort = models.length === 1 ? rows.find((row) => sameRoute(row, models[0]))?.reasoningEffort : void 0;
    return {
      models,
      ...rows.length ? { modelSettings: rows } : {},
      ...reasoningEffort ? { reasoningEffort } : {},
      ...!models.length && followParent ? { followParent: true } : {}
    };
  }
  function configOf(current, change = {}) {
    const limit = change.dispatchLimit === void 0 ? current.dispatchLimit : change.dispatchLimit;
    return {
      preset: change.preset ?? current.preset,
      ...modelPreference(current, change),
      ...limit == null ? {} : { dispatchLimit: limit }
    };
  }
  function matchesConfig(expected, after) {
    if (expected.dispatchLimit !== after.dispatchLimit) return false;
    const actual = modelPreference(after);
    const { models, modelSettings = [] } = modelPreference(expected);
    return after.preset === expected.preset && after.models.length === models.length && models.every((route2, i) => sameRoute(route2, after.models[i])) && !!after.followParent === !!expected.followParent && after.reasoningEffort === expected.reasoningEffort && modelSettings.length === (actual.modelSettings?.length ?? 0) && modelSettings.every((row) => {
      const found = settingFor(actual, row);
      return found && found.reasoningEffort === row.reasoningEffort && found.scenario === row.scenario;
    });
  }
  function isModelSetting(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const row = value;
    return typeof row.provider === "string" && !!row.provider && row.provider.length <= 1024 && typeof row.model === "string" && !!row.model && row.model.length <= 1024 && (row.reasoningEffort === void 0 || typeof row.reasoningEffort === "string" && !!row.reasoningEffort.trim() && row.reasoningEffort.length <= 64) && (row.scenario === void 0 || typeof row.scenario === "string" && !!row.scenario.trim() && row.scenario.length <= maxScenarioLength) && (row.reasoningEffort !== void 0 || row.scenario !== void 0);
  }

  // src/client/locale.ts
  var presetKeys = /* @__PURE__ */ new Map([
    ["standard", "presetStandard"],
    ["chat", "presetChat"],
    ["ptc", "presetPtc"],
    ["minimal", "presetMinimal"],
    ["cordis", "presetCordis"]
  ]);
  function presetKeyFor(id) {
    const known = presetKeys.get(id);
    if (known) return known;
    if (!/^[a-z][a-z0-9-]*$/.test(id)) return void 0;
    const pascal = id.split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join("");
    return "preset" + pascal;
  }
  function presetText(preset2, t) {
    if (preset2.name === void 0) {
      const key = presetKeyFor(preset2.id);
      if (key) {
        const name = t(key + "Name");
        if (name !== key + "Name") {
          const desc = t(key + "Description");
          return {
            id: preset2.id,
            name,
            description: desc !== key + "Description" ? desc : preset2.description ?? t("noDescription")
          };
        }
      }
    }
    return { id: preset2.id, name: preset2.name ?? preset2.id, description: preset2.description ?? t("noDescription") };
  }
  var zh = {
    preset: "运行模式",
    loading: "加载中…",
    saving: "保存中…",
    settings: "子代理设置",
    profile: "预设",
    sessionProfile: "当前会话预设",
    library: "预设库",
    base: "基础预设",
    custom: "自定义",
    create: "新建预设",
    rename: "重命名",
    remove: "删除",
    manage: "管理预设",
    name: "预设名称",
    duplicate: "预设名称已存在",
    last: "至少保留一个预设",
    cancel: "取消",
    deleteProfile: "删除预设「{name}」？",
    defaultProfile: "默认",
    makeDefault: "设为默认预设",
    primary: "默认模型",
    makePrimary: "设为默认模型",
    previous: "返回",
    models: "子代理模型",
    follow: "跟随主代理",
    unavailable: "设置不可用",
    none: "没有可用预设",
    stale: "设置已变更，请重新选择",
    locked: "运行模式已锁定",
    lockedTag: "已锁定",
    retry: "重新加载",
    missing: "预设不可用",
    back: "返回模型列表",
    backSettings: "返回模型设置",
    enable: "启用模型",
    enabled: "已启用",
    disabled: "未启用",
    effort: "思考强度",
    scenario: "使用场景",
    save: "保存",
    reasoning: "支持推理",
    vision: "支持图片输入",
    nativeDefault: "DSH 子代理默认模型",
    removed: "模型不可用",
    unsupported: "推理等级不可用",
    session: "会话不可用",
    access: "连接未授权",
    network: "连接中断",
    invalid: "选择无效",
    response: "响应无效",
    storage: "设置写入失败",
    unconfirmed: "选择未保存",
    effortDefault: "模型默认",
    sharedScope: "同步到预设",
    sessionOnly: "仅当前会话",
    confirmSwitch: "确认切换",
    clearSelection: "切换为「{source}」将取消当前选择的 {count} 个模型。",
    addModel: "添加模型",
    editModel: "编辑模型",
    removeModel: "移除模型",
    done: "完成",
    close: "关闭",
    selectedCount: "已选 {count} 个",
    allProviders: "全部提供方",
    specify: "指定模型",
    coordinator: "主代理",
    canvas: "派遣画布",
    sessionLimit: "会话派发上限",
    unlimited: "不限",
    used: "已派发 {count} 个",
    remaining: "剩余 {count} 个",
    invalidLimit: "请输入非负整数",
    clearLimit: "设为不限",
    limitHelp: "留空不限，0 禁止新建。复用已有子代理不计入。",
    defaultProfileTag: "新会话默认"
  };
  var en = {
    preset: "Worker mode",
    loading: "Loading…",
    saving: "Saving…",
    settings: "Worker settings",
    profile: "Preset",
    sessionProfile: "Session preset",
    library: "Presets",
    base: "Base preset",
    custom: "Custom",
    create: "New preset",
    rename: "Rename",
    remove: "Delete",
    manage: "Manage preset",
    name: "Preset name",
    duplicate: "Preset name already exists",
    last: "Keep at least one preset",
    cancel: "Cancel",
    deleteProfile: "Delete “{name}”?",
    defaultProfile: "Default",
    makeDefault: "Set as default preset",
    primary: "Default model",
    makePrimary: "Set as default model",
    previous: "Back",
    models: "Worker models",
    follow: "Same as coordinator",
    unavailable: "Settings unavailable",
    none: "No available presets",
    stale: "Settings changed, choose again",
    locked: "Worker mode locked",
    lockedTag: "Locked",
    retry: "Reload",
    missing: "Preset unavailable",
    back: "Back to models",
    backSettings: "Back to model settings",
    enable: "Enable model",
    enabled: "Enabled",
    disabled: "Disabled",
    effort: "Reasoning effort",
    scenario: "Usage scenario",
    save: "Save",
    reasoning: "Reasoning",
    vision: "Image input",
    nativeDefault: "DSH worker default",
    removed: "Model unavailable",
    unsupported: "Effort unavailable",
    session: "Session unavailable",
    access: "Connection not authorized",
    network: "Connection lost",
    invalid: "Invalid selection",
    response: "Invalid response",
    storage: "Could not write settings",
    unconfirmed: "Selection not saved",
    effortDefault: "Model default",
    sharedScope: "Also saved to preset",
    sessionOnly: "This session only",
    confirmSwitch: "Switch",
    clearSelection: "Switching to “{source}” will deselect {count} models.",
    addModel: "Add models",
    editModel: "Edit model",
    removeModel: "Remove model",
    done: "Done",
    close: "Close",
    selectedCount: "{count} selected",
    allProviders: "All providers",
    specify: "Selected models",
    coordinator: "Coordinator",
    canvas: "Dispatch canvas",
    sessionLimit: "Session dispatch limit",
    unlimited: "Unlimited",
    used: "{count} dispatched",
    remaining: "{count} left",
    invalidLimit: "Enter a non-negative integer",
    clearLimit: "Set unlimited",
    limitHelp: "Blank: unlimited. Zero: no new workers. Reusing workers does not count.",
    defaultProfileTag: "New session default"
  };

  // src/client/catalog.ts
  function modelCatalog(fetch) {
    let state = { status: "idle", groups: [] };
    let generation = 0;
    const listeners = /* @__PURE__ */ new Set();
    function publish(next) {
      state = next;
      listeners.forEach((listener) => listener());
    }
    async function load() {
      const token = ++generation;
      publish({ ...state, status: "loading" });
      try {
        const response = await fetch();
        if (token !== generation) return;
        if (!response.ok) throw new Error("catalog");
        publish({ ...response.value, status: "ready" });
      } catch {
        if (token === generation) publish({ ...state, status: "error" });
      }
    }
    const directory = { load, store: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        if (listeners.size === 1) void load();
        return () => {
          listeners.delete(listener);
        };
      }
    } };
    return { directory, refresh(clear = false) {
      generation++;
      if (clear) publish({ status: "idle", groups: [] });
      if (listeners.size) void load();
    } };
  }

  // src/client/menu.ts
  function menuWidths(width) {
    const space = Math.max(0, width - 24);
    return { minWidth: Math.min(144, space) + "px", maxWidth: Math.min(360, space) + "px" };
  }
  function placement(anchor, view, width, height, frameTop = 12) {
    const x = view.offsetLeft + 12, y = view.offsetTop + Math.max(12, frameTop);
    const bottom = view.offsetTop + view.height - 12;
    const maxHeight = Math.max(0, bottom - y);
    const left = Math.max(x, Math.min(anchor.left, view.offsetLeft + view.width - 12 - width));
    const below = Math.max(y, anchor.bottom + 4), above = anchor.top - 4 - height;
    const top = below + height <= bottom ? below : above >= y ? above : y;
    return { left, top, maxHeight };
  }
  function nextRow(key, index, length) {
    if (!length) return;
    switch (key) {
      case "Home":
        return 0;
      case "End":
        return length - 1;
      case "ArrowUp":
        return index <= 0 ? length - 1 : index - 1;
      case "ArrowDown":
        return (index + 1) % length;
    }
  }
  function focusRow(menu, row) {
    row.focus({ preventScroll: true });
    if (typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "nearest" });
      return;
    }
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    if (top < menu.scrollTop + 4) menu.scrollTop = top - 4;
    else if (bottom > menu.scrollTop + menu.clientHeight - 4) menu.scrollTop = bottom - menu.clientHeight + 4;
  }
  function noSystemMenu(event) {
    event.preventDefault();
    event.stopPropagation();
  }
  function useFloatingMenu(React, open, disabled, setOpened, trigger, panel) {
    React.useLayoutEffect(() => {
      if (disabled) setOpened(false);
      const button = trigger.current, menu = panel.current;
      if (!open || !button || !menu) return;
      const viewport = window.visualViewport;
      function dismiss() {
        setOpened(false);
      }
      const outside = (event) => {
        const path2 = event.composedPath();
        if (!path2.includes(button) && !path2.includes(menu)) dismiss();
      };
      const fit = () => {
        const view = viewport ?? { offsetLeft: 0, offsetTop: 0, width: window.innerWidth, height: window.innerHeight };
        const rect = button.getBoundingClientRect();
        if (rect.bottom < view.offsetTop || rect.top > view.offsetTop + view.height) return dismiss();
        Object.assign(menu.style, menuWidths(view.width));
        const inset = parseFloat(getComputedStyle(menu).getPropertyValue("--dsh-frame-overlay-top")) || 12;
        const { left, top, maxHeight } = placement(rect, view, menu.offsetWidth, menu.scrollHeight, inset);
        menu.style.left = left + "px";
        menu.style.top = top + "px";
        menu.style.maxHeight = maxHeight + "px";
      };
      fit();
      const row = menu.querySelector("button[aria-checked=true]:not(:disabled)") ?? menu.querySelector("button:not(:disabled)");
      if (row) focusRow(menu, row);
      const resize = new ResizeObserver(fit);
      resize.observe(button);
      resize.observe(menu);
      const scrolled = (e) => {
        if (e.target instanceof Node && menu.contains(e.target)) return;
        fit();
      };
      window.addEventListener("scroll", scrolled, true);
      window.addEventListener("resize", fit);
      viewport?.addEventListener("resize", fit);
      viewport?.addEventListener("scroll", fit);
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("focusin", outside, true);
      window.addEventListener("blur", dismiss);
      return () => {
        resize.disconnect();
        window.removeEventListener("scroll", scrolled, true);
        window.removeEventListener("resize", fit);
        viewport?.removeEventListener("resize", fit);
        viewport?.removeEventListener("scroll", fit);
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("focusin", outside, true);
        window.removeEventListener("blur", dismiss);
      };
    }, [open, disabled]);
  }
  function createPresetMenu(React) {
    const h = React.createElement;
    function icon(id, size, className) {
      return h(
        "svg",
        { width: size, height: size, className, "data-icon": id, "aria-hidden": true },
        h("use", { href: "#" + id })
      );
    }
    return function PresetMenu({ label, current, busy, items, choose, children, actions, Portal }) {
      const id = React.useId();
      const trigger = React.useRef(null);
      const panel = React.useRef(null);
      const [opened, setOpened] = React.useState(false);
      const disabled = busy || !items.length;
      const open = opened && !disabled;
      const close = () => {
        setOpened(false);
        trigger.current?.focus({ preventScroll: true });
      };
      useFloatingMenu(React, open, disabled, setOpened, trigger, panel);
      function keyDown(event) {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        if (event.key === "Tab" && open) {
          close();
          return;
        }
        if (disabled) return;
        if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          event.stopPropagation();
          setOpened(true);
          return;
        }
        const menu = panel.current;
        if (!menu) return;
        const rows = Array.from(menu.querySelectorAll("button:not(:disabled)"));
        const index = rows.findIndex((row) => row === document.activeElement);
        const next = nextRow(event.key, index, rows.length);
        if (next === void 0) return;
        event.preventDefault();
        event.stopPropagation();
        focusRow(menu, rows[next]);
      }
      const popup = open && h(
        "div",
        {
          ref: panel,
          id,
          role: "menu",
          className: "nexus-menu",
          "aria-label": label,
          "data-menu-material": "translucent",
          onKeyDown: keyDown,
          onContextMenu: noSystemMenu
        },
        items.map((item) => h(
          "button",
          {
            type: "button",
            key: item.id,
            tabIndex: -1,
            disabled: item.disabled,
            role: actions ? "menuitem" : "menuitemradio",
            "aria-checked": actions ? void 0 : current === item.id,
            className: "nexus-item",
            onClick: () => {
              close();
              if (item.id !== current) choose(item.id);
            }
          },
          h(
            "span",
            { className: "nexus-preset-label" },
            h(
              "span",
              { className: "nexus-preset-copy" },
              h("span", { className: "nexus-preset-name" }, item.name),
              item.description && h("span", { className: "nexus-preset-description" }, item.description)
            )
          ),
          current === item.id && icon("dsw-icon-check-outline-regular", 14, "nexus-preset-check")
        ))
      );
      return h(
        React.Fragment,
        null,
        h(
          "button",
          {
            ref: trigger,
            type: "button",
            className: actions ? "nexus-action nexus-icon" : "nexus-preset",
            "aria-label": label,
            "aria-haspopup": "menu",
            "aria-expanded": open,
            "aria-controls": open ? id : void 0,
            "aria-busy": busy,
            "aria-disabled": disabled,
            onKeyDown: keyDown,
            onContextMenu: noSystemMenu,
            onClick: () => {
              if (!disabled) setOpened(!open);
            }
          },
          children,
          !actions && icon("dsw-icon-chevron-down-outline-regular", 14, "nexus-preset-chevron")
        ),
        Portal && popup ? h(Portal, null, popup) : popup
      );
    };
  }

  // src/client/models.ts
  var errorLabel = {
    retry: "network",
    stale: "stale",
    locked: "locked",
    unavailable: "unavailable",
    session: "session",
    models: "removed",
    effort: "unsupported",
    preset: "missing",
    invalid: "invalid",
    response: "response",
    storage: "storage",
    access: "access",
    unconfirmed: "unconfirmed",
    duplicate: "duplicate",
    last: "last"
  };
  function modelOf(state, route2) {
    return state.groups.find((group) => group.id === route2.provider)?.models.find((model) => model.id === route2.model);
  }
  function ready(state) {
    return state.status === "ready" || state.status === "selecting";
  }
  function effortOptions(data, state, t, route2 = data.models.length === 1 ? data.models[0] : void 0) {
    if (!ready(state) || !route2) return [];
    const reasoning = modelOf(state, route2)?.reasoning;
    if (!reasoning?.efforts.length) return [];
    const hideOff = route2.provider === "deepseek-account" || route2.provider === "deepseek-official";
    const offered = reasoning.efforts.filter((e) => !hideOff || e.id !== "off" || e.id === reasoning.defaultEffort);
    const saved = data.models.length === 1 && sameRoute(data.models[0], route2) ? data.reasoningEffort : settingFor(data, route2)?.reasoningEffort;
    const active = offered.find((e) => e.id === saved)?.id ?? reasoning.defaultEffort;
    const rows = offered.map((e) => ({ ...e, selected: e.id === active }));
    if (reasoning.defaultEffort === void 0) rows.unshift({ name: t("effortDefault"), selected: active === void 0 });
    return rows;
  }
  function providerRank(id) {
    return id === "deepseek-account" ? 0 : id === "deepseek-official" ? 1 : 2;
  }
  function score(value, query) {
    const text = value.toLowerCase();
    if (text === query) return 0;
    if (text.startsWith(query)) return 1;
    if (text.includes(query)) return 2;
    let start = 0;
    for (const c of query) {
      const index = text.indexOf(c, start);
      if (index < 0) return Infinity;
      start = index + 1;
    }
    return 3;
  }
  function modelGroups(state, search, resolveText, accountName) {
    const query = search.trim().toLowerCase();
    return [...state.groups].sort((a, b) => providerRank(a.id) - providerRank(b.id)).map((group) => {
      const name = group.id === "deepseek-account" ? accountName : group.name;
      const wholeGroup = name.toLowerCase().includes(query) || group.id.toLowerCase().includes(query);
      const models = group.models.flatMap((model) => {
        const badge = model.badge ? resolveText(model.badge.text) : "";
        const rank = wholeGroup ? 0 : Math.min(
          score(model.name, query),
          score(model.id, query),
          `${model.description ?? ""} ${badge}`.toLowerCase().includes(query) ? 4 : Infinity
        );
        return Number.isFinite(rank) ? [{ model, badge, route: { provider: group.id, model: model.id }, rank }] : [];
      }).sort((a, b) => a.rank - b.rank);
      return { id: group.id, name, models };
    }).filter((g) => g.models.length);
  }
  function targetFor(store, data, state, t, locked) {
    const { models, followParent, defaultModel } = data;
    const resets = [];
    if (defaultModel) resets.push({ id: "default", label: t("nativeDefault"), selected: !models.length && !followParent });
    resets.push({ id: "parent", label: t("follow"), selected: !models.length && (!defaultModel || !!followParent) });
    return {
      models,
      locked,
      resets,
      async change(edit) {
        if (store.snapshot().busy && !store.snapshot().pending) await store.load();
        const live = store.snapshot();
        if (locked || live.busy || live.data?.revision !== data.revision || live.data?.profileId !== data.profileId || live.data?.library?.revision !== data.library?.revision) return t("stale");
        let change;
        if (edit.kind === "toggle") {
          const route2 = { provider: edit.route.provider, model: edit.route.model };
          const checked = contains(models, route2);
          const model = modelOf(state, route2);
          if (!checked && !model) return t("removed");
          change = { models: checked ? models.filter((r) => !sameRoute(r, route2)) : [...models, route2] };
          const saved = settingFor(data, route2)?.reasoningEffort;
          if (!checked && ready(state) && saved && !model?.reasoning?.efforts.some((row) => row.id === saved)) {
            change.setting = { ...route2, reasoningEffort: "" };
          }
        } else if (edit.kind === "configure") {
          const { route: route2, effort, scenario } = edit;
          if (!contains(models, route2) || !modelOf(state, route2)) return t("removed");
          if (scenario !== void 0 && scenario.length > maxScenarioLength) return t("invalid");
          if (effort !== void 0 && !effortOptions(data, state, t, route2).some((row) => (row.id ?? "") === effort)) return t("unsupported");
          if (!edit.primary && effort === void 0 && scenario === void 0) return;
          change = {};
          if (edit.primary) change.models = [route2, ...models.filter((r) => !sameRoute(r, route2))];
          if (effort !== void 0 || scenario !== void 0) change.setting = { ...route2, reasoningEffort: effort, scenario: scenario?.trim() };
        } else if (edit.kind === "primary") {
          if (!contains(models, edit.route) || !modelOf(state, edit.route)) return t("removed");
          change = { models: [edit.route, ...models.filter((r) => !sameRoute(r, edit.route))] };
        } else if (edit.kind === "effort") {
          const { provider, model } = edit.route;
          if (!effortOptions(data, state, t, edit.route).some((row) => row.id === edit.effort)) return t("unsupported");
          change = { setting: { provider, model, reasoningEffort: edit.effort ?? "" } };
        } else if (edit.kind === "scenario") {
          const { provider, model } = edit.route;
          if (!modelOf(state, edit.route)) return t("removed");
          if (edit.scenario.length > maxScenarioLength) return t("invalid");
          change = { setting: { provider, model, scenario: edit.scenario.trim() } };
        } else {
          change = { models: [], followParent: edit.kind === "parent" };
        }
        await store.load(change);
        const { error } = store.snapshot();
        return error && t(errorLabel[error]);
      }
    };
  }

  // src/client/model-picker.ts
  function createModelPicker(React, resolve, modelText, icon) {
    const h = React.createElement;
    const check = () => icon("dsw-icon-check-outline-regular", 15, "nexus-model-check");
    const spinner = () => h("span", { className: "nexus-model-loader", "aria-hidden": true });
    function Catalog({ store, state, directory, t, target, busy, pending, commit, dismiss }) {
      const [query, setQuery] = React.useState("");
      const [provider, setProvider] = React.useState();
      const [images, setImages] = React.useState();
      const input = React.useRef(null);
      const list = React.useRef(null);
      const searchId = React.useId();
      const [cursor, setCursor] = React.useState(0);
      React.useEffect(() => {
        const groups2 = state.groups;
        if (!store.id || !groups2.length || groups2.every((g) => g.models.every((m) => m.inputModalities))) return;
        let active = true;
        void store.imageRoutes(groups2).then((routes) => {
          if (active) setImages({ groups: groups2, routes });
        });
        return () => {
          active = false;
        };
      }, [state.groups, store]);
      const account = modelText("provider.account");
      const groups = React.useMemo(() => modelGroups(state, query, resolve, account), [state, query, account]);
      const activeProvider = !query && groups.find((g) => g.id === provider);
      const shown = activeProvider ? [activeProvider] : groups;
      const count = shown.reduce((total, group) => total + group.models.length, 0);
      const selected = Math.max(0, Math.min(cursor, count - 1));
      function search(text) {
        setQuery(text);
        setCursor(0);
        if (list.current) list.current.scrollTop = 0;
      }
      function keyDown(event) {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
        const editing = event.target === input.current;
        if (event.key === "Escape" && query) {
          event.preventDefault();
          search("");
          input.current?.focus();
          return;
        }
        if (editing && (event.key === "Home" || event.key === "End")) return;
        const item = (index) => list.current?.querySelector(`button[data-row="${index}"]`);
        if (editing && event.key === "Enter") {
          event.preventDefault();
          item(selected)?.click();
          return;
        }
        const next = nextRow(event.key, selected, count);
        if (next === void 0) return;
        event.preventDefault();
        setCursor(next);
        const row = item(next);
        if (!editing) row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "nearest" });
      }
      const failed = state.status === "error" || !!state.failures?.length;
      const loading = state.status === "loading" || state.status === "idle";
      let position = 0;
      function renderGroup(group) {
        return h(
          "div",
          { key: group.id, role: "group", "aria-label": group.name },
          h("div", { className: "nexus-group-heading" }, group.name),
          group.models.map(({ model, route: route2, badge }) => {
            const index = position++;
            const enabled = contains(target.models, route2);
            const saving = pending?.models && enabled !== contains(pending.models, route2);
            const image = model.inputModalities?.includes("image") ?? (images?.groups === state.groups && contains(images.routes, route2));
            const hints = [image && t("vision"), !!model.reasoning?.efforts.length && t("reasoning")].filter(Boolean).join(" · ");
            const disabled = busy || state.status !== "ready" && !enabled;
            return h(
              "button",
              {
                key: model.id,
                type: "button",
                id: `${searchId}-${index}`,
                tabIndex: selected === index ? 0 : -1,
                className: "nexus-option",
                role: "option",
                "aria-selected": enabled,
                "aria-disabled": disabled,
                "aria-description": hints,
                "data-row": index,
                "data-highlighted": selected === index,
                title: [model.name, hints].filter(Boolean).join(" · "),
                onFocus: () => setCursor(index),
                onClick: () => {
                  if (!disabled) void commit({ kind: "toggle", route: route2 });
                }
              },
              h("span", { className: "nexus-truncate" }, model.name),
              badge && h("span", { className: "nexus-caption" }, badge),
              h("span", { className: "nexus-pick" }, saving ? spinner() : enabled ? check() : icon("dsw-icon-plus-outline-regular", 14, ""))
            );
          })
        );
      }
      return h(
        React.Fragment,
        null,
        h(
          "div",
          { className: "nexus-search", onKeyDown: keyDown },
          h("input", {
            role: "searchbox",
            ref: input,
            value: query,
            "data-initial": true,
            autoComplete: "off",
            spellCheck: false,
            "aria-label": modelText("search.placeholder"),
            placeholder: modelText("search.placeholder"),
            "aria-controls": searchId,
            "aria-activedescendant": count ? `${searchId}-${selected}` : void 0,
            onChange: (event) => search(event.target.value)
          }),
          query && h("button", {
            type: "button",
            className: "nexus-action nexus-icon",
            "aria-label": modelText("search.clear"),
            onClick: () => {
              search("");
              input.current?.focus();
            }
          }, icon("dsw-icon-close-fill-regular", 14, ""))
        ),
        failed && h(
          "div",
          { className: "nexus-model-error", role: "alert" },
          t("unavailable"),
          h("button", { type: "button", onClick: () => void directory.load().catch(() => {
          }) }, t("retry"))
        ),
        h(
          "div",
          { className: "nexus-browser" },
          !query && groups.length > 1 && h(
            "div",
            { className: "nexus-providers scrollable" },
            [{ id: void 0, name: t("allProviders") }, ...groups].map((group) => h("button", {
              type: "button",
              key: group.id ?? "",
              className: "nexus-action",
              "aria-pressed": group.id === (activeProvider ? activeProvider.id : void 0),
              onClick: () => {
                setProvider(group.id);
                search("");
              }
            }, h("span", { className: "nexus-truncate" }, group.name)))
          ),
          h(
            "div",
            {
              id: searchId,
              className: "nexus-options scrollable",
              ref: list,
              role: "listbox",
              "aria-multiselectable": true,
              "aria-label": t("models"),
              onKeyDown: keyDown
            },
            shown.map(renderGroup),
            !count && !failed && h(
              "span",
              { className: "nexus-caption", role: "status" },
              modelText(loading ? "status.loading" : query ? "search.empty" : "empty.models")
            )
          )
        ),
        h(
          "div",
          { className: "nexus-dialog-actions" },
          h("span", { role: "status", className: "nexus-caption" }, t("selectedCount").replace("{count}", String(target.models.length))),
          h("button", { type: "button", className: "nexus-action nexus-save", onClick: dismiss, disabled: !!pending }, t("done"))
        )
      );
    }
    function Editor({ store, data, state, directory, t, target, busy, commit, dismiss, route: route2 }) {
      const model = modelOf(state, route2);
      const group = state.groups.find((g) => g.id === route2.provider);
      const provider = group?.id === "deepseek-account" ? modelText("provider.account") : group?.name ?? route2.provider;
      const options = effortOptions(data, state, t, route2);
      const failed = state.status === "error" || state.failures?.some((row) => row.id === route2.provider);
      const loading = state.status === "idle" || state.status === "loading";
      const original = settingFor(data, route2)?.scenario ?? "";
      const [draft, setDraft] = React.useState(() => store.scenarioDraft(route2));
      const [effort, setEffort] = React.useState();
      const [primary, setPrimary] = React.useState(false);
      const isPrimary = !!target.models[0] && sameRoute(target.models[0], route2);
      const enabled = contains(target.models, route2);
      const dirty = draft !== void 0 && draft.trim() !== original;
      const save = async () => {
        if (busy || failed || loading || !model || !enabled) return;
        if (await commit({ kind: "configure", route: route2, primary, effort, scenario: dirty ? draft : void 0 })) dismiss();
      };
      return h(
        React.Fragment,
        null,
        h(
          "div",
          { className: "nexus-editor scrollable" },
          h(
            "div",
            { className: "nexus-node-title" },
            h("strong", null, model?.name ?? route2.model),
            isPrimary && h("span", { className: "nexus-primary" }, t("primary"))
          ),
          h("span", { className: "nexus-caption" }, provider),
          failed && h(
            "div",
            { className: "nexus-model-error", role: "alert" },
            t("unavailable"),
            h("button", { type: "button", onClick: () => void directory.load().catch(() => {
            }) }, t("retry"))
          ),
          !failed && !model && h("div", { className: "nexus-field-error" }, t(loading ? "loading" : "removed")),
          !!options.length && h(
            "fieldset",
            { className: "nexus-effort", disabled: busy },
            h("legend", null, t("effort")),
            options.map((option) => h("button", {
              key: option.id ?? "",
              type: "button",
              className: "nexus-action",
              "aria-pressed": effort === void 0 ? option.selected : (option.id ?? "") === effort,
              onClick: () => setEffort(option.selected ? void 0 : option.id ?? "")
            }, option.name))
          ),
          model && h(
            "label",
            { className: "nexus-scenario" },
            t("scenario"),
            h("textarea", {
              rows: 4,
              maxLength: maxScenarioLength,
              value: draft ?? original,
              readOnly: busy,
              onChange: (event) => {
                const text = event.target.value;
                setDraft(text);
                store.setScenarioDraft(route2, text.trim() === original ? void 0 : text);
              },
              onKeyDown: (event) => {
                if (!event.nativeEvent.isComposing && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void save();
                }
              }
            })
          ),
          model && !isPrimary && enabled && h("button", {
            type: "button",
            className: "nexus-action nexus-make-primary",
            "aria-pressed": primary,
            disabled: busy,
            onClick: () => setPrimary(!primary)
          }, primary && check(), t("makePrimary"))
        ),
        h(
          "div",
          { className: "nexus-dialog-actions" },
          h("button", {
            type: "button",
            className: "nexus-action nexus-danger",
            disabled: busy || !enabled,
            onClick: async () => {
              if (await commit({ kind: "toggle", route: route2 })) dismiss();
            }
          }, t("removeModel")),
          h("button", { type: "button", className: "nexus-action", disabled: !!store.snapshot().pending, onClick: dismiss }, t("cancel")),
          h("button", {
            type: "button",
            className: "nexus-action nexus-save",
            disabled: busy || failed || loading || !model || !enabled,
            onClick: () => void save()
          }, t("save"))
        )
      );
    }
    return function ModelDialog(props) {
      const { dialog, t, target, close, busy, store, issue, reportFailure, fallback, pending } = props;
      const root = React.useRef(null);
      const title = React.useId();
      const outside = React.useRef(false);
      const [failure, setFailure] = React.useState();
      const adding = dialog === "add";
      React.useLayoutEffect(() => {
        const modal = root.current;
        const trigger = document.activeElement;
        const alternate = fallback.current;
        modal.showModal();
        modal.querySelector("[data-initial]")?.focus({ preventScroll: true });
        return () => {
          modal.close();
          const back = trigger instanceof HTMLButtonElement && trigger.isConnected ? trigger : alternate;
          back?.focus({ preventScroll: true });
        };
      }, [fallback]);
      const dismiss = () => {
        if (store.snapshot().pending) return;
        if (!adding) store.setScenarioDraft(dialog, void 0);
        close();
      };
      const commit = async (edit) => {
        if (store.snapshot().busy) return false;
        setFailure(void 0);
        const error = await target.change(edit);
        if (error) {
          setFailure(error);
          reportFailure(error);
        }
        return !error;
      };
      const body = { ...props, commit, dismiss };
      return h(
        "dialog",
        {
          className: "nexus-dialog",
          ref: root,
          role: "dialog",
          "aria-modal": true,
          "aria-labelledby": title,
          "aria-busy": busy,
          "data-add": adding,
          onCancel: (event) => {
            event.preventDefault();
            dismiss();
          },
          onKeyDown: (event) => event.stopPropagation(),
          onPointerDown: (event) => {
            outside.current = event.target === event.currentTarget;
          },
          onClick: (event) => {
            if (outside.current && event.target === event.currentTarget) dismiss();
            outside.current = false;
          }
        },
        h(
          "div",
          { className: "nexus-dialog-panel" },
          h(
            "div",
            { className: "nexus-dialog-heading" },
            h("strong", { id: title }, t(adding ? "addModel" : "editModel")),
            pending && h("span", { className: "nexus-saving", role: "status" }, spinner(), t("saving")),
            h("button", {
              type: "button",
              className: "nexus-action nexus-icon",
              disabled: !!pending,
              "aria-label": t("close"),
              onClick: dismiss
            }, icon("dsw-icon-close-fill-regular", 17, ""))
          ),
          (failure || issue) && h("div", { className: "nexus-model-error", role: "alert" }, failure || issue),
          adding ? h(Catalog, body) : h(Editor, { ...body, route: dialog })
        )
      );
    };
  }

  // src/client/canvas.ts
  var tones = ["business", "success", "warn"];
  function tone(provider) {
    let hash = 0;
    for (const ch of provider) hash = hash * 31 + ch.charCodeAt(0) >>> 0;
    return `var(--dsw-alias-state-${tones[hash % tones.length]}-primary)`;
  }
  function profileMark(React, models) {
    const h = React.createElement;
    return h(
      "svg",
      { width: 40, height: 40, viewBox: "0 0 44 44", "aria-hidden": true, className: "nexus-layers" },
      [2, 1, 0].map((i) => h("path", {
        key: i,
        d: "M2 13 22 2 42 13 22 24Z",
        transform: `translate(0 ${9 * i})`,
        stroke: "var(--dsw-alias-bg-layer-1)",
        strokeWidth: 1.4,
        strokeLinejoin: "round",
        opacity: 1 - i * 0.2,
        fill: models[i] ? tone(models[i].provider) : i ? "var(--dsw-alias-border-l4)" : "var(--dsw-alias-brand-primary)"
      }))
    );
  }
  function limitFromInput(text) {
    if (!text.trim()) return null;
    const value = Number(text);
    return /^[0-9]+$/.test(text.trim()) && isDispatchValue(value) ? value : void 0;
  }
  function createCanvas(React, resolve, modelText, icon) {
    const h = React.createElement;
    const ModelDialog = createModelPicker(React, resolve, modelText, icon);
    function Limit({ store, data, t, busy }) {
      const [draft, setDraft] = React.useState();
      const [failure, setFailure] = React.useState();
      const profile = data.library && profileById(data.library, data.profileId);
      const scope = store.id && t(profile && matchesConfig(profile, data) ? "sharedScope" : "sessionOnly");
      const field = React.useId();
      const value = draft ?? String(data.dispatchLimit ?? "");
      const limit = limitFromInput(value);
      const dirty = limit !== (data.dispatchLimit ?? null);
      const save = async (event) => {
        event.preventDefault();
        if (limit === void 0 || !dirty || busy) return;
        await store.load({ dispatchLimit: limit });
        const { error } = store.snapshot();
        setFailure(error && t(errorLabel[error]));
        if (!error) setDraft(void 0);
      };
      return h(
        "form",
        { className: "nexus-limit", onSubmit: save },
        h("label", { htmlFor: field }, t("sessionLimit")),
        h(
          "div",
          { className: "nexus-limit-field" },
          h("input", {
            id: field,
            type: "text",
            inputMode: "numeric",
            autoComplete: "off",
            value,
            readOnly: busy,
            placeholder: t("unlimited"),
            "aria-invalid": limit === void 0,
            "aria-describedby": field + "-hint",
            onChange: (event) => {
              setDraft(event.target.value);
              setFailure(void 0);
            },
            onKeyDown: (event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(void 0);
                setFailure(void 0);
              }
            }
          }),
          value && h("button", {
            type: "button",
            className: "nexus-action nexus-icon",
            disabled: busy,
            "aria-label": t("clearLimit"),
            title: t("clearLimit"),
            onClick: () => {
              setDraft("");
              setFailure(void 0);
            }
          }, icon("dsw-icon-close-fill-regular", 13))
        ),
        dirty && h("button", { type: "submit", className: "nexus-action nexus-save", disabled: busy || limit === void 0 }, t("save")),
        h(
          "span",
          { id: field + "-hint", className: limit === void 0 ? "nexus-field-error" : "nexus-caption" },
          limit === void 0 ? t("invalidLimit") : [scope, t("limitHelp")].filter(Boolean).join(" · ")
        ),
        failure && h("span", { className: "nexus-field-error", role: "alert" }, failure)
      );
    }
    function Coordinator({ data, t }) {
      const { dispatchCount: used, dispatchLimit: limit } = data;
      const left = used !== void 0 && limit !== void 0 ? Math.max(0, limit - used) : void 0;
      return h(
        "div",
        { className: "nexus-lead" },
        h(
          "svg",
          { viewBox: "0 0 32 32", width: 30, height: 30, fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true },
          h("path", { d: "M8 16H16V7H23M16 16V25H23", strokeLinejoin: "round" }),
          [[6, 16], [25, 7], [25, 25]].map(([cx, cy]) => h("circle", { key: cy, cx, cy, r: 3.6, fill: "var(--dsw-alias-bg-layer-1)" }))
        ),
        h("strong", null, t("coordinator")),
        used !== void 0 && h("span", { className: "nexus-caption" }, t("used").replace("{count}", String(used))),
        left !== void 0 && h("span", { className: "nexus-balance", "data-empty": left === 0 }, t("remaining").replace("{count}", String(left)))
      );
    }
    return function Canvas({ store, data, state, t, directory, busy, pending, reportFailure, issue }) {
      const [dialog, open] = React.useState();
      const addButton = React.useRef(null);
      const target = targetFor(store, data, state, t, !!pending);
      const [chosen, setChosen] = React.useState();
      const reset = data.models.length ? target.resets.find((row) => row.id === chosen) : void 0;
      async function switchSource(kind) {
        const error = await target.change({ kind });
        if (error) reportFailure(error);
        else setChosen(void 0);
      }
      const show = (value) => {
        if (!busy) {
          setChosen(void 0);
          open(value);
        }
      };
      const add = () => show("add");
      const nodes = data.models.map((route2, pos) => {
        const group = state.groups.find((g) => g.id === route2.provider);
        const provider = group?.id === "deepseek-account" ? modelText("provider.account") : group?.name ?? route2.provider;
        const model = modelOf(state, route2);
        const unavailable = !model && state.status === "ready" && !state.failures?.some((row) => row.id === route2.provider);
        const name = model?.name ?? route2.model;
        const effort = effortOptions(data, state, t, route2).find((option) => option.selected)?.name;
        const scenario = settingFor(data, route2)?.scenario;
        return h(
          "div",
          { className: "nexus-branch", key: JSON.stringify([route2.provider, route2.model]) },
          h(
            "button",
            {
              type: "button",
              className: "nexus-node",
              "data-primary": pos === 0,
              "aria-haspopup": "dialog",
              "aria-label": [t("editModel"), name, provider, !pos && t("primary"), unavailable && t("removed")].filter(Boolean).join(" · "),
              "aria-disabled": busy,
              onClick: () => show(route2)
            },
            h("span", { className: "nexus-monogram", style: { color: tone(route2.provider) }, "aria-hidden": true }, Array.from(provider)[0]?.toUpperCase()),
            h(
              "span",
              { className: "nexus-node-copy" },
              h(
                "span",
                { className: "nexus-node-title" },
                h("strong", { className: "nexus-truncate", title: name }, name),
                pos === 0 && h("span", { className: "nexus-primary" }, t("primary"))
              ),
              h("span", { className: "nexus-caption nexus-truncate" }, [provider, effort].filter(Boolean).join(" · ")),
              unavailable ? h("span", { className: "nexus-field-error" }, t("removed")) : scenario && h("span", { className: "nexus-scenario-preview", title: scenario }, scenario)
            ),
            h(
              "svg",
              { width: 18, height: 18, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true },
              h("path", { d: "M2 6h3m4 0h9M2 14h9m4 0h3" }),
              h("circle", { cx: 7, cy: 6, r: 2 }),
              h("circle", { cx: 13, cy: 14, r: 2 })
            )
          )
        );
      });
      const source = target.resets.find((r) => r.selected);
      const native = source?.id === "default" && data.defaultModel;
      return h(
        React.Fragment,
        null,
        h(
          "div",
          { className: "nexus-canvas-head" },
          h("h4", null, t("canvas")),
          h(
            "div",
            { className: "nexus-strategy", role: "group", "aria-label": t("models") },
            target.resets.map((row) => h("button", {
              key: row.id,
              type: "button",
              className: "nexus-action",
              disabled: busy,
              "aria-pressed": row.selected,
              onClick: () => {
                if (row.selected) return;
                if (nodes.length) setChosen(row.id);
                else void switchSource(row.id);
              }
            }, row.label)),
            h("button", {
              type: "button",
              className: "nexus-action",
              disabled: busy,
              "aria-pressed": nodes.length > 0,
              onClick: add,
              "aria-haspopup": "dialog"
            }, t("specify"))
          )
        ),
        reset && h(
          "div",
          { className: "nexus-reset-confirm" },
          h("span", { role: "status" }, t("clearSelection").replace("{count}", String(nodes.length)).replace("{source}", () => reset.label)),
          h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: () => setChosen(void 0) }, t("cancel")),
          h("button", { type: "button", className: "nexus-action nexus-save", disabled: busy, onClick: () => void switchSource(reset.id) }, t("confirmSwitch"))
        ),
        h(
          "div",
          { className: "nexus-map" },
          h(Coordinator, { data, t }),
          h(
            "div",
            { className: "nexus-tree" },
            nodes,
            source && h("div", { className: "nexus-branch" }, h(
              "div",
              { className: "nexus-node nexus-inherit" },
              h(
                "span",
                { className: "nexus-node-copy" },
                h("strong", null, source.label),
                native && h("span", { className: "nexus-caption nexus-truncate" }, modelOf(state, native)?.name ?? native.model)
              )
            )),
            h("div", { className: "nexus-branch" }, h("button", {
              type: "button",
              className: "nexus-action nexus-add",
              ref: addButton,
              onClick: add,
              "aria-haspopup": "dialog",
              "aria-disabled": busy
            }, icon("dsw-icon-plus-outline-regular", 16), t("addModel")))
          )
        ),
        h(Limit, { data, store, t, busy }),
        dialog && h(ModelDialog, {
          dialog,
          store,
          directory,
          state,
          data,
          target,
          t,
          busy,
          pending,
          issue,
          reportFailure,
          close: () => open(void 0),
          fallback: addButton
        })
      );
    };
  }

  // src/client/settings.ts
  function profileName(row, t) {
    return row ? row.name || t("base") : t("custom");
  }
  function profileOptions(data, t, localize) {
    const active = data.library && profileById(data.library, data.profileId);
    const current = active && matchesConfig(active, data) ? active.id : void 0;
    const items = data.library?.profiles.map((row) => {
      const mode = data.presets.find((p) => p.id === row.preset);
      const locked = data.locked && row.preset !== data.preset;
      const description = [
        mode ? presetText(mode, localize).name : t("missing"),
        row.id === data.library?.defaultId && t("defaultProfile"),
        locked && t("lockedTag")
      ].filter(Boolean).join(" · ");
      return { id: row.id, name: profileName(row, t), description, disabled: locked };
    }) ?? [];
    return { items, current, name: profileName(current ? active : void 0, t) };
  }
  function createSettings(React, directory, localize, resolve, modelText) {
    const h = React.createElement;
    const Menu = createPresetMenu(React);
    function icon(id, size, className = "") {
      return h("svg", { width: size, height: size, className, "data-icon": id, "aria-hidden": true }, h("use", { href: "#" + id }));
    }
    const Canvas = createCanvas(React, resolve, modelText, icon);
    const label = (text) => h("span", { className: "nexus-truncate" }, text);
    function useSettings(store, started = false) {
      const state = React.useSyncExternalStore(store.subscribe, store.snapshot);
      React.useLayoutEffect(() => store.mount(started), [store, started]);
      return state;
    }
    function Picker({ store, t, data, busy, Portal }) {
      const { items, current, name } = profileOptions(data, t, localize);
      return h(Menu, { items, current, label: `${t("profile")}: ${name}`, busy, Portal, choose: (id) => {
        if (!store.id) store.browse(id);
        else void store.load({ profile: { kind: "use", id } });
      } }, label(name));
    }
    function Bar({ t, store, started, open, Portal }) {
      const { data, error, busy } = useSettings(store, started);
      const [showError, setShowError] = React.useState(false);
      React.useEffect(() => {
        setShowError(!!error);
        if (!error) return;
        const timer = window.setTimeout(() => setShowError(false), 4e3);
        return () => window.clearTimeout(timer);
      }, [error]);
      return h(
        "div",
        { className: "nexus-header-group", onContextMenu: noSystemMenu },
        data?.library ? h(Picker, { t, store, data, busy, Portal }) : error ? h("button", { type: "button", className: "nexus-action", onClick: () => void store.refresh() }, t("retry")) : h("span", { className: "nexus-model-loader", role: "status", "aria-label": t("loading") }),
        h(
          "button",
          {
            type: "button",
            className: "nexus-action nexus-icon nexus-gear",
            "aria-label": t("settings"),
            onClick: open
          },
          icon("dsw-icon-settings-outline-medium", 16),
          h("span", { role: "tooltip", className: "nexus-tip" }, t("settings"))
        ),
        error && showError && h(Portal, null, h("div", { className: "nexus-model-toast", role: "alert" }, t(errorLabel[error])))
      );
    }
    function Controls({ store, t, data, busy, back, children }) {
      const book = data.library;
      const linked = profileById(book, data.profileId);
      const active = linked && matchesConfig(linked, data) ? linked : void 0;
      const modes = data.presets.map((p) => presetText(p, localize));
      const mode = modes.find((p) => p.id === data.preset)?.name ?? t("missing");
      const [editing, setEditing] = React.useState();
      const [value, setValue] = React.useState("");
      const field = React.useRef(null);
      const create = React.useRef(null);
      const duplicate = book.profiles.some((p) => !(editing === "rename" && p.id === active?.id) && profileName(p, t).toLowerCase() === value.trim().toLowerCase());
      const deleting = editing === "delete";
      const disabled = busy || !deleting && (!value.trim() || duplicate);
      React.useLayoutEffect(() => {
        if (editing && !deleting) {
          field.current?.focus();
          field.current?.setSelectionRange(0, field.current.value.length);
        }
      }, [editing]);
      function start(action) {
        setValue(action === "rename" ? profileName(active, t) : "");
        setEditing(action);
      }
      function cancel() {
        setEditing(void 0);
        create.current?.focus({ preventScroll: true });
      }
      async function save() {
        if (disabled || !editing) return;
        const profile = deleting ? { kind: "delete" } : { kind: editing, name: value.trim() };
        await store.load({ profile });
        if (!store.snapshot().error) cancel();
      }
      function editorKey(event) {
        if (event.nativeEvent.isComposing || busy) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
        if (event.key === "Enter" && event.target === field.current) {
          event.preventDefault();
          void save();
        }
      }
      const actions = [
        { id: "rename", name: t("rename") },
        ...active?.id === book.defaultId ? [] : [{ id: "default", name: t("makeDefault") }],
        { id: "delete", name: t("remove"), disabled: book.profiles.length < 2 }
      ];
      const form = editing && h(
        "div",
        { className: "nexus-config-form", onKeyDown: editorKey },
        deleting ? h("span", { className: "nexus-confirm" }, t("deleteProfile").replace("{name}", () => profileName(active, t))) : h("input", {
          ref: field,
          value,
          autoComplete: "off",
          maxLength: maxProfileName,
          "aria-label": t("name"),
          readOnly: busy,
          placeholder: t("name"),
          "aria-invalid": duplicate,
          onChange: (e) => setValue(e.target.value)
        }),
        h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: cancel }, t("cancel")),
        h("button", {
          type: "button",
          className: "nexus-action " + (deleting ? "nexus-danger" : "nexus-save"),
          disabled,
          onClick: () => void save()
        }, t(deleting ? "remove" : "save")),
        !deleting && duplicate && h("span", { className: "nexus-field-error", role: "alert" }, t("duplicate"))
      );
      return h(
        React.Fragment,
        null,
        h(
          "div",
          { className: "nexus-config-heading" },
          back && h(
            "button",
            { type: "button", className: "nexus-action nexus-icon", onClick: back, "aria-label": t("previous") },
            icon("dsw-icon-chevron-left-outline-regular", 16)
          ),
          h("h3", null, t("settings")),
          h("button", {
            type: "button",
            ref: create,
            className: "nexus-action nexus-new",
            disabled: busy || !!editing,
            onClick: () => start("create")
          }, icon("dsw-icon-plus-outline-regular", 14), t("create"))
        ),
        h(
          "div",
          { className: "nexus-profile" },
          profileMark(React, data.models),
          h(
            "div",
            { className: "nexus-profile-title" },
            h(
              "span",
              { className: "nexus-caption" },
              [t(store.id ? "sessionProfile" : "library"), active?.id === book.defaultId && t("defaultProfileTag")].filter(Boolean).join(" · ")
            ),
            h(Picker, { store, t, data, busy: busy || !!editing })
          ),
          active && h(Menu, { label: t("manage"), busy: busy || !!editing, actions: true, items: actions, choose: (action) => {
            if (action === "default") void store.load({ profile: { kind: "default" } });
            else if (action === "rename" || action === "delete") start(action);
          } }, icon("dsw-icon-ellipsis-outline-regular", 16)),
          h(
            "div",
            { className: "nexus-mode" },
            h("span", { className: "nexus-caption" }, t("preset")),
            data.locked ? h(
              "span",
              { className: "nexus-locked", "aria-label": `${mode} · ${t("lockedTag")}` },
              label(mode),
              h("span", { className: "nexus-caption" }, t("lockedTag"))
            ) : h(Menu, {
              label: `${t("preset")}: ${mode}`,
              busy: busy || !!editing,
              items: modes,
              current: data.preset,
              choose: (preset2) => void store.load({ preset: preset2 })
            }, label(mode))
          )
        ),
        form,
        h("div", { inert: !!editing, className: "nexus-catalog" }, children)
      );
    }
    function Settings({ store, t, back }) {
      const { data, busy, pending, error } = useSettings(store);
      const state = React.useSyncExternalStore(directory.store.subscribe, directory.store.getSnapshot);
      React.useEffect(() => {
        if (!store.id) return;
        const refresh = () => {
          if (!store.snapshot().busy) void store.refresh();
        };
        if (store.subscribers > 1) refresh();
        window.addEventListener("focus", refresh);
        return () => window.removeEventListener("focus", refresh);
      }, [store]);
      const root = React.useRef(null);
      const [message, setMessage] = React.useState();
      React.useEffect(() => {
        if (busy) setMessage(void 0);
      }, [busy]);
      React.useLayoutEffect(() => {
        const section = root.current;
        if (!back || !section) return;
        section.focus({ preventScroll: true });
        const reveal = () => section.scrollIntoView({ block: "start" });
        const frame = requestAnimationFrame(reveal);
        const observer = new IntersectionObserver(([entry]) => {
          if (!entry.isIntersecting) reveal();
        });
        observer.observe(section);
        const stop = () => {
          cancelAnimationFrame(frame);
          observer.disconnect();
        };
        const timer = window.setTimeout(stop, 1800);
        const events = ["pointerdown", "wheel", "keydown", "touchstart"];
        events.forEach((type) => window.addEventListener(type, stop, true));
        return () => {
          stop();
          window.clearTimeout(timer);
          events.forEach((type) => window.removeEventListener(type, stop, true));
        };
      }, [back]);
      const issue = error ? t(errorLabel[error]) : message;
      const ready2 = data?.library && data.profileId;
      return h(
        "div",
        {
          ref: root,
          className: "nexus-config",
          tabIndex: -1,
          role: "region",
          "aria-label": t("settings"),
          "aria-busy": busy,
          onContextMenu: noSystemMenu
        },
        !ready2 && back && h("button", {
          type: "button",
          className: "nexus-action nexus-icon",
          "aria-label": t("previous"),
          onClick: back
        }, icon("dsw-icon-chevron-left-outline-regular", 16)),
        issue && h(
          "div",
          { className: "nexus-model-error", role: "alert" },
          issue,
          h("button", { type: "button", onClick: () => void store.refresh() }, t("retry"))
        ),
        ready2 ? h(
          Controls,
          { key: data.profileId, t, store, data, busy, back },
          h(Canvas, { store, directory, data, state, t, busy, pending, issue, reportFailure: setMessage })
        ) : !issue && h("span", { role: "status" }, t(busy ? "loading" : "unavailable"))
      );
    }
    return { Bar, Settings };
  }

  // src/client/store.ts
  function settingsTransport(carrier) {
    return (url, init) => {
      const route2 = url.slice(1);
      return carrier.__DSH_TRANSPORT__?.fetch?.(route2, init) ?? carrier.fetch(route2, init);
    };
  }
  function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function route(value) {
    return record(value) && typeof value.provider === "string" && !!value.provider && typeof value.model === "string" && !!value.model;
  }
  function preset(value) {
    return record(value) && typeof value.id === "string" && (value.name === void 0 || typeof value.name === "string") && (value.description === void 0 || typeof value.description === "string");
  }
  function preference(value) {
    return typeof value.preset === "string" && Array.isArray(value.models) && value.models.every(route) && (value.dispatchLimit === void 0 || isDispatchValue(value.dispatchLimit)) && value.models.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i) && (value.modelSettings === void 0 || Array.isArray(value.modelSettings) && value.modelSettings.every(isModelSetting) && value.modelSettings.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i)) && (!value.followParent || !value.models.length) && (!value.reasoningEffort || value.models.length === 1) && (value.followParent === void 0 || typeof value.followParent === "boolean") && (value.reasoningEffort === void 0 || typeof value.reasoningEffort === "string");
  }
  function validLibrary(library) {
    return record(library) && typeof library.revision === "number" && Number.isSafeInteger(library.revision) && library.revision >= 0 && Array.isArray(library.profiles) && library.profiles.every((p) => record(p) && typeof p.id === "string" && !!p.id && typeof p.name === "string" && p.name.length <= maxProfileName && preference(p)) && library.profiles.some((p) => p.id === library.defaultId) && new Set(library.profiles.map((p) => p.id)).size === library.profiles.length;
  }
  function valid(value) {
    return record(value) && preference(value) && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0 && typeof value.locked === "boolean" && (value.library === void 0 ? value.profileId === void 0 : validLibrary(value.library) && typeof value.profileId === "string") && Array.isArray(value.presets) && value.presets.every(preset) && (value.defaultModel === void 0 || route(value.defaultModel)) && (value.dispatchCount === void 0 || isDispatchValue(value.dispatchCount)) && (value.activeWorkers === void 0 || Number.isSafeInteger(value.activeWorkers));
  }
  function problem(status, value) {
    const code = record(value) ? value.error : void 0;
    if (status === 401 || status === 403) return "access";
    if (status === 409 && (code === "locked" || code === "stale" || code === "session")) return code;
    if (status === 422 && (code === "models" || code === "effort" || code === "preset" || code === "duplicate" || code === "last")) return code;
    if (status === 400 || status === 415 || status === 422) return "invalid";
    if (status === 503 && code === "storage") return "storage";
    return "unavailable";
  }
  function confirms(before, change, after, standalone) {
    if (after.revision !== before.revision + 1) return false;
    const op = change.profile;
    const prev = before.library, book = after.library;
    if (prev) {
      if (!book || !after.profileId) return false;
      const selected = profileById(book, after.profileId);
      const source = profileById(prev, before.profileId);
      const linked = source && matchesConfig(source, before);
      const writesBook = op?.kind !== "use" && (op || linked);
      if (writesBook && book.revision !== prev.revision + 1) return false;
      if (!writesBook && (op || !source) && book.revision !== prev.revision) return false;
      if (!op && linked && (!selected || !matchesConfig(selected, after))) return false;
      if (op?.kind === "use") {
        const expected = profileById(prev, op.id);
        return !!expected && after.profileId === op.id && matchesConfig(expected, after);
      }
      if (op?.kind === "create") return !!selected && !profileById(prev, selected.id) && selected.name === op.name.trim() && matchesConfig(before, selected) && matchesConfig(before, after);
      if (op?.kind === "delete") return !profileById(book, before.profileId) && (standalone ? !!selected && selected.id === book.defaultId && matchesConfig(selected, after) : after.profileId === before.profileId && matchesConfig(before, after));
      if (before.profileId !== after.profileId) return false;
      if (op?.kind === "rename" && selected?.name !== op.name.trim()) return false;
      if (op?.kind === "default" && book.defaultId !== after.profileId) return false;
    } else if (op) return false;
    return matchesConfig(configOf(before, change), after);
  }
  function mergeChange(base, next) {
    if (next.models !== void 0) {
      const { models, reasoningEffort, followParent, ...other } = base ?? {};
      return { ...other, ...next };
    }
    return { ...base, ...next };
  }
  var SessionSettings = class {
    current = { busy: false };
    listeners = /* @__PURE__ */ new Set();
    abort;
    queued;
    queuedReload = false;
    activeLoop;
    owners = 0;
    started = false;
    // Drafts belong to a single session, profile and provider/model pair.
    drafts = /* @__PURE__ */ new Map();
    id;
    send;
    constructor(id, send) {
      this.id = id;
      this.send = send;
    }
    snapshot = () => this.current;
    getSnapshot = this.snapshot;
    // Several slots can mount together. Only the first visible owner reads the session.
    mount(started) {
      const transition = started && !this.started;
      this.started ||= started;
      const first = this.owners++ === 0;
      if (transition && !this.current.data?.locked) void this.refresh();
      else if (first && !this.current.busy) void this.load();
      return () => {
        this.owners--;
      };
    }
    refresh() {
      return this.load(void 0, true);
    }
    subscribe = (fn) => {
      this.listeners.add(fn);
      return () => {
        this.listeners.delete(fn);
      };
    };
    get subscribers() {
      return this.listeners.size;
    }
    browse(profileId) {
      const { data, busy } = this.current;
      if (!data?.library || this.id || busy) return;
      const profile = profileById(data.library, profileId);
      if (!profile) return;
      this.set({ busy: false, data: {
        ...configOf(profile),
        profileId,
        library: data.library,
        revision: data.revision,
        locked: false,
        presets: data.presets,
        defaultModel: data.defaultModel
      } });
    }
    draftKey(route2) {
      return JSON.stringify([this.current.data?.profileId, route2.provider, route2.model]);
    }
    scenarioDraft(route2) {
      return this.drafts.get(this.draftKey(route2));
    }
    setScenarioDraft(route2, text) {
      const key = this.draftKey(route2);
      if (text === void 0) this.drafts.delete(key);
      else this.drafts.set(key, text);
    }
    set(state) {
      this.current = state;
      this.listeners.forEach((fn) => fn());
    }
    // Cache only against the exact host directory generation.
    images = /* @__PURE__ */ new WeakMap();
    lifetime = new AbortController();
    imageRoutes(groups) {
      const prior = this.images.get(groups);
      if (prior) return prior;
      const task = this.send(path + "?view=images&sessionId=" + encodeURIComponent(this.id), {
        method: "GET",
        cache: "no-store",
        signal: this.lifetime.signal
      }).then(async (response) => {
        const body = response.ok ? await response.json() : void 0;
        if (!Array.isArray(body) || !body.every(route)) throw new Error("Invalid input capability metadata");
        return body;
      }).catch(() => {
        this.images.delete(groups);
        return [];
      });
      this.images.set(groups, task);
      return task;
    }
    dispose() {
      this.drafts.clear();
      this.queued = void 0;
      this.queuedReload = false;
      this.abort?.abort();
      this.lifetime.abort();
      this.listeners.clear();
    }
    load(change, invalidate = false) {
      if (change && !this.current.data) return this.activeLoop ?? Promise.resolve();
      if (this.current.busy && this.activeLoop) {
        if (change) {
          if (change.profile || this.current.pending?.profile) return this.activeLoop;
          this.queued = mergeChange(this.queued, change);
          this.set({ ...this.current, pending: mergeChange(this.current.pending, change) });
        } else if (invalidate || this.current.pending) {
          this.queuedReload = true;
        }
        return this.activeLoop;
      }
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      this.activeLoop = promise;
      void this.drain(change).finally(() => {
        if (this.activeLoop === promise) this.activeLoop = void 0;
        resolve();
      });
      return promise;
    }
    async request(signal, data, change) {
      try {
        const profileId = data?.profileId;
        const url = this.id ? path + (change ? "" : "?sessionId=" + encodeURIComponent(this.id)) : path + "?view=profiles" + (!change && profileId ? "&profileId=" + encodeURIComponent(profileId) : "");
        const response = await this.send(url, {
          method: change ? "POST" : "GET",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15e3)]),
          cache: "no-store",
          ...change ? {
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sessionId: this.id || void 0, revision: data?.revision, profileId, libraryRevision: data?.library?.revision, ...change })
          } : {}
        });
        const value = await response.json().catch(() => void 0);
        if (!response.ok) return { error: problem(response.status, value) };
        return valid(value) ? { data: value } : { error: "response" };
      } catch {
        return { error: "retry" };
      }
    }
    async drain(change) {
      const controller = new AbortController();
      const { signal } = controller;
      this.abort = controller;
      let data = this.current.data;
      while (!signal.aborted) {
        this.set({ data, busy: true, pending: change });
        let error;
        let selection = data;
        if (change && data) {
          const outcome = await this.request(signal, data, change);
          if (signal.aborted) return;
          const ack = outcome.data && confirms(data, change, outcome.data, !this.id);
          if (ack) selection = outcome.data;
          if (ack && this.queued) {
            data = outcome.data;
            change = this.queued;
            this.queued = void 0;
            continue;
          }
          error = outcome.error ?? (ack ? void 0 : "unconfirmed");
          if (error === "locked" && change.preset !== void 0) {
            const { preset: _locked, ...remaining } = mergeChange(change, this.queued ?? {});
            this.queued = Object.keys(remaining).length ? remaining : void 0;
            change = void 0;
            error = void 0;
          }
        }
        let read;
        do {
          this.queuedReload = false;
          read = await this.request(signal, selection);
          if (signal.aborted) return;
        } while (this.queuedReload);
        const fresh = read.data && (!data || (read.data.library?.revision ?? 0) >= (data.library?.revision ?? 0) && (read.data.revision > data.revision || read.data.revision === data.revision && read.data.profileId === data.profileId && matchesConfig(data, read.data))) ? read.data : void 0;
        if (change && data) {
          const verified = fresh && confirms(data, change, fresh, !this.id);
          if (verified && (error === "retry" || error === "response" || error === "unconfirmed")) error = void 0;
          if (!verified) error ??= read.error ?? (fresh && fresh.revision > data.revision + 1 ? "stale" : "unconfirmed");
        } else if (!fresh) error = read.error ?? "stale";
        data = fresh ?? data;
        if (error || !this.queued) {
          this.queued = void 0;
          this.set({ data, busy: false, ...error ? { error } : {} });
          return;
        }
        change = this.queued;
        this.queued = void 0;
      }
    }
  };

  // src/client/style.ts
  var css = [
    ".nexus-preset,.nexus-action,.nexus-item{box-sizing:border-box;appearance:none;-webkit-appearance:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer;border:0;background:transparent;border-radius:var(--dsw-radius-sm);font:inherit;color:var(--dsw-alias-label-primary)}",
    ".nexus-preset,.nexus-action{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:0;max-width:min(100%,220px);min-height:28px;padding:0 8px;font-size:13px;font-weight:500;line-height:20px;white-space:nowrap}",
    ".nexus-header-group{display:inline-flex;align-items:center;min-width:0;max-width:100%;color:var(--dsw-alias-label-primary);-webkit-app-region:no-drag}",
    ".nexus-header-group .nexus-preset{padding:0 5px;max-width:min(33vw,170px);font-weight:400}",
    ".nexus-action.nexus-icon{flex:none;height:28px;width:28px;padding:0;color:var(--dsw-alias-label-secondary)}",
    ".nexus-preset svg,.nexus-action svg{flex:none}.nexus-preset-chevron{color:var(--dsw-alias-label-caption)}",
    ".nexus-gear{position:relative}.nexus-tip{position:absolute;top:calc(100% + 5px);right:0;z-index:1100;pointer-events:none;visibility:hidden;opacity:0;font-size:12px;line-height:18px;padding:4px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label)}",
    ".nexus-gear:focus-visible .nexus-tip{visibility:visible;opacity:1}@media(hover:hover){.nexus-gear:hover .nexus-tip{visibility:visible;opacity:1;transition:opacity .1s .45s,visibility 0s .45s}}",
    ".nexus-preset[aria-disabled=true],.nexus-item:disabled,.nexus-action:disabled,.nexus-action[aria-disabled=true]{opacity:.56;cursor:default}",
    ".nexus-preset[aria-expanded=true],.nexus-action[aria-expanded=true],.nexus-menu .nexus-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}",
    ".nexus-preset-check{flex:none;color:var(--dsw-alias-label-primary)}",
    ".nexus-preset:focus-visible,.nexus-action:focus-visible,.nexus-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}",
    ".nexus-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
    // DSH supplies a denser menu fill for macOS surfaces without a separate backing layer.
    ".nexus-menu{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;margin:0;padding:4px;overflow-y:auto;overscroll-behavior:contain;isolation:isolate;white-space:normal;font:inherit;font-size:13px;font-weight:400;line-height:20px;text-align:start;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);box-shadow:var(--dsw-elevation-prominent);-webkit-touch-callout:none}",
    ".nexus-menu{--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}",
    ".nexus-item{display:flex;width:100%;align-items:center;text-align:start;gap:8px;padding:6px 9px;min-height:32px}",
    ".nexus-menu .nexus-item{gap:6px;padding:6px 8px;min-height:34px;border-radius:var(--dsw-radius-md)}",
    ".nexus-preset-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".nexus-preset-copy{display:flex;flex-direction:column;gap:2px;max-width:280px}",
    ".nexus-preset-name{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis}",
    ".nexus-preset-description{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption);white-space:normal;overflow-wrap:anywhere}",
    ".nexus-menu .nexus-item:focus-visible{outline:none}",
    "@media(hover:hover){.nexus-preset:hover:not([aria-disabled=true]),.nexus-action:hover:not(:disabled):not([aria-disabled=true]),.nexus-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-config{box-sizing:border-box;min-width:0;width:100%;padding:0 0 12px;outline:none;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:start;scroll-margin-block-start:calc(20px + var(--dsh-frame-top-clearance,0px))}",
    ".nexus-catalog[inert]{opacity:.5}",
    ".nexus-config-heading,.nexus-config-form,.nexus-locked{display:flex;align-items:center;gap:6px;min-width:0}",
    ".nexus-config-heading{margin-bottom:8px;min-height:32px;font-weight:600}",
    ".nexus-config h3,.nexus-config h4{margin:0;font-size:13px;font-weight:600;line-height:20px}.nexus-config h3{margin-inline-end:auto}.nexus-config h4{margin:0}",
    ".nexus-config .nexus-action{font-size:12px;line-height:18px}.nexus-config .nexus-new{box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsw-alias-border-l3);padding:0 10px}",
    ".nexus-locked{color:var(--dsw-alias-label-secondary);padding-inline-end:8px}.nexus-caption{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);white-space:nowrap;flex:none}",
    ".nexus-config-form{flex-wrap:wrap;padding:12px 0 2px}.nexus-config-form input,.nexus-confirm{flex:1;min-width:0;overflow-wrap:anywhere}",
    ".nexus-config-form input{box-sizing:border-box;appearance:none;font:inherit;color:inherit;height:32px;background:var(--dsw-alias-bg-layer-1);border:var(--dsh-hairline-width,.5px) solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);outline:none;padding:0 8px;user-select:text;-webkit-user-select:text}",
    ".nexus-config-form input:focus{border-color:var(--dsw-alias-state-business-primary)}.nexus-field-error{flex-basis:100%;font-size:12px}",
    ".nexus-config .nexus-save{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}.nexus-config .nexus-save:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}",
    ".nexus-config .nexus-danger,.nexus-field-error{color:var(--dsw-alias-state-error-primary)}.nexus-config .nexus-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}",
    ".nexus-model-error{display:flex;align-items:flex-start;justify-content:space-between;gap:6px;margin-bottom:3px;padding:6px 7px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}",
    ".nexus-model-error button{flex:none;padding:0;border:none;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}",
    ".nexus-model-toast{position:fixed;top:40px;left:50%;z-index:1100;pointer-events:none;display:flex;align-items:center;gap:10px;width:max-content;max-width:min(640px,calc(100vw - 48px));padding:12px 16px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);font-size:14px;line-height:22px;box-shadow:var(--dsw-shadow-lv3);transform:translateX(-50%);animation:nexus-toast-fade 1s ease 3s forwards}",
    "@keyframes nexus-toast-fade{to{opacity:0;visibility:hidden}}",
    ".nexus-model-loader{flex:none;box-sizing:border-box;width:14px;height:14px;border-radius:50%;color:var(--dsw-alias-label-tertiary);border:1.2px solid color-mix(in srgb,currentColor 20%,transparent);border-top-color:currentColor;animation:nexus-spin 1s linear infinite}",
    "@keyframes nexus-spin{to{transform:rotate(1turn)}}",
    "@media(prefers-reduced-motion:reduce){.nexus-model-loader{animation:none}}",
    // Dispatch canvas
    ".nexus-reset-confirm{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:0 0 12px;padding:10px 12px;border-radius:10px;background:var(--nx-tint)}.nexus-reset-confirm span{margin-inline-end:auto}",
    ".nexus-saving{display:inline-flex;align-items:center;gap:6px;margin-inline-start:auto;color:var(--dsw-alias-label-secondary);font-size:12px}",
    ".nexus-config{max-width:860px;margin-inline:auto;--nx-line:var(--dsw-alias-border-l3);--nx-paper:var(--dsw-alias-bg-layer-1);--nx-accent:var(--dsw-alias-state-business-primary);--nx-tint:color-mix(in srgb,var(--nx-accent) 8%,var(--nx-paper))}",
    ".nexus-catalog{container-type:inline-size}",
    ".nexus-profile,.nexus-canvas-head,.nexus-strategy,.nexus-mode,.nexus-node,.nexus-node-title,.nexus-limit,.nexus-limit-field{display:flex;align-items:center;gap:10px;min-width:0}",
    ".nexus-profile{padding:16px 0 20px;border-bottom:1px solid var(--dsw-alias-border-l2);flex-wrap:wrap;gap:8px 12px}",
    ".nexus-layers{flex:none}.nexus-profile-title,.nexus-node-copy{display:flex;align-items:flex-start;min-width:0;flex-direction:column;gap:3px}",
    ".nexus-profile-title{max-width:min(65%,420px)}.nexus-profile-title .nexus-preset{max-width:100%;padding:1px 4px;margin-inline-start:-4px;font-size:19px;font-weight:600;line-height:26px}",
    ".nexus-mode{margin-inline-start:auto;gap:4px;max-width:100%;flex-wrap:wrap}.nexus-mode .nexus-preset{background:var(--dsw-alias-bg-module-platform);max-width:min(190px,100%)}.nexus-locked{min-width:0}",
    ".nexus-canvas-head{justify-content:space-between;flex-wrap:wrap;margin:20px 0 12px}.nexus-canvas-head h4{font-size:14px;margin:0}",
    ".nexus-strategy{border-radius:12px;padding:3px;background:var(--dsw-alias-bg-module-platform);gap:2px;flex-wrap:wrap}",
    ".nexus-strategy .nexus-action{color:var(--dsw-alias-label-secondary);padding:5px 10px;border-radius:9px;white-space:normal;max-width:none}",
    ".nexus-strategy .nexus-action[aria-pressed=true]{background:var(--nx-paper);box-shadow:0 1px 3px var(--nx-line);color:var(--dsw-alias-label-primary)}",
    "/* Each branch owns the vertical segment between its center and the adjacent rows. */",
    ".nexus-map{--nx-arm:clamp(24px,6cqi,60px);display:flex;align-items:center;padding:24px clamp(18px,5cqi,54px);border:1px solid var(--nx-line);border-radius:18px;background-color:color-mix(in srgb,var(--nx-accent) 2%,var(--nx-paper));background-image:radial-gradient(var(--nx-line) .8px,transparent 1px);background-size:16px 16px}",
    ".nexus-lead,.nexus-node,.nexus-map .nexus-add{box-sizing:border-box;border:1px solid var(--nx-line);border-radius:13px;background:var(--nx-paper);box-shadow:0 2px 5px color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent)}",
    ".nexus-lead{position:relative;flex:0 0 clamp(116px,22cqi,168px);display:grid;justify-items:center;gap:4px;text-align:center;padding:17px 8px;overflow-wrap:anywhere}",
    ".nexus-lead svg{color:var(--nx-accent);margin-bottom:4px}.nexus-lead strong,.nexus-node-title strong{font-size:14px;font-weight:600}",
    ".nexus-balance,.nexus-primary{font-size:11px;line-height:17px;color:var(--nx-accent);font-weight:500}.nexus-balance[data-empty=true]{color:var(--dsw-alias-state-warn-primary)}",
    ".nexus-lead:after{content:'';position:absolute;left:100%;top:50%;width:calc(var(--nx-arm) + 1px);height:1.5px;background:var(--nx-accent)}",
    ".nexus-tree{flex:1;min-width:0;padding-inline-start:calc(var(--nx-arm) * 2)}.nexus-branch{position:relative;padding-block:6px}",
    ".nexus-branch:before,.nexus-branch:after{content:'';box-sizing:border-box;position:absolute;inset-inline-start:calc(-1 * var(--nx-arm));width:var(--nx-arm);height:calc(50% + 1px);border-inline-start:1.5px solid var(--dsw-alias-border-l4)}",
    ".nexus-branch:before{top:0;border-bottom:1.5px solid var(--dsw-alias-border-l4)}.nexus-branch:after{bottom:0}.nexus-branch:last-child:before{border-end-start-radius:13px}.nexus-branch:last-child:after,.nexus-branch:first-child:before{display:none}",
    ".nexus-branch:first-child:after{border-top:1.5px solid var(--nx-accent);border-inline-start-color:var(--nx-accent);border-start-start-radius:13px}",
    ".nexus-node{width:100%;text-align:start;color:inherit;font:inherit;padding:15px;gap:12px;appearance:none;overflow-wrap:anywhere}",
    "button.nexus-node{cursor:pointer;touch-action:manipulation}.nexus-node[data-primary=true]{background:linear-gradient(110deg,var(--nx-tint),var(--nx-paper));border-color:color-mix(in srgb,var(--nx-accent) 35%,var(--nx-paper))}",
    ".nexus-node svg{color:var(--dsw-alias-label-secondary);flex:none}.nexus-node-copy{flex:1}.nexus-node-copy>*{max-width:100%}.nexus-node-title{flex-wrap:wrap;gap:3px 8px}",
    ".nexus-monogram{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:10px;font-size:16px;font-weight:650;background:color-mix(in srgb,currentColor 11%,var(--nx-paper))}",
    ".nexus-primary{padding:2px 7px;background:var(--nx-tint);border-radius:7px}.nexus-scenario-preview{color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;line-height:18px}",
    ".nexus-map .nexus-add{max-width:none;width:100%;border-style:dashed;border-color:var(--dsw-alias-border-l4);box-shadow:none;padding:12px;color:var(--nx-accent);font-size:13px}",
    "button.nexus-node:focus-visible{outline:2px solid var(--nx-accent);outline-offset:2px}@media(hover:hover){button.nexus-node:hover,.nexus-map .nexus-add:hover:not([aria-disabled=true]){border-color:var(--nx-accent);background:var(--nx-tint)}}",
    ".nexus-limit{gap:6px 10px;flex-wrap:wrap;padding:17px 0}.nexus-limit label{font-weight:500}.nexus-limit .nexus-caption{white-space:normal}.nexus-limit-field{gap:0;flex:0 1 auto;border:1px solid var(--nx-line);border-radius:9px;padding-inline-end:3px}.nexus-limit-field:focus-within{border-color:var(--nx-accent)}",
    ".nexus-limit-field input{appearance:none;outline:none;color:inherit;font:inherit;font-variant-numeric:tabular-nums;min-width:0;width:8ch;padding:6px 10px;border:0;background:none;user-select:text;-webkit-user-select:text}.nexus-limit-field input:not(:placeholder-shown){field-sizing:content;min-width:5ch;max-width:18ch;width:auto}",
    "@container (max-width:540px){.nexus-map{--nx-arm:18px;flex-direction:column;align-items:stretch;padding:16px}.nexus-lead{display:flex;flex:auto;padding:10px 12px;gap:7px;flex-wrap:wrap;align-items:center;justify-content:center;align-self:flex-start}.nexus-lead svg{width:22px;height:22px;margin:0}.nexus-lead:after{height:13px;width:1.5px;left:var(--nx-arm);top:100%}.nexus-tree{padding-block-start:12px}.nexus-branch:first-child:before{display:block;border-color:var(--nx-accent)}.nexus-branch:first-child:after{border-top:0;border-start-start-radius:0;border-color:var(--dsw-alias-border-l4)}.nexus-node{padding:12px;gap:8px}.nexus-strategy{width:100%}.nexus-strategy .nexus-action{flex:1 1 auto;min-height:34px}.nexus-limit .nexus-caption{flex-basis:100%}}",
    "@container (max-width:350px){.nexus-map{--nx-arm:12px;padding:10px}.nexus-monogram{display:none}.nexus-node{padding:10px}.nexus-node-title strong{font-size:13px}}",
    // Dialog content stays in the native top layer without leaving the settings slot.
    ".nexus-dialog{position:fixed;inset:0;padding:0;margin:auto;width:min(448px,calc(100vw - 28px));max-width:none;max-height:none;border:none;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:start;border-radius:var(--dsw-radius-panel,18px);box-shadow:var(--dsw-elevation-prominent);overflow:hidden;overscroll-behavior:contain}",
    ".nexus-dialog[data-add=true]{width:min(650px,calc(100vw - 28px))}.nexus-dialog::backdrop{background:var(--dsw-alias-bg-mask-1)}",
    ".nexus-dialog-panel{display:flex;flex-direction:column;min-height:0;max-height:calc(100dvh - max(32px,var(--dsh-frame-top-clearance,0px) * 2));padding:0 20px;gap:12px}.nexus-dialog-heading,.nexus-dialog-actions,.nexus-search,.nexus-browser,.nexus-option{display:flex;align-items:center;gap:8px;min-width:0}",
    ".nexus-dialog-heading{justify-content:space-between;padding-top:16px;font-size:16px;flex:none}.nexus-dialog-actions{border-top:1px solid var(--nx-line);padding:12px 0 16px;flex-wrap:wrap;flex:none}.nexus-dialog-actions>:first-child{margin-inline-end:auto}.nexus-dialog-actions .nexus-action{padding:6px 12px}",
    ".nexus-dialog .nexus-action{font-size:13px;line-height:20px}.nexus-search,.nexus-scenario textarea{border:1px solid var(--dsw-alias-border-l4);border-radius:10px;background:var(--nx-paper);padding:0 10px}.nexus-search:focus-within,.nexus-scenario textarea:focus{border-color:var(--nx-accent)}",
    ".nexus-search input,.nexus-scenario textarea{box-sizing:border-box;min-width:0;width:100%;font:inherit;color:inherit;outline:none;user-select:text;-webkit-user-select:text;appearance:none}.nexus-search input{background:none;padding:8px 0;border:0}",
    ".nexus-browser{align-items:stretch;height:min(380px,48dvh);min-height:0;overflow:hidden}.nexus-providers,.nexus-options,.nexus-editor{overflow:auto;overscroll-behavior:contain;min-width:0}.nexus-providers{width:29%;flex:none;display:flex;flex-direction:column;gap:3px;padding-inline-end:8px;border-inline-end:1px solid var(--nx-line)}",
    ".nexus-providers .nexus-action{justify-content:flex-start;min-height:36px;flex:none;width:100%}.nexus-dialog .nexus-action[aria-pressed=true],.nexus-option[aria-selected=true]{background:var(--nx-tint);color:var(--nx-accent)}",
    ".nexus-options{flex:1;scroll-padding-top:28px}.nexus-group-heading{position:sticky;top:0;padding:4px 8px;color:var(--dsw-alias-label-secondary);font-size:12px;background:var(--dsw-alias-bg-layer-2);overflow-wrap:anywhere;z-index:1}",
    ".nexus-option{font:inherit;color:inherit;border:0;background:none;width:100%;padding:10px 9px;cursor:pointer;text-align:start;border-radius:9px}.nexus-pick{display:flex;margin-inline-start:auto;flex:none}.nexus-option[aria-disabled=true]{opacity:.62;cursor:default}.nexus-option:focus-visible,.nexus-dialog-panel:has(.nexus-search input:focus) .nexus-option[data-highlighted=true]{outline:1.5px solid var(--nx-accent);outline-offset:-2px}@media(hover:hover){.nexus-option:hover:not([aria-disabled=true]){background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-editor{padding:4px 1px;overflow-wrap:anywhere}.nexus-editor strong{font-size:15px}.nexus-effort{border:none;padding:0;margin:18px 0 0;display:flex;gap:6px;flex-wrap:wrap;min-width:0}.nexus-effort legend{padding:0 0 7px}.nexus-effort .nexus-action,.nexus-make-primary{border:1px solid var(--nx-line);white-space:normal;max-width:100%}.nexus-scenario{display:block;margin:18px 0 12px}.nexus-scenario textarea{display:block;max-height:30dvh;resize:vertical;padding:9px;margin-top:7px}",
    "@media(max-width:560px){.nexus-dialog-panel{padding:0 14px}.nexus-browser{flex-direction:column;height:52dvh}.nexus-providers{flex-direction:row;width:100%;padding:0;border:0}.nexus-providers .nexus-action{width:auto}.nexus-dialog-actions{gap:4px}.nexus-dialog-actions .nexus-action{padding:6px 8px}}",
    "@media(pointer:coarse){.nexus-action,.nexus-preset,.nexus-menu .nexus-item,.nexus-dialog .nexus-action{min-height:38px}.nexus-action.nexus-icon{width:36px}.nexus-search input,.nexus-scenario textarea,.nexus-config-form input,.nexus-limit-field input{font-size:16px}.nexus-option{min-height:44px}}"
  ].join("");

  // src/client/index.ts
  var bundle = "dsh-nexus";
  var locale = "dsh.nexus";
  var maxCachedStores = 64;
  window.__ModuleLoader__.load({
    id: "dsh-nexus",
    factory(require2) {
      const React = require2("react");
      const { createPortal } = require2("react-dom");
      const LegacyPortal = ({ children }) => createPortal(children, document.body);
      const h = React.createElement;
      return { inject: ["slots", "locale", "remote"], apply(ctx) {
        ctx.effect(() => ctx.locale.register(locale, { zh, en }));
        ctx.effect(() => {
          if (typeof document === "undefined" || !document.head) return () => {
          };
          const style = document.createElement("style");
          style.dataset.nexusStyle = "true";
          style.textContent = css;
          document.head.appendChild(style);
          return () => {
            style.remove();
          };
        });
        const presetLocale = ctx.locale.bind("settings.agentPreset");
        const stores = /* @__PURE__ */ new Map();
        ctx.effect(() => () => {
          stores.forEach((store) => store.dispose());
          stores.clear();
        });
        function getStore(id) {
          const current = stores.get(id);
          if (current) {
            stores.delete(id);
            stores.set(id, current);
            return current;
          }
          const store = new SessionSettings(id, settingsTransport(window));
          stores.set(id, store);
          if (stores.size > maxCachedStores) {
            for (const [oldId, oldStore] of stores) {
              if (oldId !== id && oldStore.subscribers === 0 && !oldStore.snapshot().busy) {
                oldStore.dispose();
                stores.delete(oldId);
                if (stores.size <= maxCachedStores) break;
              }
            }
          }
          return store;
        }
        const refresh = () => {
          for (const store of stores.values()) if (store.subscribers) void store.refresh();
        };
        ctx.inject(["pluginNavigation", "layout", "remote.session"], (scope) => {
          let modernCatalog;
          const catalog = modelCatalog(() => modernCatalog ? modernCatalog() : scope.remote.session.modelCatalog());
          scope.inject(["remote.models"], (modern) => {
            modern.effect(() => {
              modernCatalog = () => modern.remote.models.catalog();
              catalog.refresh();
              return () => {
                modernCatalog = void 0;
                catalog.refresh(true);
              };
            });
          });
          const { Bar, Settings } = createSettings(
            React,
            catalog.directory,
            presetLocale,
            (text) => scope.locale.resolveText(text),
            scope.locale.bind("model")
          );
          const events = ["llm/adapters-updated", "llm/models-updated", "credentials/record-updated", "credentials/reference-updated"];
          for (const event of events) scope.effect(() => scope.remote.$on(event, () => catalog.refresh()));
          scope.effect(() => scope.remote.$on("settings/document-updated", (namespace) => {
            catalog.refresh();
            if (namespace === "subagent-model-selection-settings") refresh();
          }));
          scope.on("connection/reset", () => {
            catalog.refresh(true);
            refresh();
          });
          let origin;
          const back = () => scope.layout.selectPanel(null);
          scope.effect(() => scope.layout.panelInfo.subscribe(() => {
            if (scope.layout.panelInfo.getSnapshot().activePanelId !== "plugins") origin = void 0;
          }));
          function Configuration({ t }) {
            const [session] = React.useState(() => origin);
            React.useLayoutEffect(() => {
              origin = void 0;
            }, []);
            return h(Settings, { store: getStore(session ?? ""), t, back: session ? back : void 0 });
          }
          const config = "plugins.bundle.config";
          scope.slots.inject(config, () => scope.slots.register({ name: config, key: bundle, locale }, Configuration));
          function toolbar(header2) {
            return function NexusBar(props) {
              const { sessionId, t } = props;
              const selected = props.useProjection("agentPreset");
              const selectable = props.useProjection("agentPresetSelectable");
              const session = props.useSessions((s) => s.byId[sessionId]);
              const started = selectable == null ? session?.blank === false : selectable === false || selectable === "started";
              const inHeader = session?.blank === false || started;
              const Portal = props.useDocumentPortal?.() ?? LegacyPortal;
              if (session?.origin === "subagent" || (selected ?? session?.projectionValues?.agentPreset) !== presetId || header2 !== inHeader) return null;
              return h(Bar, { key: sessionId, t, started, store: getStore(sessionId), Portal, open() {
                origin = sessionId;
                scope.pluginNavigation.openBundle(bundle);
              } });
            };
          }
          const hero = "conversation.hero.options", header = "conversation.session.header.utilities";
          scope.slots.inject(hero, () => scope.slots.register({ name: hero, id: "nexus-profiles", locale, order: -100 }, toolbar(false)));
          scope.slots.inject(header, () => scope.slots.register({ name: header, id: "nexus-header", locale, order: -50 }, toolbar(true)));
        });
      } };
    }
  });
})();
//# sourceMappingURL=client.js.map
