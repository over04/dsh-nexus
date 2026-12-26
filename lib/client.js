// 由 npm run build 从 TypeScript 生成。

"use strict";
(() => {
  // src/shared.ts
  var path = "/api/nexus/dispatch";
  var presetId = "nexus";
  var maxScenarioLength = 1024;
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
      const key2 = presetKeyFor(preset2.id);
      if (key2) {
        const name = t(key2 + "Name");
        if (name !== key2 + "Name") {
          const desc = t(key2 + "Description");
          return {
            id: preset2.id,
            name,
            description: desc !== key2 + "Description" ? desc : preset2.description ?? t("noDescription")
          };
        }
      }
    }
    return { id: preset2.id, name: preset2.name ?? preset2.id, description: preset2.description ?? t("noDescription") };
  }
  var zh = {
    preset: "子代理预设",
    workers: "子代理",
    loading: "加载中…",
    saving: "保存中…",
    models: "子代理模型",
    follow: "跟随主代理",
    unavailable: "设置不可用",
    none: "没有可用预设",
    stale: "设置已变更",
    locked: "预设已锁定",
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
    effortDefault: "模型默认"
  };
  var en = {
    preset: "Worker preset",
    workers: "Worker",
    loading: "Loading…",
    saving: "Saving…",
    models: "Worker models",
    follow: "Same as coordinator",
    unavailable: "Settings unavailable",
    none: "No available presets",
    stale: "Settings changed",
    locked: "Preset locked",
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
    effortDefault: "Model default"
  };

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
  function nextRow(key2, index, length) {
    if (!length) return;
    switch (key2) {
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
  function useFloatingMenu(React, open, disabled, setOpened, trigger, panel, model = false) {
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
        const width = Math.max(0, view.width - 24);
        Object.assign(menu.style, model ? { minWidth: Math.min(240, width) + "px", maxWidth: Math.min(420, width) + "px" } : menuWidths(view.width));
        const inset = parseFloat(getComputedStyle(menu).getPropertyValue("--dsh-frame-overlay-top")) || 12;
        const { left, top, maxHeight } = placement(rect, view, menu.offsetWidth, model ? menu.offsetHeight : menu.scrollHeight, inset);
        menu.style.left = left + "px";
        menu.style.top = top + "px";
        menu.style.maxHeight = (model ? Math.min(360, maxHeight) : maxHeight) + "px";
      };
      fit();
      const row = menu.querySelector("button[aria-checked=true]:not(:disabled)") ?? menu.querySelector("button:not(:disabled)");
      if (row && !model) focusRow(menu, row);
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
    }, [open, disabled, model]);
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
    return function PresetMenu({ label, current, busy, items, choose, children }) {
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
      return h(
        React.Fragment,
        null,
        h(
          "button",
          {
            ref: trigger,
            type: "button",
            className: "nexus-preset",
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
          icon("dsw-icon-agent-preset-outline-regular", 16, "nexus-preset-icon"),
          children,
          icon("dsw-icon-chevron-down-outline-regular", 14, "nexus-preset-chevron")
        ),
        open && h(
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
              role: "menuitemradio",
              "aria-checked": current === item.id,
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
                h("span", { className: "nexus-preset-description" }, item.description)
              )
            ),
            current === item.id && icon("dsw-icon-check-outline-regular", 14, "nexus-preset-check")
          ))
        )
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
    unconfirmed: "unconfirmed"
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
  function modelLabel(data, state, t) {
    const [first] = data.models;
    if (!first) {
      if (data.followParent || !data.defaultModel) return { name: t("follow") };
      return { name: modelOf(state, data.defaultModel)?.name ?? t("nativeDefault") };
    }
    const model = modelOf(state, first);
    const name = model?.name ?? t(ready(state) || state.status === "error" ? "removed" : "loading");
    if (data.models.length > 1) return { name: `${name} +${data.models.length - 1}` };
    const effort = effortOptions(data, state, t).find((row) => row.selected);
    return { name, effort: effort?.id ? effort.name : void 0 };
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
        if (locked || live.busy || live.data?.revision !== data.revision) return t("stale");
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
    const check = () => icon("dsw-icon-check-outline-regular", 14, "nexus-model-check");
    const chevron = () => icon("dsw-icon-chevron-right-outline-regular", 12, "nexus-model-chevron");
    const spinner = () => h("span", { className: "nexus-model-loader", "aria-hidden": true });
    const tick = (checked, saving = false) => h("span", { className: "nexus-model-tick" }, saving ? spinner() : checked && check());
    function ModelDetails({ store, data, route: route2, target, state, t, busy, pending, reportFailure, back }) {
      const root = React.useRef(null);
      const editor = React.useRef(null);
      const [effortPane, setEffortPane] = React.useState(false);
      const [draft, setDraft] = React.useState(() => store.scenarioDraft(route2));
      const model = modelOf(state, route2);
      const name = model?.name ?? t("removed");
      const enabled = contains(target.models, route2);
      const options = effortOptions(data, state, t, route2);
      const inEffort = effortPane && !!options.length;
      const scenario = settingFor(data, route2)?.scenario ?? "";
      const value = draft ?? scenario;
      const dirty = value.trim() !== scenario;
      const saving = pending?.setting && sameRoute(pending.setting, route2) ? pending.setting : void 0;
      const returnToEffort = React.useRef(false);
      React.useLayoutEffect(() => {
        if (effortPane && !inEffort) setEffortPane(false);
        const selector = inEffort ? "[role=menuitemradio][aria-checked=true]" : returnToEffort.current ? "[data-effort]" : "[role=switch]";
        const item = root.current?.querySelector(selector) ?? root.current?.querySelector("button");
        item?.focus({ preventScroll: true });
        item?.scrollIntoView({ block: "nearest" });
        returnToEffort.current = inEffort;
      }, [inEffort, effortPane]);
      async function commit(edit) {
        if (target.locked) return false;
        const error = await target.change(edit);
        if (error) reportFailure?.(error);
        return !error;
      }
      async function saveScenario() {
        if (!dirty) return true;
        if (!await commit({ kind: "scenario", route: route2, scenario: value })) return false;
        if (store.scenarioDraft(route2) === value) store.setScenarioDraft(route2, void 0);
        setDraft(void 0);
        return true;
      }
      async function leave() {
        if (inEffort) setEffortPane(false);
        else if (!model || !dirty || await saveScenario()) back();
      }
      function keyDown(event) {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const editing = event.target instanceof HTMLTextAreaElement;
        if (event.key === "Escape" || !editing && event.key === "ArrowLeft") {
          event.preventDefault();
          void leave();
          return;
        }
        if (editing && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          void saveScenario();
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey || editing && event.key !== "Tab") return;
        const items = Array.from(event.currentTarget.querySelectorAll("button:not(:disabled), textarea"));
        const index = items.findIndex((item) => item === document.activeElement);
        const key2 = event.key === "Tab" ? event.shiftKey ? "ArrowUp" : "ArrowDown" : event.key;
        const next = nextRow(key2, index, items.length);
        if (next !== void 0) {
          event.preventDefault();
          items[next].focus();
        }
      }
      const header = h(
        "button",
        {
          type: "button",
          className: "nexus-model-cell nexus-details-back",
          "aria-label": inEffort ? t("backSettings") : t("back"),
          onClick: () => void leave(),
          title: name
        },
        icon("dsw-icon-chevron-left-outline-regular", 12, "nexus-model-chevron"),
        h("span", { className: "nexus-truncate" }, inEffort ? t("effort") : name)
      );
      const effortList = () => h(
        "div",
        { className: "nexus-model-list scrollable", role: "menu", "aria-label": t("effort") },
        options.map((row) => h(
          "button",
          {
            type: "button",
            key: row.id ?? "",
            className: "nexus-model-row",
            role: "menuitemradio",
            "aria-checked": row.selected,
            "aria-disabled": target.locked,
            onClick: async () => {
              if (row.selected || await commit({ kind: "effort", route: route2, effort: row.id })) setEffortPane(false);
            }
          },
          h("span", { className: "nexus-truncate nexus-model-copy" }, row.name),
          tick(row.selected, saving?.reasoningEffort === (row.id ?? ""))
        ))
      );
      return h(
        "div",
        {
          ref: root,
          className: "nexus-model-panel nexus-model-details",
          role: "group",
          "aria-label": name,
          "aria-busy": busy,
          onKeyDown: keyDown,
          onContextMenu: noSystemMenu
        },
        header,
        inEffort ? effortList() : h(
          "div",
          { className: "nexus-model-list scrollable" },
          h(
            "button",
            {
              type: "button",
              className: "nexus-model-cell",
              role: "switch",
              "aria-checked": enabled,
              "aria-disabled": target.locked,
              onClick: async () => {
                if (await commit({ kind: "toggle", route: route2 }) && !model) back();
              }
            },
            h("span", { className: "nexus-model-copy" }, t("enable")),
            pending?.models && spinner(),
            h("span", { className: "nexus-model-switch", "aria-hidden": true })
          ),
          !!options.length && h(
            "button",
            {
              type: "button",
              className: "nexus-model-cell",
              "data-effort": "",
              onClick: () => setEffortPane(true)
            },
            h("span", { className: "nexus-model-label" }, t("effort")),
            h("span", { className: "nexus-model-value" }, options.find((row) => row.selected)?.name),
            chevron()
          ),
          model && h(
            "div",
            { className: "nexus-scenario" },
            h(
              "div",
              { className: "nexus-scenario-heading" },
              t("scenario"),
              dirty && h(
                "button",
                { type: "button", disabled: target.locked, onClick: () => {
                  editor.current?.focus({ preventScroll: true });
                  void saveScenario();
                } },
                saving?.scenario !== void 0 ? t("saving") : t("save")
              )
            ),
            h("textarea", {
              ref: editor,
              rows: 3,
              "aria-label": t("scenario"),
              value,
              maxLength: maxScenarioLength,
              readOnly: target.locked,
              onChange: (e) => {
                const text = e.target.value;
                setDraft(text);
                store.setScenarioDraft(route2, text.trim() === scenario ? void 0 : text);
              }
            })
          )
        )
      );
    }
    function Panel({ store, directory, state, data, target, t, mobile, busy, pending, loadError, close, embedded, reportFailure }) {
      const id = React.useId();
      const root = React.useRef(null);
      const list = React.useRef(null);
      const input = React.useRef(null);
      const [query, setQuery] = React.useState("");
      const [cursor, setCursor] = React.useState();
      const [detail, setDetail] = React.useState();
      const scrollTop = React.useRef(0);
      React.useEffect(() => {
        if (!store.snapshot().busy) void store.load();
        void directory.load().catch(() => {
        });
      }, [store, directory]);
      const [images, setImages] = React.useState();
      React.useEffect(() => {
        const groups2 = state.groups;
        if (!groups2.length || groups2.every((group) => group.models.every((m) => m.inputModalities))) return;
        let live = true;
        void store.imageRoutes(groups2).then((routes) => {
          if (live) setImages({ groups: groups2, routes });
        });
        return () => {
          live = false;
        };
      }, [state.groups, store]);
      const search = state.groups.reduce((n, group) => n + group.models.length, 0) > 4;
      const account = modelText("provider.account");
      const groups = React.useMemo(() => modelGroups(state, search ? query : "", resolve, account), [state, search, query, account]);
      const models = groups.flatMap((group) => group.models);
      const unavailable = state.status === "ready" && !query ? target.models.filter((route2) => !modelOf(state, route2)) : [];
      const selected = models.findIndex((row) => contains(target.models, row.route));
      const length = models.length + unavailable.length + target.resets.length;
      const active = Math.min(cursor ?? Math.max(selected, 0), length - 1);
      const disabled = target.locked;
      const rowAt = (n) => root.current?.querySelector(`button[data-row="${n}"]`);
      const focus = (n) => {
        const item = rowAt(n);
        if (!item) return;
        if (search && !mobile && n < models.length) input.current?.focus({ preventScroll: true });
        else item.focus({ preventScroll: true });
        item.scrollIntoView({ block: "nearest" });
      };
      React.useEffect(() => {
        if (!search) setQuery("");
      }, [search]);
      React.useLayoutEffect(() => {
        if (detail) return;
        if (list.current) list.current.scrollTop = scrollTop.current;
        if (search && !mobile) input.current?.focus({ preventScroll: true });
        else if (length > 0) rowAt(active)?.focus({ preventScroll: true });
        else root.current?.focus({ preventScroll: true });
        rowAt(active)?.scrollIntoView({ block: "nearest" });
      }, [detail, search, mobile, length > 0, !!data]);
      React.useLayoutEffect(() => {
        if (active >= 0) rowAt(active)?.scrollIntoView({ block: "nearest" });
      }, [active, query]);
      React.useEffect(() => {
        const host = list.current;
        if (!host || !window.IntersectionObserver) return;
        const observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const stuck = !!entry.rootBounds && entry.boundingClientRect.top < entry.rootBounds.top;
            entry.target.parentElement?.toggleAttribute("data-stuck", stuck);
          }
        }, { root: host });
        host.querySelectorAll(".nexus-group-start").forEach((el) => observer.observe(el));
        return () => observer.disconnect();
      }, [groups, detail, !!data]);
      if (detail && data) return h(ModelDetails, {
        store,
        data,
        route: detail,
        target,
        state,
        t,
        busy,
        pending,
        reportFailure,
        back: () => setDetail(void 0)
      });
      function openModel(route2, index2) {
        if (disabled) return;
        scrollTop.current = list.current?.scrollTop ?? 0;
        setCursor(index2);
        setDetail(route2);
      }
      async function choose(edit) {
        if (disabled) return;
        const problem3 = await target.change(edit);
        if (problem3) {
          reportFailure?.(problem3);
          return;
        }
        close();
      }
      function keyDown(event) {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "Escape" || event.key === "Tab" && event.shiftKey) {
          if (embedded && event.key === "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        const editing = event.target === input.current;
        if (editing && event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          if (editing && active >= 0 && active < models.length) rowAt(active)?.click();
          else if (editing && event.key === "Tab" && length) focus(active);
          else if (event.target instanceof HTMLButtonElement) event.target.click();
          else if (!length) close();
          return;
        }
        if (editing && (event.key === "Home" || event.key === "End")) return;
        const next = nextRow(event.key, active, length);
        if (next !== void 0) {
          event.preventDefault();
          event.stopPropagation();
          setCursor(next);
          focus(next);
        }
      }
      const rowProps = (index2) => ({
        type: "button",
        id: `${id}-r${index2}`,
        "data-row": index2,
        "aria-disabled": disabled,
        className: "nexus-model-row",
        "data-highlighted": active === index2 ? "" : void 0,
        tabIndex: search && !mobile ? -1 : 0,
        onFocus: () => setCursor(index2),
        onMouseMove: () => {
          if (!disabled && active !== index2) {
            if (search) setCursor(index2);
            else rowAt(index2)?.focus();
          }
        }
      });
      const title = (name, badge, tone) => h(
        "span",
        { className: "nexus-model-copy" },
        h("span", { className: "nexus-model-name" }, !badge ? name : h(
          "span",
          { className: "nexus-model-badged" },
          h("span", { className: "nexus-truncate" }, name),
          h("span", { className: "nexus-model-tag", "data-tone": tone }, badge)
        ))
      );
      let index = 0;
      function modelRow(route2, model, badge) {
        const position = index++;
        const name = model?.name ?? t("removed");
        const checked = contains(target.models, route2);
        const saving = !!pending?.models && checked !== contains(pending.models, route2);
        const image = model?.inputModalities?.includes("image") ?? (images?.groups === state.groups && contains(images.routes, route2));
        const description = [t(checked ? "enabled" : "disabled"), image && t("vision"), !!model?.reasoning?.efforts.length && t("reasoning")];
        return h("button", {
          ...rowProps(position),
          key: JSON.stringify(route2),
          role: "menuitem",
          title: name,
          "aria-description": description.filter(Boolean).join(" · "),
          "data-provider-id": route2.provider,
          "data-model-id": route2.model,
          onClick: () => openModel(route2, position)
        }, title(name, badge, model?.badge?.tone), saving ? spinner() : h("span", {
          className: "nexus-model-state",
          "aria-hidden": true,
          "data-enabled": checked
        }, checked && check()), chevron());
      }
      const rows = groups.map((group) => h(
        "div",
        { key: group.id, className: "nexus-model-group", role: "group", "aria-label": group.name },
        h("span", { className: "nexus-group-start", "aria-hidden": true }),
        h("div", { className: "nexus-group-heading", "aria-hidden": true }, group.name),
        group.models.map(({ model, route: route2, badge }) => modelRow(route2, model, badge))
      ));
      const unavailableRows = unavailable.map((route2) => modelRow(route2));
      const reset = target.resets.map((row) => h("button", {
        ...rowProps(index++),
        key: row.id,
        role: "menuitemradio",
        "aria-checked": row.selected,
        onClick: () => void choose({ kind: row.id })
      }, title(row.label), tick(row.selected, pending?.followParent === (row.id === "parent"))));
      const failed = state.status === "error" && !models.length;
      const problem2 = loadError ?? (failed ? t("unavailable") : void 0);
      const refresh = () => {
        if (loadError) void store.refresh();
        if (failed) void directory.load().catch(() => {
        });
      };
      return h(
        "div",
        {
          ref: root,
          className: "nexus-model-panel",
          tabIndex: -1,
          role: "group",
          "aria-label": t("models"),
          "aria-busy": busy,
          onKeyDown: keyDown,
          onContextMenu: noSystemMenu
        },
        !data && !loadError && h("div", { className: "nexus-model-empty", role: "status" }, t("loading")),
        search && data && h(
          "div",
          { className: "nexus-model-search" },
          h("input", {
            ref: input,
            type: "text",
            role: "searchbox",
            autoComplete: "off",
            spellCheck: false,
            value: query,
            placeholder: modelText("search.placeholder"),
            "aria-label": modelText("search.placeholder"),
            "aria-controls": id,
            "aria-activedescendant": active >= 0 && active < models.length ? `${id}-r${active}` : void 0,
            onChange: (e) => {
              setQuery(e.target.value);
              setCursor(0);
            }
          }),
          query && h("button", {
            type: "button",
            "aria-label": modelText("search.clear"),
            className: "nexus-model-clear",
            onClick: () => {
              setQuery("");
              setCursor(0);
              input.current?.focus();
            }
          }, icon("dsw-icon-close-fill-regular", 14, ""))
        ),
        problem2 && h(
          "div",
          { className: "nexus-model-error", role: "alert" },
          h("span", null, problem2),
          h("button", { type: "button", onClick: refresh }, modelText("action.reload"))
        ),
        data && h(
          "div",
          { ref: list, className: "nexus-model-list scrollable", id, role: "menu", "aria-label": t("models") },
          rows,
          unavailableRows,
          !models.length && !unavailable.length && !failed && h(
            "div",
            { className: "nexus-model-empty", role: "status" },
            modelText(state.status === "loading" || state.status === "idle" ? "status.loading" : query ? "search.empty" : "empty.models")
          )
        ),
        data && h("div", { className: "nexus-model-controls", role: "menu" }, reset)
      );
    }
    function Header({ caption, effort, saving, useDocumentPortal, ...props }) {
      const Portal = useDocumentPortal();
      const trigger = React.useRef(null);
      const panel = React.useRef(null);
      const [open, setOpen] = React.useState(false);
      const [toast, setToast] = React.useState();
      const id = React.useId();
      React.useEffect(() => {
        if (saving) setToast(void 0);
      }, [saving]);
      React.useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(void 0), 4e3);
        return () => window.clearTimeout(timer);
      }, [toast]);
      const close = () => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      };
      useFloatingMenu(React, open, false, setOpen, trigger, panel, true);
      return h(
        React.Fragment,
        null,
        h(
          "button",
          {
            ref: trigger,
            type: "button",
            className: "nexus-preset nexus-model-trigger",
            "aria-label": `${props.t("models")}: ${caption}${effort ? ` · ${effort}` : ""}`,
            "aria-haspopup": "menu",
            "aria-expanded": open,
            "aria-controls": open ? id : void 0,
            "aria-busy": saving,
            onContextMenu: noSystemMenu,
            onClick: () => open ? close() : setOpen(true),
            onKeyDown: (event) => {
              if (event.key === "Escape") close();
              else if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                setOpen(true);
              }
            }
          },
          h("span", { className: "nexus-truncate" }, caption),
          effort && h("span", { className: "nexus-truncate nexus-model-effort" }, effort),
          saving ? spinner() : icon("dsw-icon-chevron-down-outline-regular", 12, "nexus-preset-chevron")
        ),
        open && h(Portal, null, h("div", {
          ref: panel,
          id,
          className: "nexus-menu nexus-model-surface",
          "data-menu-material": "translucent"
        }, h(Panel, { ...props, close, reportFailure: (text) => setToast({ text }) }))),
        toast && h(Portal, null, h(
          "div",
          { role: "alert", className: "nexus-model-toast" },
          icon("dsw-icon-warning-outline-regular", 16, "nexus-model-warning"),
          toast.text
        ))
      );
    }
    return { Header, Panel };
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
  function valid(value) {
    return record(value) && typeof value.preset === "string" && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0 && typeof value.locked === "boolean" && Array.isArray(value.models) && value.models.every(route) && value.models.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i) && (value.modelSettings === void 0 || Array.isArray(value.modelSettings) && value.modelSettings.every(isModelSetting) && value.modelSettings.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i)) && (!value.followParent || !value.models.length) && (!value.reasoningEffort || value.models.length === 1) && Array.isArray(value.presets) && value.presets.every(preset) && (value.defaultModel === void 0 || route(value.defaultModel)) && (value.followParent === void 0 || typeof value.followParent === "boolean") && (value.reasoningEffort === void 0 || typeof value.reasoningEffort === "string") && (value.activeWorkers === void 0 || Number.isSafeInteger(value.activeWorkers));
  }
  function problem(status, value) {
    const code = record(value) ? value.error : void 0;
    if (status === 401 || status === 403) return "access";
    if (status === 409 && (code === "locked" || code === "stale" || code === "session")) return code;
    if (status === 422 && (code === "models" || code === "effort" || code === "preset")) return code;
    if (status === 400 || status === 415 || status === 422) return "invalid";
    if (status === 503 && code === "storage") return "storage";
    return "unavailable";
  }
  function confirms(before, change, after, revision = before.revision + 1) {
    const expected = modelPreference(before, change);
    const actual = modelPreference(after);
    const { models, modelSettings = [] } = expected;
    return after.revision === revision && after.preset === (change.preset ?? before.preset) && after.models.length === models.length && models.every((route2, i) => sameRoute(route2, after.models[i])) && !!after.followParent === !!expected.followParent && after.reasoningEffort === expected.reasoningEffort && modelSettings.length === (actual.modelSettings?.length ?? 0) && modelSettings.every((row) => {
      const found = settingFor(actual, row);
      return found && found.reasoningEffort === row.reasoningEffort && found.scenario === row.scenario;
    });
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
    // Both entry points unmount their panel on outside clicks. Keep unsaved text local to this session.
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
    scenarioDraft(route2) {
      return this.drafts.get(JSON.stringify([route2.provider, route2.model]));
    }
    setScenarioDraft(route2, text) {
      const key2 = JSON.stringify([route2.provider, route2.model]);
      if (text === void 0) this.drafts.delete(key2);
      else this.drafts.set(key2, text);
    }
    set(state) {
      this.current = state;
      this.listeners.forEach((fn) => fn());
    }
    // Cache only against the exact host directory generation shared by the two mounted entries.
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
    async request(signal, change, revision) {
      try {
        const response = await this.send(change ? path : path + "?sessionId=" + encodeURIComponent(this.id), {
          method: change ? "POST" : "GET",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15e3)]),
          cache: "no-store",
          ...change ? {
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sessionId: this.id, revision, ...change })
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
        if (change && data) {
          const outcome = await this.request(signal, change, data.revision);
          if (signal.aborted) return;
          const ack = outcome.data && confirms(data, change, outcome.data);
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
          read = await this.request(signal);
          if (signal.aborted) return;
        } while (this.queuedReload);
        const fresh = read.data && (!data || read.data.revision > data.revision || confirms(data, {}, read.data, data.revision)) ? read.data : void 0;
        if (change && data) {
          const verified = fresh && confirms(data, change, fresh);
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
    ".nexus-preset,.nexus-action,.nexus-badge{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:min(100%,240px);min-height:28px;padding:0 8px;font-size:13px;font-weight:500;line-height:20px;white-space:nowrap}",
    ".nexus-badge{box-sizing:border-box;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary);cursor:default;user-select:none;-webkit-user-select:none}",
    ".nexus-header-group{display:inline-flex;align-items:center;gap:2px;min-width:0}",
    ".nexus-preset[aria-disabled=true]{color:var(--dsw-alias-label-quaternary)}",
    ".nexus-preset[aria-disabled=true],.nexus-item:disabled,.nexus-item[aria-disabled=true]{cursor:default}",
    ".nexus-preset[aria-expanded=true],.nexus-menu .nexus-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}",
    ".nexus-preset-icon,.nexus-title,.nexus-preset-check{flex:none;color:var(--dsw-alias-label-primary)}",
    ".nexus-badge .nexus-preset-icon,.nexus-badge .nexus-title{color:var(--dsw-alias-label-secondary)}",
    ".nexus-preset-chevron{flex:none;color:var(--dsw-alias-label-caption)}",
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
    "@media(hover:hover){.nexus-preset:hover:not([aria-disabled=true]),.nexus-action:hover,.nexus-item:hover:not(:disabled):not([aria-disabled=true]){background:var(--dsw-alias-interactive-bg-hover)}}",
    "@media(max-width:640px){.nexus-preset,.nexus-badge{max-width:min(100%,42vw)}.nexus-action{max-width:36vw}}",
    "@media(pointer:coarse){.nexus-action,.nexus-item{min-height:36px}}",
    // DSH ModelSelect and MenuGroup row geometry; the composer already owns the lower surface.
    ".nexus-model-trigger{font-weight:400;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);height:28px;padding:0 4px 0 8px}",
    ".nexus-model-effort{flex-shrink:1000;color:var(--dsw-alias-label-caption)}",
    ".nexus-model-trigger .nexus-preset-chevron{transition:transform 120ms ease}.nexus-model-trigger[aria-expanded=true] .nexus-preset-chevron{transform:rotate(180deg)}",
    ".nexus-menu.nexus-model-surface{display:flex;flex-direction:column;width:fit-content;height:fit-content;overflow:hidden;color:var(--dsw-alias-label-primary);max-height:min(360px,calc(100dvh - 96px))}",
    ".nexus-model-panel{display:flex;flex-direction:column;box-sizing:border-box;min-width:0;min-height:0;max-height:min(352px,calc(100dvh - 104px));color:var(--dsw-alias-label-primary);outline:0;overflow:hidden;font-size:13px;line-height:20px;font-weight:400;text-align:start}",
    ".nexus-model-list{min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scroll-padding-top:22px}",
    ".nexus-model-cell,.nexus-model-row,.nexus-model-clear{appearance:none;-webkit-appearance:none;display:flex;align-items:center;gap:6px;box-sizing:border-box;width:auto;min-width:100%;max-width:100%;margin:0;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;font-weight:400;line-height:20px;text-align:start;cursor:pointer;outline:none;touch-action:manipulation;user-select:none;-webkit-user-select:none}",
    ".nexus-model-cell{height:34px;padding:0 8px;flex:none;white-space:nowrap}",
    ".nexus-model-label{flex:none}",
    ".nexus-model-value{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary)}",
    ".nexus-model-chevron{flex:none;width:12px;height:12px;color:var(--dsw-alias-label-tertiary)}",
    ".nexus-model-controls{flex:none}",
    ".nexus-model-row{min-height:34px;line-height:18px;padding:5px 7px}",
    ".nexus-model-cell:disabled,.nexus-model-panel [aria-disabled=true]{cursor:default}",
    ".nexus-model-cell:focus-visible,.nexus-model-row:focus-visible,.nexus-model-panel [data-highlighted],.nexus-model-clear:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}",
    "@media(hover:hover){.nexus-model-cell:hover:not(:disabled),.nexus-model-clear:hover{background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-model-copy{display:flex;flex:1;flex-direction:column;min-width:0}",
    ".nexus-model-name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:400;line-height:18px}",
    ".nexus-model-badged{display:inline-flex;align-items:center;max-width:100%;gap:4px;vertical-align:baseline;white-space:nowrap}",
    ".nexus-model-check,.nexus-model-tick{display:grid;place-items:center;flex:0 0 14px;width:14px;height:14px;color:var(--dsw-alias-label-primary)}",
    ".nexus-model-state{display:grid;place-items:center;box-sizing:border-box;flex:none;width:16px;height:16px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-1)}",
    ".nexus-model-state[data-enabled=true]{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill)}",
    ".nexus-model-state .nexus-model-check{width:12px;height:12px;color:var(--dsw-alias-label-primary-foreground)}",
    ".nexus-details-back{font-weight:500}.nexus-model-details .nexus-model-list{scroll-padding-top:0}",
    ".nexus-model-switch{display:block;flex:none;box-sizing:border-box;width:36px;height:20px;padding:2px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3)}",
    '.nexus-model-switch::after{content:"";display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb)}',
    "[aria-checked=true]>.nexus-model-switch{background:var(--dsw-alias-brand-primary)}",
    "[aria-checked=true]>.nexus-model-switch::after{background:var(--dsw-alias-label-primary-foreground);transform:translateX(16px)}",
    ".nexus-scenario{display:flex;flex-direction:column;gap:4px;padding:2px 8px 8px}",
    ".nexus-scenario-heading{display:flex;align-items:center;justify-content:space-between;min-height:28px}",
    ".nexus-scenario-heading button{appearance:none;font:inherit;cursor:pointer;background:transparent;border:0;border-radius:var(--dsw-radius-sm);padding:4px 6px;color:var(--dsw-alias-state-business-primary)}",
    ".nexus-scenario-heading button:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}",
    ".nexus-scenario textarea{appearance:none;box-sizing:border-box;min-width:0;width:100%;resize:none;padding:6px 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;text-align:start;outline:none;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}",
    ".nexus-scenario textarea:focus{border-color:var(--dsw-alias-state-business-primary)}",
    "@media(hover:hover){.nexus-model-details .nexus-model-row:hover,.nexus-scenario-heading button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-model-tag{flex:none;display:inline-flex;align-items:center;padding:1px 8px;font-size:11px;line-height:17px;font-weight:500;white-space:nowrap;border-radius:999px}",
    ".nexus-model-tag[data-tone]{background:color-mix(in srgb,currentColor 10%,transparent)}",
    ".nexus-model-tag[data-tone=neutral]{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}",
    ".nexus-model-tag[data-tone=info]{color:var(--dsw-alias-state-business-primary)}",
    ".nexus-model-tag[data-tone=success]{color:var(--dsw-alias-state-success-primary)}",
    ".nexus-model-tag[data-tone=warning]{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,currentColor 12%,transparent)}",
    ".nexus-model-group{position:relative}.nexus-model-group+.nexus-model-group{margin-top:3px}",
    ".nexus-group-start{position:absolute;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none}",
    ".nexus-group-heading{position:sticky;top:0;z-index:1;padding:4px 7px 2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-weight:500;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}",
    ".nexus-model-group[data-stuck] .nexus-group-heading{background:var(--dsw-alias-menu-group-header-fill)}",
    ".nexus-model-search{display:flex;align-items:center;position:relative;flex:none;padding:5px 7px;min-height:20px;margin:2px 0 3px}",
    ".nexus-model-search input{flex:1;min-width:0;width:100%;padding:0 26px 0 0;margin:0;outline:none;border:0;appearance:none;color:var(--dsw-alias-label-primary);background:transparent;font-family:inherit;font-size:12px;line-height:normal;font-weight:400}",
    ".nexus-model-search input::placeholder{color:var(--dsw-alias-label-caption)}",
    ".nexus-model-clear{position:absolute;right:4px;min-width:24px;width:24px;height:24px;justify-content:center;color:var(--dsw-alias-label-secondary);padding:0;border-radius:50%}",
    ".nexus-model-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);padding:8px}",
    ".nexus-model-error{display:flex;align-items:flex-start;justify-content:space-between;gap:6px;margin-bottom:3px;padding:6px 7px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}",
    ".nexus-model-error button{flex:none;padding:0;border:none;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}",
    ".nexus-model-toast{position:fixed;top:40px;left:50%;z-index:1100;pointer-events:none;display:flex;align-items:center;gap:10px;width:max-content;max-width:min(640px,calc(100vw - 48px));padding:12px 16px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);font-size:14px;line-height:22px;box-shadow:var(--dsw-shadow-lv3);transform:translateX(-50%);animation:nexus-toast-fade 1s ease 3s forwards}",
    ".nexus-model-warning{color:var(--dsw-alias-state-warn-label)}",
    "@keyframes nexus-toast-fade{to{opacity:0;visibility:hidden}}",
    ".nexus-model-loader{flex:none;box-sizing:border-box;width:14px;height:14px;border-radius:50%;color:var(--dsw-alias-label-tertiary);border:1.2px solid color-mix(in srgb,currentColor 20%,transparent);border-top-color:currentColor;animation:nexus-spin 1s linear infinite}",
    "@keyframes nexus-spin{to{transform:rotate(1turn)}}",
    "@media(prefers-reduced-motion:reduce){.nexus-model-loader{animation:none}}",
    "@media(pointer:coarse){.nexus-model-search input,.nexus-scenario textarea{font-size:16px}.nexus-model-details .nexus-model-cell,.nexus-model-details .nexus-model-row{min-height:40px}}"
  ].join("");

  // src/client/index.ts
  var key = "nexus-worker-models";
  var locale = "dsh.nexus";
  var maxCachedStores = 64;
  window.__ModuleLoader__.load({
    id: "dsh-nexus",
    factory(require2) {
      const React = require2("react");
      const h = React.createElement;
      const PresetMenu = createPresetMenu(React);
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
        ctx.effect(() => ctx.remote.$on("settings/document-updated", (namespace) => {
          if (namespace === "subagent-model-selection-settings") refresh();
        }));
        ctx.on("connection/reset", refresh);
        function visible(component) {
          return function NexusOnly(props) {
            const selected = props.useProjection("agentPreset");
            const recorded = props.useSessions((s) => s.byId[props.sessionId]?.projectionValues?.agentPreset);
            const child = props.useSessions((s) => s.byId[props.sessionId]?.origin === "subagent");
            if (child || (selected ?? recorded) !== presetId) return null;
            return h(component, { ...props, key: props.sessionId, store: getStore(props.sessionId) });
          };
        }
        function useSessionStarted(props) {
          const selectable = props.useProjection("agentPresetSelectable");
          const blank = props.useSessions((s) => s.byId[props.sessionId]?.blank);
          return selectable === false || selectable === "started" || blank === false;
        }
        function useSettings(store, started = false) {
          const state = React.useSyncExternalStore(store.subscribe, store.snapshot);
          React.useLayoutEffect(() => store.mount(started), [store, started]);
          return state;
        }
        function iconSvg(id, size, className) {
          return h(
            "svg",
            { width: size, height: size, className, "data-icon": id, "aria-hidden": true },
            h("use", { href: "#" + id })
          );
        }
        function retry(store, t, error, label) {
          const text = `${t(label)} · ${t(errorLabel[error])} · ${t("retry")}`;
          return h(
            "button",
            { type: "button", className: "nexus-action", onClick: () => void store.refresh(), onContextMenu: noSystemMenu },
            h("span", { className: "nexus-truncate", role: "status" }, text)
          );
        }
        function LockedPresetBadge({ text, t }) {
          return h(
            "span",
            {
              className: "nexus-badge",
              "aria-label": `${t("preset")}: ${text} (${t("lockedTag")})`,
              onContextMenu: noSystemMenu
            },
            iconSvg("dsw-icon-agent-preset-outline-regular", 15, "nexus-preset-icon"),
            h("span", { className: "nexus-title" }, t("workers")),
            h("span", { className: "nexus-truncate" }, text)
          );
        }
        function WorkerPreset(props) {
          const { store, t } = props;
          const started = useSessionStarted(props);
          const { data, error, pending } = useSettings(store, started);
          const [presetError, setPresetError] = React.useState(false);
          const items = data?.presets.map((p) => presetText(p, presetLocale)) ?? [];
          const active = items.find((p) => p.id === (pending?.preset ?? data?.preset));
          const saving = Boolean(pending && "preset" in pending);
          const text = !data ? t("loading") : saving ? t("saving") : active?.name ?? t(items.length ? "missing" : "none");
          if (data?.locked || started && data) {
            return h(LockedPresetBadge, { text, t });
          }
          return error && (!data || presetError) ? retry(store, t, error, "workers") : h(
            PresetMenu,
            {
              label: t("preset") + ": " + text,
              current: active?.id,
              busy: saving || !data,
              items,
              choose: (preset2) => void store.load({ preset: preset2 }).then(() => setPresetError(!!store.snapshot().error))
            },
            h("span", { className: "nexus-title" }, t("workers")),
            h("span", { className: "nexus-truncate" }, text)
          );
        }
        const hero = "conversation.hero.options";
        const headerUtilities = "conversation.session.header.utilities";
        const menu = "conversation.input.model.options";
        ctx.slots.inject(hero, () => ctx.slots.register({ name: hero, id: "nexus-worker", locale, order: -100 }, visible(WorkerPreset)));
        ctx.inject(["modelDirectories"], (scope) => {
          const { Header, Panel } = createModelPicker(React, (text) => scope.locale.resolveText(text), scope.locale.bind("model"), iconSvg);
          const pane = "conversation.input.model.pane";
          function ModelControl(props) {
            const { store, t, entry, locked } = props;
            const mobile = props.useMobile();
            const started = useSessionStarted(props);
            const { data, pending, busy, error } = useSettings(store, started);
            const directory = scope.modelDirectories.directoryFor(store.id);
            const state = React.useSyncExternalStore((fn) => directory.store.subscribe(fn), () => directory.store.getSnapshot());
            const saving = !!pending && ("models" in pending || "setting" in pending || "reasoningEffort" in pending);
            const { name: caption, effort } = data ? modelLabel(data, state, t) : { name: t(error ? "retry" : "loading") };
            if (entry) return h(
              "button",
              {
                type: "button",
                className: "nexus-model-cell",
                role: "menuitem",
                "data-model-menu-pane": key,
                disabled: !!locked,
                "aria-haspopup": "menu",
                "aria-label": `${t("models")}: ${caption}`,
                onClick: () => props.openPane?.({ key, title: t("models") }),
                onContextMenu: noSystemMenu
              },
              h("span", { className: "nexus-model-label" }, t("models")),
              h("span", { className: "nexus-model-value" }, caption),
              iconSvg("dsw-icon-chevron-right-outline-regular", 12, "nexus-model-chevron")
            );
            const target = data ? targetFor(store, data, state, t, !!locked || !!pending) : {
              locked: true,
              models: [],
              resets: [],
              change: async () => t("stale")
            };
            const common = {
              store,
              t,
              state,
              target,
              data,
              directory,
              mobile,
              busy,
              pending,
              loadError: !data && error ? t(errorLabel[error]) : void 0
            };
            if (props.pane) return h(Panel, { ...common, embedded: true, reportFailure: props.reportFailure, close: () => props.dismiss?.() });
            return h(Header, { ...common, caption, effort, saving, useDocumentPortal: props.useDocumentPortal });
          }
          function ActiveSessionBar(props) {
            const started = useSessionStarted(props);
            const { data, error } = useSettings(props.store, started);
            if (!data?.locked && !started) return null;
            if (error && !data) return retry(props.store, props.t, error, "workers");
            const preset2 = data?.presets.find((p) => p.id === data.preset);
            const text = preset2 ? presetText(preset2, presetLocale).name : data?.preset ?? props.t("loading");
            return h(
              "div",
              { className: "nexus-header-group", onContextMenu: noSystemMenu },
              h(LockedPresetBadge, { text, t: props.t }),
              h(ModelControl, props)
            );
          }
          scope.slots.inject(hero, () => scope.slots.register({ name: hero, id: key, locale, order: -90 }, visible(ModelControl)));
          scope.slots.inject(headerUtilities, () => scope.slots.register({ name: headerUtilities, id: "nexus-header", locale, order: -50 }, visible(ActiveSessionBar)));
          scope.slots.inject(menu, () => scope.slots.register({ name: menu, id: key, locale }, visible((props) => h(ModelControl, { ...props, entry: true }))));
          scope.slots.inject(pane, () => scope.slots.register({ name: pane, key, locale }, visible((props) => h(ModelControl, { ...props, pane: true }))));
        });
      } };
    }
  });
})();
//# sourceMappingURL=client.js.map
