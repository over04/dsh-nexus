// 由 npm run build 从 TypeScript 生成。

"use strict";
(() => {
  // src/reply.ts
  var primitives = ["summary", "items", "files", "comparison", "metrics", "telemetry"];
  var defaultTemplateId = "development";

  // src/templates.ts
  function section(id2, title2, kind = "items", limit = 400, highlight = false) {
    return { id: id2, title: title2, kind, limit, required: true, ...highlight ? { highlight } : {} };
  }
  var summary = section("summary", "结论", "summary", 180);
  var files = section("files", "涉及文件", "files", 2e3);
  var telemetry = section("telemetry", "执行概览", "telemetry");
  var points = section("points", "核心要点");
  var metrics = section("metrics", "核心指标", "metrics");
  var boundary = (title2) => section("boundary", title2, "items", 360, true);
  var builtins = [
    { id: defaultTemplateId, name: "开发交付", sections: [
      summary,
      section("changes", "关键改动与技术要点"),
      files,
      boundary("边界设计与自主判断"),
      telemetry
    ] },
    { id: "research", name: "调研选型", sections: [
      summary,
      section("options", "方案对比", "comparison", 600),
      boundary("前提假设与边界条件"),
      { ...metrics, title: "调研覆盖" },
      telemetry
    ] },
    { id: "diagnosis", name: "故障排查", sections: [
      { ...summary, title: "根因结论" },
      section("evidence", "证据与定位"),
      boundary("影响范围与边界"),
      section("fix", "修复方案"),
      telemetry
    ] },
    { id: "data", name: "数据与文档", sections: [summary, metrics, { ...points, title: "分项要点" }, boundary("前提说明"), telemetry] },
    { id: "brief", name: "通用简洁", sections: [summary, { ...points, limit: 220 }, { ...boundary("关键前提"), limit: 140 }] }
  ];
  function getTemplate(id2, custom = []) {
    return builtins.find((t) => t.id === id2) ?? custom.find((t) => t.id === id2) ?? builtins[0];
  }
  function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  var id = (text2) => typeof text2 === "string" && /^[a-z][a-z0-9-]{0,47}$/.test(text2) && text2 !== "constructor";
  var title = (text2) => typeof text2 === "string" && text2 === text2.trim() && text2.length > 0 && text2.length <= 64 && !/[\u0000-\u001f\u007f]/.test(text2);
  function sectionLimits(kind) {
    return { min: kind === "items" || kind === "comparison" ? 2 : 1, max: kind === "summary" ? 240 : 2e3 };
  }
  function isSection(value) {
    if (!record(value) || !id(value.id) || !title(value.title)) return false;
    const kind = primitives.find((p) => value.kind === p);
    if (!kind) return false;
    const { min, max } = sectionLimits(kind);
    return typeof value.required === "boolean" && typeof value.limit === "number" && Number.isInteger(value.limit) && value.limit >= min && value.limit <= max && (value.highlight === void 0 || typeof value.highlight === "boolean") && Object.keys(value).every((key) => ["id", "title", "kind", "required", "limit", "highlight"].includes(key));
  }
  function isTemplate(value) {
    if (!record(value) || !id(value.id) || !title(value.name) || Object.keys(value).length !== 3) return false;
    const { sections } = value;
    return Array.isArray(sections) && sections.length > 0 && sections.length <= 12 && sections.every(isSection) && new Set(sections.map((s) => s.id)).size === sections.length && sections.filter((s) => s.kind === "summary").length === 1 && sections.some((s) => s.kind === "summary" && s.required) && sections.filter((s) => s.kind === "telemetry").length <= 1;
  }

  // src/shared.ts
  var path = "/api/nexus/dispatch";
  var presetId = "nexus";
  var maxScenarioLength = 1024;
  function isDispatchValue(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  var maxProfileName = 64;
  function profileById(library, id2 = library.defaultId) {
    return library.profiles.find((row) => row.id === id2);
  }
  function validTemplateId(id2, custom) {
    return id2 === void 0 || typeof id2 === "string" && getTemplate(id2, custom).id === id2;
  }
  function validTemplates(value) {
    if (!Array.isArray(value) || !value.every(isTemplate)) return false;
    const all = [...builtins, ...value];
    return new Set(all.map((t) => t.id)).size === all.length && new Set(all.map((t) => t.name.trim().toLowerCase())).size === all.length;
  }
  function upsertTemplate(template, templates = []) {
    return templates.some((t) => t.id === template.id) ? templates.map((t) => t.id === template.id ? template : t) : [...templates, template];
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
    const templateId = change.templateId ?? current.templateId;
    return {
      preset: change.preset ?? current.preset,
      ...modelPreference(current, change),
      ...limit == null ? {} : { dispatchLimit: limit },
      ...templateId ? { templateId } : {}
    };
  }
  function matchesConfig(expected, after) {
    if (expected.dispatchLimit !== after.dispatchLimit || expected.templateId !== after.templateId) return false;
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

  // src/activity.ts
  var phases = ["research", "execute", "test"];
  var testStreakLimit = 3;

  // src/client/board-data.ts
  function duration(value) {
    const ms = Math.max(0, Math.floor(value));
    if (!ms) return "0s";
    if (ms < 1e3) return ms + "ms";
    if (ms < 6e4) return Math.floor(ms / 100) / 10 + "s";
    const minutes = Math.floor(ms / 6e4);
    if (minutes < 60) return `${minutes}m ${Math.floor(ms / 1e3) % 60}s`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }
  function share(count, total) {
    if (!total) return "—";
    const percent = Math.round(1e3 * count / total) / 10;
    if (count && !percent) return "<0.1%";
    if (count < total && percent === 100) return ">99.9%";
    return percent + "%";
  }
  function eventCount({ counts }) {
    return phases.reduce((total, phase) => total + counts[phase], 0);
  }
  function indexActivity({ workers, events, files: files2, coordinatorId }) {
    const byId = /* @__PURE__ */ new Map();
    for (const worker of workers) byId.set(worker.id, { id: worker.id, coordinator: false, worker, events: [] });
    const ordered = [...events].sort((a, b) => a.start - b.start);
    const streaks = /* @__PURE__ */ new Set();
    const live = [];
    for (const event of ordered) {
      const id2 = event.agentId;
      let lane = byId.get(id2);
      if (!lane) {
        lane = { id: id2, coordinator: id2 === coordinatorId, events: [] };
        byId.set(id2, lane);
      }
      lane.events.push(event);
      if (event.end === void 0) {
        if (!lane.worker || lane.worker.status === "running") lane.current = event;
        live.push(event);
      }
      if (event.phase === "test" && lane.events.length >= testStreakLimit && lane.events.slice(-testStreakLimit).every((item) => item.phase === "test")) streaks.add(event);
    }
    const groups = { source: [], test: [], other: [] };
    for (const file of files2) groups[file.kind].push(file);
    const lanes = [...byId.values()];
    const active = lanes.filter((lane) => lane.worker ? lane.worker.status === "running" : lane.current);
    return { byId, lanes, ordered, streaks, groups, live, active };
  }
  function durationsAt(activity, live, now) {
    const { durations, sampledAt } = activity;
    if (sampledAt === void 0 || !live.length) return durations;
    const result = { ...durations };
    for (const event of live) result[event.phase] += Math.max(0, now - Math.max(sampledAt, event.start));
    return result;
  }
  function timelineRange(lanes, now) {
    let start = Infinity, end = -Infinity;
    for (const { worker, events } of lanes) {
      if (worker) {
        start = Math.min(start, worker.startedAt);
        end = Math.max(end, worker.status === "running" ? now : worker.endedAt ?? worker.startedAt);
      }
      for (const event of events) {
        start = Math.min(start, event.start);
        end = Math.max(end, event.end ?? now);
      }
    }
    if (!Number.isFinite(start)) return;
    const span = Math.max(0, end - start);
    const position = (time) => span ? Math.min(100, Math.max(0, 100 * (time - start) / span)) : 0;
    return { span, position };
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
    function icon(id2, size, className) {
      return h(
        "svg",
        { width: size, height: size, className, "data-icon": id2, "aria-hidden": true },
        h("use", { href: "#" + id2 })
      );
    }
    return function PresetMenu({ label, current, busy, items, choose, children, actions, Portal }) {
      const id2 = React.useId();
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
      function keyDown2(event) {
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
          id: id2,
          role: "menu",
          className: "nexus-menu",
          "aria-label": label,
          "data-menu-material": "translucent",
          onKeyDown: keyDown2,
          onContextMenu: noSystemMenu
        },
        items.map((item) => h(
          "button",
          {
            type: "button",
            key: item.id,
            tabIndex: -1,
            disabled: item.disabled,
            "aria-haspopup": item.dialog ? "dialog" : void 0,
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
              h(
                "span",
                { className: "nexus-status" },
                h("span", { className: "nexus-preset-name", title: item.name }, item.name),
                item.badges?.map((badge) => h("span", { key: badge.label, className: "nexus-tag", "data-tone": badge.tone }, badge.label))
              ),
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
            "aria-controls": open ? id2 : void 0,
            "aria-busy": busy,
            "aria-disabled": disabled,
            onKeyDown: keyDown2,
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

  // src/client/board-style.ts
  var css = [
    ".nexus-action.nexus-board-trigger{flex:none;padding:0 6px;gap:5px;font-variant-numeric:tabular-nums;border-radius:8px}",
    ".nexus-board-trigger .nexus-board-ring{width:17px;height:17px;stroke-width:14}",
    ".nexus-action.nexus-board-trigger[data-warning=true]{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,currentColor 12%,transparent)}",
    ".nexus-board-dot{display:inline-block;width:6px;height:6px;flex:none;border-radius:50%;vertical-align:middle}",
    ".nexus-board-badge{display:inline-flex;align-items:center;white-space:nowrap;padding:1px 8px;border-radius:999px;font-size:11px;line-height:17px;font-weight:500;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,currentColor 10%,transparent)}",
    ".nexus-board,.nexus-board-anchor{box-sizing:border-box;min-width:0;width:100%;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:start;font-variant-numeric:tabular-nums}",
    ".nexus-board section,.nexus-board-tabs{container-type:inline-size}.nexus-board-notice{margin-bottom:8px}",
    ".nexus-board-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px 7px;min-width:0}",
    ".nexus-board-detail,.nexus-board-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}",
    ".nexus-board-empty{padding:28px 8px;text-align:center}",
    ".nexus-board strong,.nexus-board-anchor strong{font-weight:600}",
    ".nexus-board-anchor{display:grid;gap:7px;appearance:none;touch-action:manipulation;cursor:pointer;padding:9px 12px;border:1px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}",
    ".nexus-board-more{font-size:12px;font-weight:500;color:var(--dsw-alias-state-business-primary);margin-inline-start:auto}",
    ".nexus-board-strip{border:0;width:100%;height:5px;display:flex;overflow:hidden;border-radius:4px;accent-color:var(--dsw-alias-state-business-primary)}",
    ".nexus-board-lines{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:3px 16px;font-size:12px}",
    ".nexus-board-lines .nexus-board-row{flex-wrap:nowrap}.nexus-board-lines .nexus-board-name{max-width:32%;font-weight:500}.nexus-board-lines .nexus-board-detail{flex:1}",
    // Segmented tabs and panels share the surrounding dialog or side pane scrollport.
    ".nexus-board-tabs{position:sticky;top:0;z-index:1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:2px;border-radius:11px;background:var(--dsw-alias-bg-module-platform)}",
    ".nexus-board-tabs>span{box-sizing:border-box;position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px)/3);border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-3);transition:transform .18s ease;pointer-events:none}",
    ".nexus-board-tabs .nexus-action{position:relative;min-height:30px;max-width:none;border-radius:9px;padding:0 3px;font-size:13px;font-weight:400;color:var(--dsw-alias-label-secondary)}",
    ".nexus-board-tabs .nexus-action[aria-selected=true]{font-weight:500;color:var(--dsw-alias-label-primary)}",
    ".nexus-board [role=tabpanel]{padding-top:15px;min-width:0}.nexus-board section+section{margin-top:20px}",
    ".nexus-board [role=tabpanel]:focus-visible,.nexus-board-anchor:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}",
    ".nexus-board h4{display:flex;align-items:center;gap:6px;font:inherit;font-weight:600;color:inherit;margin:0;margin-inline-end:auto}",
    ".nexus-board h4+.nexus-board-file,.nexus-board-worker{margin-top:7px}",
    // The doughnut and table show counts; elapsed time is a separate measure.
    ".nexus-board-distribution{display:flex;align-items:center;gap:clamp(10px,4cqi,22px);margin:10px 0 14px}",
    ".nexus-board-total{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none;width:clamp(80px,24cqi,108px);aspect-ratio:1;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}",
    ".nexus-board-total strong{font-size:clamp(16px,5cqi,21px);line-height:1.2;color:var(--dsw-alias-label-primary)}.nexus-board-total .nexus-board-ring{position:absolute;inset:0;width:100%;height:100%}",
    ".nexus-board-distribution table{flex:1;border-spacing:0;min-width:0;font:inherit;font-size:12px;text-align:end;color:var(--dsw-alias-label-primary)}",
    ".nexus-board-distribution :is(td,th){padding:2px 0 2px 5px;font-weight:400;text-align:end}.nexus-board-distribution th:first-child{text-align:start;padding-inline-start:0}",
    ".nexus-board-distribution thead th{color:var(--dsw-alias-label-secondary);font-size:11px}.nexus-board-distribution td:nth-child(3){font-weight:600}",
    ".nexus-board :is(th,.nexus-board-metrics) .nexus-board-dot{margin-inline-end:6px;vertical-align:2px}",
    ".nexus-board-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}",
    ".nexus-board-metrics>div,.nexus-board-worker{border:1px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:10px 12px}",
    ".nexus-board-metrics>div>span{color:var(--dsw-alias-label-secondary);font-size:12px}.nexus-board-metrics strong{font-size:22px;line-height:28px}",
    ".nexus-board-lanes{display:grid;grid-template-columns:min(26%,116px) minmax(0,1fr);align-items:center;gap:5px 10px;margin:8px 0;font-size:12px}",
    ".nexus-board-axis{grid-column:2;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));font-size:11px;color:var(--dsw-alias-label-caption)}",
    ".nexus-board-axis span:nth-child(2){text-align:center}.nexus-board-axis span:nth-child(3){text-align:end}",
    ".nexus-board-track{height:10px;position:relative;overflow:hidden;border-radius:4px;background:var(--dsw-alias-bg-module-platform)}",
    ".nexus-board-track>span{position:absolute;inset-block:0;min-width:2px}",
    ".nexus-board-worker,.nexus-board-actions{display:flex;align-items:center;gap:8px;min-width:0}.nexus-board-actions{flex:none;gap:4px}",
    ".nexus-board-copy{display:flex;flex-direction:column;flex:1;min-width:0;gap:3px;overflow-wrap:anywhere}",
    ".nexus-board-actions .nexus-action{font-size:12px;border-radius:8px;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}",
    ".nexus-board-actions .nexus-action.nexus-danger{color:var(--dsw-alias-state-error-primary)}",
    ".nexus-board-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:8px}",
    ".nexus-board-filters .nexus-preset{justify-content:space-between;padding:3px 9px;max-width:none;border-radius:9px;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}",
    ".nexus-board-events{list-style:none;margin:0;padding:0}.nexus-board-events li{padding:10px 0}.nexus-board-events li+li{border-top:1px solid var(--dsw-alias-border-l2)}",
    ".nexus-board-events .nexus-board-detail:last-child{margin-inline-start:auto}.nexus-board-event{margin-top:4px;overflow-wrap:anywhere;white-space:pre-wrap;user-select:text;-webkit-user-select:text}",
    ".nexus-board-event .nexus-board-detail{margin-inline-end:6px}.nexus-board .nexus-board-file{border-radius:9px;padding:9px 8px}",
    ".nexus-board-file strong{font-weight:500}.nexus-board-file>:last-child{color:var(--dsw-alias-label-secondary)}",
    "@media(hover:hover){.nexus-board-anchor:hover{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}.nexus-board-actions .nexus-danger:hover:not([aria-disabled=true]){background:var(--dsw-alias-interactive-bg-hover-danger)}.nexus-board-tabs .nexus-action:hover:not(:disabled){background:transparent;color:var(--dsw-alias-label-primary)}}",
    "@container(max-width:330px){.nexus-board-worker{flex-direction:column;align-items:stretch;gap:5px}.nexus-board-actions{align-self:flex-end}.nexus-board-metrics>div{padding:8px 9px}.nexus-board-metrics{gap:6px}.nexus-board-actions .nexus-action{padding-inline:12px}}",
    "@container(max-width:310px){.nexus-board-distribution{flex-direction:column;gap:7px}.nexus-board-distribution table{width:100%}.nexus-board-tabs .nexus-action{font-size:12px}}",
    "@media(pointer:coarse){.nexus-board .nexus-action,.nexus-board .nexus-preset,.nexus-board .nexus-board-file{min-height:40px}.nexus-board-actions .nexus-action{min-width:44px}}",
    "@media(prefers-reduced-motion:reduce){.nexus-board-tabs>span{transition:none}}"
  ].join("");

  // src/client/board.ts
  var zh = {
    boardTitle: "任务看板",
    boardLive: "实时看板",
    boardEvents: "事件明细",
    boardFiles: "变更文件",
    boardOpen: "查看任务看板",
    boardActiveCount: "{count} 个子代理运行中",
    boardView: "查看看板",
    boardWarning: "测试密集",
    boardStreak: "连续测试",
    boardDistribution: "事件分布",
    boardTotal: "总事件",
    boardResearch: "研究",
    boardExecute: "执行",
    boardTest: "测试",
    boardPhase: "阶段",
    boardCount: "次数",
    boardShare: "占比",
    boardDuration: "耗时",
    boardTimeline: "阶段时间线",
    boardSourceFiles: "源码文件",
    boardTestFiles: "测试文件",
    boardOtherFiles: "其他文件",
    boardNewCount: "新建 {count} 个",
    boardNew: "新建",
    boardEdited: "已修改",
    boardWorkers: "子代理",
    boardRunning: "运行中",
    boardCompleted: "已完成",
    boardAborted: "已停止",
    boardError: "出错",
    boardLimit: "已达输出上限",
    boardRefusal: "已拒绝",
    boardVisit: "切窗",
    boardStop: "停止",
    boardStopping: "停止中…",
    boardStopError: "停止失败，请重试",
    boardAllAgents: "全部代理",
    boardAllPhases: "全部阶段",
    boardTruncated: "部分记录未显示",
    boardPassed: "通过",
    boardFailed: "失败",
    boardUnknown: "结果待确认",
    boardEmpty: "暂无任务记录",
    boardNoEvents: "暂无事件记录",
    boardNoMatches: "没有符合筛选条件的事件",
    boardNoFiles: "暂无文件变更"
  };
  var en = {
    boardTitle: "Task board",
    boardLive: "Overview",
    boardEvents: "Events",
    boardFiles: "Files",
    boardOpen: "Open task board",
    boardActiveCount: "Running workers: {count}",
    boardView: "View board",
    boardWarning: "Frequent testing",
    boardStreak: "Repeated tests",
    boardDistribution: "Event breakdown",
    boardTotal: "Events",
    boardResearch: "Research",
    boardExecute: "Execution",
    boardTest: "Testing",
    boardPhase: "Phase",
    boardCount: "Count",
    boardShare: "Share",
    boardDuration: "Time",
    boardTimeline: "Phase timeline",
    boardSourceFiles: "Source files",
    boardTestFiles: "Test files",
    boardOtherFiles: "Other files",
    boardNewCount: "{count} new",
    boardNew: "New",
    boardEdited: "Modified",
    boardWorkers: "Workers",
    boardRunning: "Running",
    boardCompleted: "Completed",
    boardAborted: "Stopped",
    boardError: "Error",
    boardLimit: "Output limit reached",
    boardRefusal: "Refused",
    boardVisit: "View",
    boardStop: "Stop",
    boardStopping: "Stopping…",
    boardStopError: "Could not stop worker. Try again.",
    boardAllAgents: "All agents",
    boardAllPhases: "All phases",
    boardTruncated: "Some records are not shown",
    boardPassed: "Passed",
    boardFailed: "Failed",
    boardUnknown: "Unconfirmed",
    boardEmpty: "No activity yet",
    boardNoEvents: "No events yet",
    boardNoMatches: "No events match these filters",
    boardNoFiles: "No file changes"
  };
  var tabs = ["boardLive", "boardEvents", "boardFiles"];
  var phaseLabel = { research: "boardResearch", execute: "boardExecute", test: "boardTest" };
  var statusLabel = {
    running: "boardRunning",
    completed: "boardCompleted",
    aborted: "boardAborted",
    error: "boardError",
    "max-tokens": "boardLimit",
    refusal: "boardRefusal"
  };
  var fileLabel = { source: "boardSourceFiles", test: "boardTestFiles", other: "boardOtherFiles" };
  var outcomeLabel = { passed: "boardPassed", failed: "boardFailed", unknown: "boardUnknown" };
  var tones = {
    research: "var(--dsw-alias-state-business-primary)",
    execute: "var(--dsw-alias-state-success-primary)",
    test: "var(--dsw-alias-state-warn-primary)",
    error: "var(--dsw-alias-state-error-primary)"
  };
  function clock(timestamp) {
    const date = new Date(timestamp);
    return [date.getHours(), date.getMinutes(), date.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
  }
  function laneName(lane, t) {
    return lane.coordinator ? t("coordinator") : lane.worker?.name ?? lane.id;
  }
  function detail({ current, worker }) {
    return current?.label || current?.tool || worker?.label;
  }
  function createBoard(React) {
    const h = React.createElement;
    const Menu = createPresetMenu(React);
    function badge(text2, color) {
      return h("span", { className: "nexus-board-badge", style: { color } }, text2);
    }
    function phaseBadge(t, phase) {
      return badge(t(phaseLabel[phase]), tones[phase]);
    }
    function status(t, lane) {
      if (lane.current) return phaseBadge(t, lane.current.phase);
      const state = lane.worker?.status ?? "running";
      return badge(t(statusLabel[state]), state === "completed" ? tones.execute : state === "running" ? tones.research : state !== "aborted" ? tones.error : void 0);
    }
    function dot(color) {
      return h("span", { className: "nexus-board-dot", style: { backgroundColor: color }, "aria-hidden": true });
    }
    function empty(text2) {
      return h("div", { className: "nexus-board-empty" }, text2);
    }
    function ring(activity) {
      const total = eventCount(activity);
      let offset = 0;
      return h(
        "svg",
        { className: "nexus-board-ring", "aria-hidden": true, viewBox: "0 0 100 100", fill: "none", strokeWidth: 13 },
        h("circle", { cx: 50, cy: 50, r: 43, stroke: "var(--dsw-alias-border-l3)" }),
        total > 0 && phases.map((phase) => {
          const arc = 100 * activity.counts[phase] / total, from = offset;
          offset += arc;
          return arc > 0 && h("circle", {
            key: phase,
            cx: 50,
            cy: 50,
            r: 43,
            pathLength: 100,
            transform: "rotate(-90 50 50)",
            stroke: tones[phase],
            strokeDasharray: `${arc} ${100 - arc}`,
            strokeDashoffset: -from
          });
        })
      );
    }
    function Trigger({ activity, t, open }) {
      const running = activity.workers.filter((worker) => worker.status === "running").length;
      const active = running > 0 || activity.events.some((event) => event.end === void 0);
      const label = [
        t("boardOpen"),
        t("boardActiveCount").replace("{count}", String(running)),
        activity.warning && t("boardWarning")
      ].filter(Boolean).join("\n");
      return h(
        "button",
        {
          type: "button",
          className: "nexus-action nexus-board-trigger",
          onClick: open,
          "data-warning": activity.warning,
          "aria-label": label,
          title: label
        },
        ring(activity),
        dot(activity.warning ? tones.test : active ? tones.execute : "var(--dsw-alias-label-tertiary)"),
        running
      );
    }
    function Anchor({ activity, t, open }) {
      const lines = React.useId();
      const { active } = React.useMemo(() => indexActivity(activity), [activity]);
      if (!active.length) return null;
      const total = eventCount(activity);
      const labels2 = phases.map((phase) => `${t(phaseLabel[phase])} ${share(activity.counts[phase], total)}`);
      return h(
        "button",
        {
          type: "button",
          className: "nexus-board-anchor",
          onClick: open,
          "aria-describedby": lines,
          "aria-label": [t("boardView"), activity.warning && t("boardWarning"), ...total ? labels2 : []].filter(Boolean).join(", ")
        },
        h(
          "span",
          { className: "nexus-board-row" },
          h("strong", null, t("boardLive")),
          activity.warning && badge(t("boardWarning"), tones.test),
          h("span", { className: "nexus-board-more" }, t("boardView"), h("span", { "aria-hidden": true }, " ↗"))
        ),
        total ? h(
          "span",
          { className: "nexus-board-strip", role: "img", "aria-label": labels2.join(", ") },
          phases.map((phase, i) => h("span", {
            key: phase,
            title: labels2[i],
            style: { flex: activity.counts[phase], backgroundColor: tones[phase] }
          }))
        ) : h("progress", { className: "nexus-board-strip", "aria-label": t("boardRunning") }),
        h("span", { id: lines, className: "nexus-board-lines" }, active.map((lane) => h(
          "span",
          { key: lane.id, className: "nexus-board-row" },
          h("span", { className: "nexus-truncate nexus-board-name" }, laneName(lane, t)),
          status(t, lane),
          h("span", { className: "nexus-truncate nexus-board-detail", title: detail(lane) }, detail(lane))
        )))
      );
    }
    function distribution(t, activity, data, now) {
      const total = eventCount(activity);
      const durations = durationsAt(activity, data.live, now);
      return h(
        "section",
        null,
        h(
          "div",
          { className: "nexus-board-row" },
          h("h4", null, t("boardDistribution")),
          activity.warning && badge(t("boardWarning"), tones.test)
        ),
        total ? h(
          "div",
          { className: "nexus-board-distribution" },
          h("div", { className: "nexus-board-total" }, ring(activity), h("strong", null, total), h("span", null, t("boardTotal"))),
          h(
            "table",
            { "aria-label": t("boardDistribution") },
            h("thead", null, h("tr", null, ["boardPhase", "boardCount", "boardShare", "boardDuration"].map((key) => h("th", { key, scope: "col" }, t(key))))),
            h("tbody", null, phases.map((phase) => h(
              "tr",
              { key: phase },
              h("th", { scope: "row" }, dot(tones[phase]), t(phaseLabel[phase])),
              h("td", null, activity.counts[phase]),
              h("td", null, share(activity.counts[phase], total)),
              h("td", null, duration(durations[phase]))
            )))
          )
        ) : empty(t("boardNoEvents")),
        h("div", { className: "nexus-board-metrics" }, ["source", "test"].map((kind) => {
          const files3 = data.groups[kind];
          const count = files3.filter((file) => file.created).length;
          return h(
            "div",
            { key: kind },
            h("span", null, dot(kind === "test" ? tones.test : tones.research), t(fileLabel[kind])),
            h(
              "div",
              { className: "nexus-board-row" },
              h("strong", null, files3.length),
              kind === "test" && badge(t("boardNewCount").replace("{count}", String(count)), count ? tones.test : void 0)
            )
          );
        }))
      );
    }
    function timeline(t, data, now) {
      const range = timelineRange(data.lanes, now);
      if (!range || !data.ordered.length) return null;
      return h(
        "section",
        null,
        h(
          "div",
          { className: "nexus-board-row" },
          h("h4", null, t("boardTimeline")),
          data.streaks.size > 0 && badge(t("boardStreak"), tones.error)
        ),
        h(
          "div",
          { className: "nexus-board-lanes" },
          h(
            "div",
            { className: "nexus-board-axis", "aria-label": t("boardDuration") },
            (range.span ? [0, 0.5, 1] : [0]).map((p) => h("span", { key: p }, duration(range.span * p)))
          ),
          data.lanes.map((lane) => h(
            React.Fragment,
            { key: lane.id },
            h("span", { className: "nexus-truncate", title: laneName(lane, t) }, laneName(lane, t)),
            h("div", { className: "nexus-board-track" }, lane.events.map((event, i) => {
              const end = event.end ?? now;
              const start = range.position(event.start), width = Math.max(0, range.position(end) - start);
              const repeated = data.streaks.has(event);
              const label = [
                clock(event.start),
                t(phaseLabel[event.phase]),
                event.label || event.tool,
                duration(end - event.start),
                repeated && t("boardStreak")
              ].filter(Boolean).join("\n");
              return h("span", {
                key: i,
                role: "img",
                "aria-label": label,
                title: label,
                style: { left: `min(${start}%, 100% - 2px)`, width: width + "%", backgroundColor: repeated ? tones.error : tones[event.phase] }
              });
            }))
          ))
        )
      );
    }
    function workerCard(t, lane, worker, now, visit, requestStop, state) {
      const running = worker.status === "running";
      const end = running ? now : worker.endedAt;
      const busy = state === "busy";
      const text2 = detail(lane);
      return h(
        "div",
        { key: worker.id, className: "nexus-board-worker" },
        h(
          "div",
          { className: "nexus-board-copy" },
          h(
            "div",
            { className: "nexus-board-row" },
            h("strong", { className: "nexus-truncate", title: worker.name }, worker.name),
            status(t, lane),
            end !== void 0 && h("span", { className: "nexus-board-detail" }, duration(end - worker.startedAt))
          ),
          text2 && h("div", { className: "nexus-truncate nexus-board-detail", title: text2 }, text2),
          running && state === "failed" && h("div", { role: "alert", className: "nexus-field-error" }, t("boardStopError"))
        ),
        h(
          "div",
          { className: "nexus-board-actions" },
          h("button", {
            type: "button",
            className: "nexus-action",
            "aria-label": `${t("boardVisit")} ${worker.name}`,
            onClick: () => visit(worker.id)
          }, t("boardVisit")),
          running && h("button", {
            type: "button",
            className: "nexus-action nexus-danger",
            "aria-busy": busy,
            "aria-disabled": busy,
            "aria-label": `${t(busy ? "boardStopping" : "boardStop")} ${worker.name}`,
            onClick: () => {
              if (!busy) requestStop();
            }
          }, t(busy ? "boardStopping" : "boardStop"))
        )
      );
    }
    const EventRow = React.memo(function EventRow2({ t, event, name, now }) {
      const outcome = event.outcome === "passed" && !event.verification ? void 0 : event.outcome;
      return h(
        "li",
        null,
        h(
          "div",
          { className: "nexus-board-row" },
          h("span", { className: "nexus-board-detail" }, clock(event.start)),
          h("strong", { className: "nexus-truncate", title: name }, name),
          phaseBadge(t, event.phase),
          event.end === void 0 ? badge(t("boardRunning"), tones.research) : outcome && badge(t(outcomeLabel[outcome]), outcome === "passed" ? tones.execute : outcome === "failed" ? tones.error : void 0),
          h("span", { className: "nexus-board-detail" }, duration(now - event.start))
        ),
        h(
          "div",
          { className: "nexus-board-event" },
          event.tool !== event.label && h("span", { className: "nexus-board-detail" }, event.tool),
          event.label
        )
      );
    });
    function Events({ t, data, now, visible }) {
      const [agent, selectAgent] = React.useState("");
      const [phase, selectPhase] = React.useState("");
      if (!visible) return null;
      if (!data.ordered.length) return empty(t("boardNoEvents"));
      const agentItems = [{ id: "", name: t("boardAllAgents") }, ...data.lanes.map((lane) => ({ id: lane.id, name: laneName(lane, t) }))];
      const phaseItems = [{ id: "", name: t("boardAllPhases") }, ...phases.map((id2) => ({ id: id2, name: t(phaseLabel[id2]) }))];
      const selected = data.byId.get(agent);
      const rows = (selected?.events ?? data.ordered).filter((event) => !phase || event.phase === phase);
      function filter(items, current, choose) {
        const value = items.find((item) => item.id === current) ?? items[0];
        return h(
          Menu,
          { label: value.name, busy: false, items, current: value.id, choose },
          h("span", { className: "nexus-truncate" }, value.name)
        );
      }
      return h(
        React.Fragment,
        null,
        h("div", { className: "nexus-board-filters" }, filter(agentItems, agent, selectAgent), filter(phaseItems, phase, selectPhase)),
        rows.length ? h("ol", { className: "nexus-board-events" }, rows.map((event, i) => h(EventRow, {
          key: i,
          t,
          event,
          name: laneName(data.byId.get(event.agentId), t),
          now: event.end ?? now
        }))) : empty(t("boardNoMatches"))
      );
    }
    function files2(t, data, openFile) {
      return ["source", "test", "other"].map((kind) => {
        const group = data.groups[kind];
        if (!group.length) return null;
        const tone2 = kind === "test" ? tones.test : kind === "source" ? tones.research : "var(--dsw-alias-label-tertiary)";
        return h(
          "section",
          { key: kind },
          h("h4", null, dot(tone2), t(fileLabel[kind]), badge(String(group.length))),
          group.map(({ path: path2, created }) => {
            const offset = Math.max(path2.lastIndexOf("/"), path2.lastIndexOf("\\")) + 1;
            return h(
              "button",
              {
                type: "button",
                key: path2,
                className: "nexus-item nexus-board-file",
                title: path2,
                onClick: () => openFile(path2)
              },
              h(
                "span",
                { className: "nexus-board-copy" },
                h("strong", null, path2.slice(offset)),
                offset > 0 && h("span", { className: "nexus-board-detail" }, path2.slice(0, offset))
              ),
              badge(t(created ? "boardNew" : "boardEdited"), created ? tone2 : void 0),
              h("span", { "aria-hidden": true }, "↗")
            );
          })
        );
      });
    }
    function Board({ activity, t, stop, visit, openFile }) {
      const id2 = React.useId();
      const [tab, select] = React.useState(0);
      const data = React.useMemo(() => indexActivity(activity), [activity]);
      const [now, setNow] = React.useState(Date.now);
      const ticking = tab === 0 && data.active.length > 0 || tab !== 2 && data.live.length > 0;
      React.useEffect(() => {
        if (!ticking) return;
        const tick = () => setNow(Date.now());
        tick();
        const timer = window.setInterval(tick, 1e3);
        return () => window.clearInterval(timer);
      }, [ticking]);
      const [actions, setActions] = React.useState({});
      async function requestStop(worker, key) {
        if (actions[key] === "busy") return;
        setActions((previous) => ({ ...previous, [key]: "busy" }));
        try {
          await stop(worker.id);
          setActions((previous) => ({ ...previous, [key]: void 0 }));
        } catch {
          setActions((previous) => ({ ...previous, [key]: "failed" }));
        }
      }
      function overview() {
        if (!data.lanes.length && !activity.files.length && !eventCount(activity)) return empty(t("boardEmpty"));
        return h(
          React.Fragment,
          null,
          distribution(t, activity, data, now),
          timeline(t, data, now),
          activity.workers.length > 0 && h(
            "section",
            null,
            h("h4", null, t("boardWorkers"), badge(String(activity.workers.length))),
            data.lanes.map((lane) => {
              const { worker } = lane;
              if (!worker) return null;
              const key = `${worker.id}:${worker.startedAt}`;
              return workerCard(t, lane, worker, now, visit, () => {
                void requestStop(worker, key);
              }, actions[key]);
            })
          )
        );
      }
      function moveTab(event) {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        const key = event.key === "ArrowRight" ? "ArrowDown" : event.key === "ArrowLeft" ? "ArrowUp" : event.key === "Home" || event.key === "End" ? event.key : "";
        const next = nextRow(key, tab, tabs.length);
        if (next === void 0) return;
        event.preventDefault();
        event.stopPropagation();
        select(next);
        event.currentTarget.parentElement?.querySelectorAll("[role=tab]")[next]?.focus();
      }
      return h(
        "div",
        { className: "nexus-board" },
        h(
          "div",
          { className: "nexus-board-tabs", role: "tablist", "aria-label": t("boardTitle") },
          h("span", { "aria-hidden": true, style: { transform: `translateX(${tab * 100}%)` } }),
          tabs.map((label, i) => h("button", {
            type: "button",
            key: label,
            className: "nexus-action",
            role: "tab",
            "data-modal-autofocus": i === tab ? true : void 0,
            id: id2 + label,
            "aria-controls": id2 + label + "-panel",
            "aria-selected": i === tab,
            tabIndex: i === tab ? 0 : -1,
            onClick: () => select(i),
            onKeyDown: moveTab
          }, t(label)))
        ),
        tabs.map((label, i) => h(
          "div",
          {
            key: label,
            role: "tabpanel",
            tabIndex: 0,
            hidden: i !== tab,
            id: id2 + label + "-panel",
            "aria-labelledby": id2 + label
          },
          i === tab && activity.truncated && h("div", { className: "nexus-board-detail nexus-board-notice" }, t("boardTruncated")),
          i === 0 && tab === 0 && overview(),
          i === 1 && h(Events, { t, data, now, visible: tab === 1 }),
          i === 2 && tab === 2 && (activity.files.length ? files2(t, data, openFile) : empty(t("boardNoFiles")))
        ))
      );
    }
    return { Trigger, Anchor, Board };
  }

  // src/decision-types.ts
  var maxDecisionNote = 512;
  function record2(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }
  function fields(value, keys, name) {
    if (!record2(value)) throw new Error(`${name} must be an object`);
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) throw new Error(`Unexpected ${name} field: ${key}`);
    }
    return value;
  }
  var lineBreak = /[\r\n\u2028\u2029]/;
  function line(value, name, limit) {
    if (typeof value !== "string" || !value.trim() || value.length > limit || lineBreak.test(value)) {
      throw new Error(`${name} must be a single non-empty line of at most ${limit} characters`);
    }
    return value.trim();
  }
  function option(value, index) {
    const name = `options[${index}]`;
    const row = fields(value, ["label", "description", "impact", "recommended", "excluded"], name);
    if (!Array.isArray(row.impact) || row.impact.length < 1 || row.impact.length > 4) {
      throw new Error(`${name}.impact must list 1–4 short impact labels`);
    }
    if (row.recommended !== void 0 && typeof row.recommended !== "boolean") {
      throw new Error(`${name}.recommended must be a boolean`);
    }
    if (row.recommended && row.excluded !== void 0) throw new Error("An excluded option cannot be recommended");
    return {
      label: line(row.label, `${name}.label`, 80),
      description: line(row.description, `${name}.description`, 240),
      impact: Array.from(row.impact, (item) => line(item, `${name}.impact`, 48)),
      ...row.recommended ? { recommended: true } : {},
      ...row.excluded !== void 0 ? { excluded: line(row.excluded, `${name}.excluded`, 180) } : {}
    };
  }
  function decisionInput(value) {
    const input = fields(value, ["question", "context", "options"], "decision");
    if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 5) {
      throw new Error("Provide 2–5 options");
    }
    const options = Array.from(input.options, option);
    if (new Set(options.map((row) => row.label)).size !== options.length) throw new Error("Option labels must be distinct");
    if (options.every((row) => row.excluded)) throw new Error("At least one option must be selectable");
    if (options.filter((row) => row.recommended).length > 1) throw new Error("Recommend at most one option");
    return { question: line(input.question, "question", 96), context: line(input.context, "context", 240), options };
  }
  function isDecision(value) {
    if (!record2(value) || typeof value.id !== "string" || !value.id.trim()) return false;
    const { id: id2, ...input } = value;
    try {
      decisionInput(input);
      return true;
    } catch {
      return false;
    }
  }

  // src/client/modal.ts
  var zh2 = {
    presetRenameTitle: "重命名预设",
    presetDeleteTitle: "删除预设",
    modelSourceTitle: "切换模型来源",
    dispatchUsedLabel: "已派发",
    dispatchLeftLabel: "剩余",
    modelSelectedLabel: "已选模型",
    modalClose: "关闭"
  };
  var en2 = {
    presetRenameTitle: "Rename preset",
    presetDeleteTitle: "Delete preset",
    modelSourceTitle: "Switch model source",
    dispatchUsedLabel: "Dispatched",
    dispatchLeftLabel: "Remaining",
    modelSelectedLabel: "Selected models",
    modalClose: "Close"
  };
  function keyDown(event) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat && event.key === "Escape") {
      if (event.key === "Escape") event.preventDefault();
      return;
    }
    if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const dialog = event.currentTarget;
    const active = dialog.ownerDocument.activeElement;
    if (active?.closest("[role=menu],[data-menu-popup]")) return;
    const controls = [...dialog.querySelectorAll("button,input,textarea,select,a[href],[tabindex],[contenteditable]")].filter((node) => node.tabIndex >= 0 && !node.matches(":disabled") && !node.closest("[hidden],[inert]") && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
    const first = controls[0] ?? dialog, last = controls.at(-1) ?? dialog;
    if (active === dialog || active === (event.shiftKey ? first : last)) {
      event.preventDefault();
      const target = event.shiftKey ? last : first;
      target.focus();
    }
  }
  function createModal(React) {
    const h = React.createElement;
    return function Modal({ title: title2, onClose, children, footer, busy = false, wide = false, className = "", closeLabel, fallbackFocus }) {
      const root = React.useRef(null);
      const outside = React.useRef(false);
      const titleId = React.useId();
      React.useLayoutEffect(() => {
        const dialog = root.current;
        const owner = dialog.ownerDocument;
        const trigger = owner.activeElement;
        dialog.showModal();
        const initial2 = dialog.querySelector("[data-modal-autofocus]:not(:disabled)");
        initial2?.focus({ preventScroll: true });
        if (initial2 instanceof HTMLInputElement && initial2.dataset.modalAutofocus === "select") {
          initial2.setSelectionRange(0, initial2.value.length);
        }
        return () => {
          const restore = dialog.contains(owner.activeElement) || owner.activeElement === owner.body;
          dialog.close();
          if (!restore) return;
          const back = trigger instanceof HTMLElement && trigger !== owner.body && trigger.isConnected && !trigger.matches(":disabled") ? trigger : fallbackFocus?.current;
          if (back?.isConnected && !back.closest("[inert],[hidden]")) back.focus({ preventScroll: true });
        };
      }, [fallbackFocus]);
      const close = () => {
        if (!busy) onClose();
      };
      const label = closeLabel ?? (document.documentElement.lang.startsWith("zh") ? zh2 : en2).modalClose;
      return h("dialog", {
        ref: root,
        className: `nexus-dialog ${className}`.trim(),
        role: "dialog",
        "aria-modal": true,
        "aria-labelledby": titleId,
        "aria-busy": busy,
        "data-wide": wide,
        onKeyDown: keyDown,
        onCancel: (event) => {
          event.preventDefault();
          event.stopPropagation();
          close();
        },
        onContextMenu: (event) => event.stopPropagation(),
        onPointerDown: (event) => {
          event.stopPropagation();
          outside.current = event.button === 0 && event.target === event.currentTarget;
        },
        onPointerCancel: () => {
          outside.current = false;
        },
        onClick: (event) => {
          event.stopPropagation();
          if (outside.current && event.target === event.currentTarget) close();
          outside.current = false;
        }
      }, h(
        "div",
        { className: "nexus-dialog-panel" },
        h(
          "div",
          { className: "nexus-dialog-heading" },
          h("h2", { id: titleId }, title2),
          busy && h("span", { className: "nexus-model-loader", role: "progressbar", "aria-labelledby": titleId }),
          h(
            "button",
            { type: "button", className: "nexus-action nexus-icon", "aria-label": label, disabled: busy, onClick: close },
            h("svg", { width: 16, height: 16, "aria-hidden": true }, h("use", { href: "#dsw-icon-close-fill-regular" }))
          )
        ),
        h("div", { className: "nexus-dialog-body scrollable" }, children),
        footer != null && h("div", { className: "nexus-dialog-actions" }, footer)
      ));
    };
  }

  // src/client/decision.ts
  var zh3 = {
    decisionReopen: "重新打开确认窗",
    decisionLater: "稍后决定",
    decisionConfirm: "确认并继续",
    decisionRecommended: "推荐",
    decisionExcluded: "已排除",
    decisionNote: "补充说明（可选）",
    decisionFailed: "未能提交选择，请重试。",
    decisionExpired: "此问题已处理或已失效。"
  };
  var en3 = {
    decisionReopen: "Reopen decision",
    decisionLater: "Decide later",
    decisionConfirm: "Confirm and continue",
    decisionRecommended: "Recommended",
    decisionExcluded: "Excluded",
    decisionNote: "Additional details (optional)",
    decisionFailed: "Could not submit your choice. Try again.",
    decisionExpired: "This decision was answered or is no longer available."
  };
  function createDecision(React) {
    const h = React.createElement;
    const Modal = createModal(React);
    function Prompt({ t, decision, answer, Portal }) {
      const group = React.useId();
      const [mode, setMode] = React.useState("open");
      const [index, choose] = React.useState();
      const [note, setNote] = React.useState("");
      const [error, setError] = React.useState();
      const posting = React.useRef(false);
      const trigger = React.useRef(null);
      const failure = React.useRef(null);
      const busy = mode === "saving";
      const expired = error === "decisionExpired";
      const selected = index === void 0 ? void 0 : decision.options[index];
      const close = () => {
        if (!posting.current) setMode(expired ? "done" : "later");
      };
      React.useLayoutEffect(() => {
        if (mode === "later") trigger.current?.focus({ preventScroll: true });
        else if (error) failure.current?.focus({ preventScroll: true });
      }, [mode, error]);
      async function confirmChoice() {
        if (posting.current || expired || index === void 0 || !selected || selected.excluded) return;
        posting.current = true;
        setMode("saving");
        setError(void 0);
        try {
          await answer({ id: decision.id, index, note: note.trim() || void 0 });
          setMode("done");
        } catch (cause) {
          posting.current = false;
          setMode("open");
          setError(cause instanceof Error && cause.message === "stale" ? "decisionExpired" : "decisionFailed");
        }
      }
      if (mode === "done") return null;
      if (mode === "later") return h("button", {
        type: "button",
        className: "nexus-action nexus-decision-reopen",
        ref: trigger,
        "aria-haspopup": "dialog",
        title: decision.question,
        onClick: () => setMode("open")
      }, t("decisionReopen"));
      const footer = h(
        React.Fragment,
        null,
        error && h("span", { ref: failure, className: "nexus-field-error", role: "alert", tabIndex: -1 }, t(error)),
        h("button", { type: "button", className: "nexus-action", onClick: close, disabled: busy }, t(expired ? "close" : "decisionLater")),
        !expired && h("button", {
          type: "button",
          className: "nexus-action nexus-save",
          disabled: busy || !selected || !!selected.excluded,
          onClick: () => void confirmChoice(),
          "aria-live": "polite"
        }, t(busy ? "saving" : "decisionConfirm"))
      );
      return h(Portal, null, h(
        Modal,
        { title: decision.question, closeLabel: t("close"), onClose: close, className: "nexus-decision", busy, footer },
        h("p", { className: "nexus-decision-context", tabIndex: -1, "data-modal-autofocus": true }, decision.context),
        h(
          "fieldset",
          { className: "nexus-decision-list", "aria-label": decision.question, disabled: busy || expired },
          decision.options.map((option2, i) => {
            const id2 = `${group}-${i}`;
            return h(
              "label",
              { key: id2, className: "nexus-decision-option", "data-selected": index === i, "data-excluded": !!option2.excluded },
              h("input", {
                type: "radio",
                name: group,
                checked: index === i,
                value: i,
                disabled: !!option2.excluded,
                "aria-labelledby": id2,
                "aria-describedby": `${id2}-detail`,
                onChange: () => choose(i)
              }),
              h(
                "span",
                { className: "nexus-decision-copy" },
                h(
                  "span",
                  { className: "nexus-decision-heading", id: id2 },
                  h("strong", null, option2.label),
                  option2.recommended && h("span", { className: "nexus-decision-recommended" }, t("decisionRecommended")),
                  option2.excluded && h("span", { className: "nexus-decision-excluded" }, t("decisionExcluded"))
                ),
                h(
                  "span",
                  { className: "nexus-decision-detail", id: `${id2}-detail` },
                  option2.description,
                  h("span", { className: "nexus-decision-tags" }, option2.impact.map((text2, key) => h("span", { key }, text2))),
                  option2.excluded && h("span", { className: "nexus-decision-reason" }, option2.excluded)
                )
              )
            );
          })
        ),
        h("input", {
          type: "text",
          className: "nexus-decision-note",
          "aria-label": t("decisionNote"),
          placeholder: t("decisionNote"),
          value: note,
          autoComplete: "off",
          maxLength: maxDecisionNote,
          disabled: busy || expired,
          onChange: (event) => setNote(event.target.value)
        })
      ));
    }
    return function DecisionView(props) {
      return h(Prompt, { ...props, key: props.decision.id });
    };
  }
  var css2 = [
    ".nexus-dialog.nexus-decision{width:min(536px,calc(100vw - 28px));white-space:normal;overflow-wrap:anywhere}",
    ".nexus-action.nexus-decision-reopen{color:var(--dsw-alias-state-business-primary);border:1px solid var(--dsw-alias-border-l3);padding:4px 10px;white-space:normal}",
    ".nexus-decision-context{margin:0 0 12px;color:var(--dsw-alias-label-secondary);outline:none}",
    ".nexus-decision-list{display:grid;gap:8px;min-width:0;margin:0;padding:0;border:0}",
    ".nexus-decision-list:disabled .nexus-decision-option{cursor:default}",
    ".nexus-decision-option{display:flex;gap:10px;align-items:flex-start;padding:12px;min-width:0;cursor:pointer;border:1px solid var(--dsw-alias-border-l3);border-radius:12px;color:var(--dsw-alias-label-primary)}",
    ".nexus-decision-option input{margin:2px 0 0;flex:none;width:16px;height:16px;cursor:inherit;accent-color:var(--dsw-alias-state-business-primary)}",
    ".nexus-decision-option[data-selected=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,var(--dsw-alias-bg-layer-2))}",
    ".nexus-decision-option[data-excluded=true]{color:var(--dsw-alias-label-secondary);border-style:dashed;background:var(--dsw-alias-bg-layer-1);cursor:not-allowed}",
    ".nexus-decision-option:has(input:focus-visible),.nexus-decision-note:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}",
    ".nexus-decision-copy,.nexus-decision-detail{display:grid;min-width:0;gap:4px}",
    ".nexus-decision-heading,.nexus-decision-tags{display:flex;align-items:center;gap:4px 6px;flex-wrap:wrap;min-width:0}",
    ".nexus-decision-heading strong{font-size:14px;font-weight:600}.nexus-decision-detail{color:var(--dsw-alias-label-secondary);gap:6px}",
    ".nexus-decision-heading>span,.nexus-decision-tags>span{font-size:12px;line-height:18px;background:var(--dsw-alias-bg-module-platform);border-radius:6px;padding:1px 6px}",
    ".nexus-decision-heading .nexus-decision-recommended{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,var(--dsw-alias-bg-layer-2));font-weight:500}",
    ".nexus-decision-reason{font-size:12px;line-height:18px;border-inline-start:2px solid var(--dsw-alias-border-l4);padding-inline-start:8px}",
    ".nexus-decision-note{box-sizing:border-box;width:100%;min-width:0;margin-top:12px;padding:8px 10px;font:inherit;border-radius:10px;border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);user-select:text;-webkit-user-select:text}",
    ".nexus-decision-note::placeholder{color:var(--dsw-alias-label-caption)}",
    ".nexus-decision .nexus-dialog-actions .nexus-action{white-space:normal;max-width:100%}",
    "@media(hover:hover){.nexus-decision-list:enabled .nexus-decision-option[data-excluded=false][data-selected=false]:hover{background:var(--dsw-alias-interactive-bg-hover)}}",
    "@media(max-width:480px){.nexus-decision-option{padding:10px;gap:8px}}",
    "@media(pointer:coarse){.nexus-decision-note{font-size:16px;min-height:44px}.nexus-action.nexus-decision-reopen,.nexus-decision .nexus-dialog-actions .nexus-action{min-height:44px}}"
  ].join("");

  // src/card-data.ts
  function text(value, limit) {
    return typeof value === "string" && !!value.trim() && value.length <= limit;
  }
  function finite(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  }
  function location(row) {
    return row.line === void 0 || finite(row.line) && Number.isSafeInteger(row.line) && row.line > 0;
  }
  function isTelemetry(value) {
    if (!record(value)) return false;
    const { counts, durations, warning, passed, failed, pending } = value;
    return record(counts) && record(durations) && phases.every((p) => finite(counts[p]) && finite(durations[p])) && typeof warning === "boolean" && [passed, failed, pending].every(finite);
  }
  function isContent(value, section2) {
    if (!record(value) || value.kind !== section2.kind) return false;
    const { limit } = section2;
    switch (section2.kind) {
      case "summary":
        return text(value.text, Math.min(limit, 240)) && (value.status === void 0 || text(value.status, 24));
      case "telemetry":
        return isTelemetry(value.data);
      case "files":
        return Array.isArray(value.files) && value.files.length <= 100 && value.files.every((f) => record(f) && text(f.path, 1024) && location(f) && (f.kind === "source" || f.kind === "test" || f.kind === "config")) && value.files.reduce((sum, f) => sum + f.path.length, 0) <= limit;
      case "items":
        return Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 16 && value.items.every((row) => record(row) && text(row.title, 96) && text(row.text, limit) && location(row) && (row.file === void 0 ? row.line === void 0 : text(row.file, 1024)) && ["chosen", "alternatives", "reason"].every((k) => row[k] === void 0 || text(row[k], 800)) && (row.code === void 0 || text(row.code, 4e3))) && value.items.reduce((sum, row) => sum + row.title.length + row.text.length, 0) <= limit;
      case "comparison":
        return Array.isArray(value.rows) && value.rows.length > 0 && value.rows.length <= 12 && value.rows.every((row) => record(row) && text(row.title, 96) && text(row.text, limit) && (row.status === "recommended" || row.status === "alternative" || row.status === "excluded")) && value.rows.reduce((sum, row) => sum + row.title.length + row.text.length, 0) <= limit;
      case "metrics":
        return Array.isArray(value.metrics) && value.metrics.length > 0 && value.metrics.length <= 16 && value.metrics.every((row) => record(row) && text(row.label, 64) && Number.isFinite(row.value) && (row.unit === void 0 || text(row.unit, 24))) && value.metrics.reduce((sum, row) => sum + row.label.length + (row.unit?.length ?? 0), 0) <= limit;
    }
  }
  function isCard(value) {
    if (!record(value) || !isTemplate(value.template) || !record(value.blocks)) return false;
    const { template, blocks } = value;
    return template.sections.every((s) => Object.hasOwn(blocks, s.id) ? isContent(blocks[s.id], s) : !s.required);
  }
  function cardFromMeta(meta) {
    return record(meta) && meta.nexusDelivery === 1 && isCard(meta.card) ? meta.card : void 0;
  }
  var cardText = {
    cardNoFiles: "无涉及文件",
    cardRecommended: "推荐",
    cardAlternative: "备选",
    cardExcluded: "排除",
    cardPassed: "通过 {n}",
    cardFailed: "失败 {n}",
    cardPending: "未确认 {n}",
    cardNoChecks: "无验证记录"
  };
  function plainReply(card, t = (key) => cardText[key]) {
    const status = { recommended: "cardRecommended", alternative: "cardAlternative", excluded: "cardExcluded" };
    const location2 = (path2, line2) => line2 ? path2 + ":" + line2 : path2;
    return card.template.sections.flatMap(({ id: id2, title: title2 }) => {
      const b = card.blocks[id2];
      if (!b) return [];
      const lines = () => {
        switch (b.kind) {
          case "summary":
            return [b.status ? "**" + b.status + "**  " + b.text : b.text];
          case "items":
            return b.items.map((r) => `- **${r.title}**  ${r.text}${r.file ? " (" + location2(r.file, r.line) + ")" : ""}`);
          case "files":
            return b.files.length ? b.files.map((f) => "- " + location2(f.path, f.line)) : [t("cardNoFiles")];
          case "metrics":
            return b.metrics.map((m) => `- ${m.label}  ${m.value}${m.unit ?? ""}`);
          case "comparison":
            return b.rows.map((r) => `- **${r.title}**  [${t(status[r.status])}] ${r.text}`);
          case "telemetry": {
            const { passed, failed, pending } = b.data;
            if (!passed && !failed && !pending) return [t("cardNoChecks")];
            return [
              t("cardPassed").replace("{n}", String(passed)),
              t("cardFailed").replace("{n}", String(failed)),
              t("cardPending").replace("{n}", String(pending))
            ].map((label) => "- " + label);
          }
        }
      };
      const content = lines();
      return content.length ? ["**" + title2 + "**\n" + content.join("\n")] : [];
    }).join("\n\n");
  }

  // src/client/cards.ts
  var builtinTitles = {
    tplDevelopment: "开发交付",
    tplResearch: "调研选型",
    tplDiagnosis: "故障排查",
    tplData: "数据与文档",
    tplBrief: "通用简洁",
    tplSummary: "结论",
    tplFiles: "涉及文件",
    tplTelemetry: "执行概览",
    tplPoints: "核心要点",
    tplMetrics: "核心指标",
    tplChanges: "关键改动与技术要点",
    tplBounds: "边界设计与自主判断",
    tplOptions: "方案对比",
    tplAssumptions: "前提假设与边界条件",
    tplCoverage: "调研覆盖",
    tplCause: "根因结论",
    tplEvidence: "证据与定位",
    tplImpact: "影响范围与边界",
    tplFix: "修复方案",
    tplHighlights: "分项要点",
    tplContext: "前提说明",
    tplPremises: "关键前提"
  };
  var titleKeys = Object.keys(builtinTitles);
  function displayTemplate(template, t) {
    if (!builtins.some((item) => item.id === template.id)) return template;
    const title2 = (text2) => {
      const key = titleKeys.find((key2) => builtinTitles[key2] === text2);
      return key ? t(key) : text2;
    };
    return { ...template, name: title2(template.name), sections: template.sections.map((row) => ({ ...row, title: title2(row.title) })) };
  }
  var zh4 = {
    ...builtinTitles,
    ...cardText,
    cardCopy: "复制交付",
    cardCopied: "已复制",
    cardCopyFailed: "复制失败，可手动选择正文",
    cardExtra: "附加文字",
    cardDelivered: "已交付",
    cardChosen: "采用方案",
    cardAlternatives: "放弃的备选方案",
    cardReason: "判断依据",
    cardCode: "代码变更",
    cardOpen: "在右侧代码窗打开",
    cardSource: "源码",
    cardTestFiles: "测试",
    cardConfig: "配置",
    cardOption: "方案",
    cardStatus: "评价",
    cardComparison: "原因与取舍",
    cardResearch: "研究",
    cardExecute: "执行",
    cardTest: "测试",
    cardDuration: "阶段耗时",
    cardShare: "测试事件占比",
    cardVerification: "验证结果",
    cardNoEvents: "无工具记录"
  };
  var en4 = {
    cardCopy: "Copy reply",
    cardCopied: "Copied",
    cardCopyFailed: "Copy failed. Select the text to copy it.",
    cardExtra: "Additional text",
    cardDelivered: "Delivered",
    cardNoFiles: "No files involved",
    tplDevelopment: "Development",
    tplResearch: "Research",
    tplDiagnosis: "Troubleshooting",
    tplData: "Data and documents",
    tplBrief: "Brief",
    tplSummary: "Summary",
    tplFiles: "Files",
    tplTelemetry: "Execution overview",
    tplPoints: "Key points",
    tplMetrics: "Key metrics",
    tplChanges: "Key changes and technical details",
    tplBounds: "Scope and design decisions",
    tplOptions: "Options",
    tplAssumptions: "Assumptions and constraints",
    tplCoverage: "Research coverage",
    tplCause: "Root cause",
    tplEvidence: "Evidence and location",
    tplImpact: "Impact and scope",
    tplFix: "Resolution",
    tplHighlights: "Highlights",
    tplContext: "Assumptions",
    tplPremises: "Key assumptions",
    cardChosen: "Chosen approach",
    cardAlternatives: "Alternatives set aside",
    cardReason: "Rationale",
    cardCode: "Code changes",
    cardOpen: "Open in code pane",
    cardSource: "Source",
    cardTestFiles: "Tests",
    cardConfig: "Config",
    cardOption: "Option",
    cardStatus: "Assessment",
    cardComparison: "Reasons and trade-offs",
    cardRecommended: "Recommended",
    cardAlternative: "Alternative",
    cardExcluded: "Excluded",
    cardResearch: "Research",
    cardExecute: "Execution",
    cardTest: "Testing",
    cardDuration: "Phase durations",
    cardShare: "Test event share",
    cardPassed: "{n} passed",
    cardFailed: "{n} failed",
    cardPending: "{n} unconfirmed",
    cardNoChecks: "No checks recorded",
    cardVerification: "Verification",
    cardNoEvents: "No tool activity"
  };
  var fileLabels = { source: "cardSource", test: "cardTestFiles", config: "cardConfig" };
  var statusLabels = { recommended: "cardRecommended", alternative: "cardAlternative", excluded: "cardExcluded" };
  var phaseLabels = { research: "cardResearch", execute: "cardExecute", test: "cardTest" };
  function createCard(React) {
    const h = React.createElement;
    const Modal = createModal(React);
    const badge = (text2, tone2) => h("span", { className: "nexus-reply-badge", "data-tone": tone2 }, text2);
    const jump = h(
      "svg",
      { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true, className: "nexus-reply-jump" },
      h("path", { d: "M4 12L12 4M5 4H12V11", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" })
    );
    function location2(path2, line2) {
      const split = Math.max(path2.lastIndexOf("/"), path2.lastIndexOf("\\")) + 1;
      return h(
        "span",
        { className: "nexus-reply-path", title: path2 },
        split > 0 && h("span", { className: "nexus-truncate" }, path2.slice(0, split)),
        h("span", null, path2.slice(split), line2 && ":" + line2)
      );
    }
    function details(t, item, close, openFile) {
      const { file, line: line2 } = item;
      const entry = (label, content) => content && h("div", null, h("dt", null, label), h("dd", null, content));
      const footer = file && h(
        React.Fragment,
        null,
        location2(file, line2),
        h("button", { type: "button", className: "nexus-action nexus-save", onClick() {
          close();
          openFile(file, line2);
        } }, t("cardOpen"), jump)
      );
      return h(
        Modal,
        { title: item.title, onClose: close, closeLabel: t("close"), footer, wide: !!item.code, className: "nexus-reply-modal" },
        item.text !== item.chosen && h("div", { className: "nexus-reply-intro" }, item.text),
        h(
          "dl",
          { className: "nexus-reply-detail" },
          entry(t("cardChosen"), item.chosen),
          entry(t("cardAlternatives"), item.alternatives),
          entry(t("cardReason"), item.reason),
          entry(t("cardCode"), item.code && h("pre", { tabIndex: 0 }, h("code", null, item.code)))
        )
      );
    }
    function telemetry2(t, data) {
      const { counts, durations, passed, failed, pending } = data;
      const events = eventCount(data);
      const duration2 = phases.reduce((sum, key) => sum + durations[key], 0);
      return h(
        "div",
        { className: "nexus-reply-telemetry" },
        events ? h(
          "div",
          { className: "nexus-reply-share", "data-warning": data.warning },
          h("strong", null, share(counts.test, events)),
          t("cardShare")
        ) : h("span", null, t("cardNoEvents")),
        events > 0 && h(
          "div",
          { className: "nexus-reply-times", role: "group", "aria-label": t("cardDuration") },
          duration2 > 0 && h(
            "div",
            { className: "nexus-reply-strip", "aria-hidden": true },
            phases.map((key) => h("span", { key, "data-phase": key, style: { flexGrow: durations[key] } }))
          ),
          h("div", { className: "nexus-reply-legend" }, phases.map((key) => h(
            "span",
            { key },
            h("i", { "data-phase": key }),
            t(phaseLabels[key]),
            h("b", null, duration(durations[key]))
          )))
        ),
        h(
          "div",
          { className: "nexus-reply-checks", role: "group", "aria-label": t("cardVerification") },
          passed > 0 && badge(t("cardPassed").replace("{n}", String(passed)), "passed"),
          failed > 0 && badge(t("cardFailed").replace("{n}", String(failed)), "failed"),
          pending > 0 && badge(t("cardPending").replace("{n}", String(pending)), "pending"),
          !passed && !failed && !pending && badge(t("cardNoChecks"))
        )
      );
    }
    return function Card({ t, card, openFile, extra }) {
      const [selected, select] = React.useState();
      const [showExtra, setShowExtra] = React.useState(false);
      const template = displayTemplate(card.template, t);
      const [copyStatus, setCopyStatus] = React.useState();
      React.useEffect(() => {
        if (!copyStatus) return;
        const timer = setTimeout(() => setCopyStatus(void 0), 2500);
        return () => clearTimeout(timer);
      }, [copyStatus]);
      async function copyCard() {
        try {
          await navigator.clipboard.writeText(plainReply({ ...card, template }, t));
          setCopyStatus("cardCopied");
        } catch {
          setCopyStatus("cardCopyFailed");
        }
      }
      function block(content, title2) {
        switch (content.kind) {
          case "summary":
            return h("div", { className: "nexus-reply-summary" }, content.text);
          case "items":
            return h("ul", { className: "nexus-reply-items" }, content.items.map((item, i) => {
              const copy = h(
                "span",
                { className: "nexus-reply-copy" },
                h("strong", null, item.title),
                h("span", null, item.text),
                item.file && location2(item.file, item.line)
              );
              return h("li", { key: i }, openFile ? h("button", { type: "button", className: "nexus-reply-item", "aria-haspopup": "dialog", onClick: () => select(item) }, copy, jump) : h("div", { className: "nexus-reply-item" }, copy));
            }));
          case "files":
            return !content.files.length ? badge(t("cardNoFiles")) : h("dl", { className: "nexus-reply-files" }, ["source", "test", "config"].map((kind) => {
              const files2 = content.files.filter((file) => file.kind === kind);
              return files2.length ? h(
                "div",
                { key: kind },
                h("dt", null, h("i", { "data-file": kind }), t(fileLabels[kind]), h("b", null, files2.length)),
                h("dd", null, files2.map(({ path: path2, line: line2 }, i) => openFile ? h("button", { type: "button", key: i, onClick: () => openFile(path2, line2) }, location2(path2, line2)) : h("span", { key: i }, location2(path2, line2))))
              ) : null;
            }));
          case "comparison":
            return h(
              "table",
              { className: "nexus-reply-compare", "aria-label": title2 },
              h("thead", null, h(
                "tr",
                null,
                h("th", { scope: "col" }, t("cardOption")),
                h("th", { scope: "col" }, t("cardStatus")),
                h("th", { scope: "col" }, t("cardComparison"))
              )),
              h("tbody", null, content.rows.map(({ title: title3, text: text2, status }, i) => h(
                "tr",
                { key: i },
                h("th", { scope: "row" }, title3),
                h("td", null, badge(t(statusLabels[status]), status)),
                h("td", null, text2)
              )))
            );
          case "metrics":
            return h("dl", { className: "nexus-reply-metrics" }, content.metrics.map(({ label, value, unit }, i) => h("div", { key: i }, h("dt", null, label), h("dd", null, value, unit && h("small", null, unit)))));
          case "telemetry":
            return telemetry2(t, content.data);
        }
      }
      return h(
        React.Fragment,
        null,
        h(
          "article",
          { className: "nexus-reply", "data-turn-card": openFile ? "" : void 0, "aria-label": template.name },
          template.sections.map((section2) => {
            const content = card.blocks[section2.id];
            if (!content || content.kind !== section2.kind) return null;
            return h(
              "section",
              { key: section2.id, "data-kind": section2.kind, "data-highlight": section2.highlight },
              h("h3", null, section2.title, content.kind === "summary" && badge(content.status ?? t("cardDelivered"), "summary")),
              block(content, section2.title)
            );
          }),
          openFile && h(
            "footer",
            null,
            extra && h("button", {
              type: "button",
              className: "nexus-action",
              "aria-haspopup": "dialog",
              onClick: () => setShowExtra(true)
            }, t("cardExtra")),
            h("button", { type: "button", className: "nexus-action", onClick: copyCard, "aria-live": "polite" }, t(copyStatus ?? "cardCopy"))
          )
        ),
        showExtra && extra && h(
          Modal,
          { title: t("cardExtra"), closeLabel: t("close"), onClose: () => setShowExtra(false) },
          h("div", { className: "nexus-reply-intro" }, extra)
        ),
        selected && openFile && details(t, selected, () => select(void 0), openFile)
      );
    };
  }
  var css3 = [
    ".nexus-reply{container-type:inline-size;box-sizing:border-box;min-width:0;width:100%;overflow-wrap:anywhere;font:inherit;font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:14px;text-align:start}",
    ".nexus-reply,.nexus-reply-copy{user-select:text;-webkit-user-select:text}.nexus-reply>footer{display:flex;justify-content:flex-end;padding:0 8px 8px}.nexus-reply>footer .nexus-action{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:normal}",
    ".nexus-reply>section{min-width:0;padding:14px 16px}.nexus-reply>section+section{border-top:1px solid var(--dsw-alias-border-l2)}",
    ".nexus-reply>section>h3{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:20px;margin:0 0 8px;color:var(--dsw-alias-label-primary)}",
    ".nexus-reply>section[data-kind=summary]>h3{justify-content:space-between;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-summary{font-size:15px;line-height:23px;font-weight:500}",
    ".nexus-reply :is(ul,dl,dd),.nexus-reply-detail,.nexus-reply-detail dd{padding:0;margin:0;list-style:none}.nexus-reply button{appearance:none;cursor:pointer;box-sizing:border-box;background:none;touch-action:manipulation;border:none;text-align:start;font:inherit;color:inherit}",
    ".nexus-reply button:focus-visible,.nexus-reply-detail pre:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}",
    ".nexus-reply-badge{display:inline-flex;box-sizing:border-box;max-width:100%;padding:2px 7px;border-radius:7px;font-size:12px;line-height:16px;vertical-align:middle;font-weight:500;background:color-mix(in srgb,currentColor 9%,transparent);color:var(--dsw-alias-label-secondary)}",
    ".nexus-reply-badge[data-tone=summary],.nexus-reply-badge[data-tone=alternative]{color:var(--dsw-alias-state-business-primary)}.nexus-reply-badge:is([data-tone=passed],[data-tone=recommended]){color:var(--dsw-alias-state-success-primary)}.nexus-reply-badge[data-tone=failed]{color:var(--dsw-alias-state-error-primary)}.nexus-reply-badge[data-tone=pending],.nexus-reply-share[data-warning=true] strong{color:var(--dsw-alias-state-warn-primary)}",
    ".nexus-reply-items{display:grid;gap:6px}.nexus-reply .nexus-reply-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:9px 11px;box-sizing:border-box;border-radius:9px;background:var(--dsw-alias-bg-module-platform)}",
    ".nexus-reply [data-highlight=true] .nexus-reply-item{border-inline-start:3px solid var(--dsw-alias-state-warn-primary)}.nexus-reply-copy{min-width:0;display:grid;gap:3px;color:var(--dsw-alias-label-secondary)}.nexus-reply-copy strong{font-weight:600;color:var(--dsw-alias-label-primary)}",
    ".nexus-reply-jump{flex:none}.nexus-reply .nexus-reply-jump{color:var(--dsw-alias-label-secondary)}.nexus-reply-path{display:inline-flex;min-width:0;max-width:100%;font:12px/18px ui-monospace,monospace;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}.nexus-reply-path>span:first-child:not(:only-child){color:var(--dsw-alias-label-secondary)}.nexus-reply-path>span:last-child{flex:none;max-width:100%}",
    ".nexus-reply-files>div{display:grid;grid-template-columns:6em minmax(0,1fr);gap:8px;align-items:start}.nexus-reply-files>div+div{margin-top:6px}.nexus-reply-files dt,.nexus-reply-files dd,.nexus-reply-legend>span{display:flex;align-items:center;gap:5px;flex-wrap:wrap}",
    ".nexus-reply-files dt{min-height:28px;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-files dd>*{display:inline-flex;max-width:100%;min-height:28px;align-items:center;padding:4px 7px;border-radius:7px;box-sizing:border-box;background:var(--dsw-alias-bg-module-platform)}",
    "@media(hover:hover){.nexus-reply button:hover{background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-reply-compare{width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;line-height:19px}.nexus-reply-compare :is(th,td){padding:7px 6px;vertical-align:top;text-align:start;white-space:normal;border-bottom:1px solid var(--dsw-alias-border-l2);font-weight:400}",
    ".nexus-reply-compare thead th{font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply-compare th:first-child{width:24%;padding-inline-start:0}.nexus-reply-compare thead th:nth-child(2){width:26%}.nexus-reply-compare tbody th{font-weight:550}.nexus-reply-compare tbody tr:last-child>*{border:0;padding-bottom:0}",
    ".nexus-reply-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(108px,100%),1fr));gap:8px}.nexus-reply-metrics>div{display:flex;flex-direction:column-reverse;align-items:start;justify-content:end;gap:3px;padding:12px;border-radius:10px;background:var(--dsw-alias-bg-module-platform)}",
    ".nexus-reply-metrics dt,.nexus-reply-metrics small{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-weight:400}.nexus-reply-metrics dd{font-size:22px;line-height:28px;font-weight:600}.nexus-reply-metrics small{margin-inline-start:3px}",
    ".nexus-reply-telemetry,.nexus-reply-legend,.nexus-reply-checks{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-reply b{font-weight:550;color:var(--dsw-alias-label-primary)}.nexus-reply-share{display:grid;gap:2px}.nexus-reply-share strong{font-size:20px;line-height:24px;color:var(--dsw-alias-label-primary)}",
    ".nexus-reply-times{flex:1 1 235px;min-width:0}.nexus-reply-strip{display:flex;overflow:hidden;border-radius:6px;height:6px;margin-bottom:5px}.nexus-reply-legend{gap:4px 12px}.nexus-reply-checks{gap:5px}.nexus-reply :is(.nexus-reply-legend,.nexus-reply-files) i{width:7px;height:7px;flex:none;border-radius:50%}",
    ".nexus-reply :is([data-phase=research],[data-file=source]){background:var(--dsw-alias-state-business-primary)}.nexus-reply :is([data-phase=execute],[data-file=config]){background:var(--dsw-alias-state-success-primary)}.nexus-reply :is([data-phase=test],[data-file=test]){background:var(--dsw-alias-state-warn-primary)}",
    ".nexus-reply-modal,.nexus-reply-detail{overflow-wrap:anywhere}.nexus-reply-detail>div+div,.nexus-reply-intro+.nexus-reply-detail>div:first-child{margin-top:16px}.nexus-reply-detail dt{font-weight:600;margin-bottom:5px}.nexus-reply-detail dd,.nexus-reply-intro{white-space:pre-wrap;user-select:text;-webkit-user-select:text}",
    ".nexus-reply-detail pre{margin:0;padding:12px;overflow:auto;overscroll-behavior:contain;border-radius:8px;max-height:40dvh;font:12px/18px ui-monospace,monospace;white-space:pre;background:var(--dsw-alias-bg-module-platform)}.nexus-reply-modal .nexus-dialog-actions .nexus-reply-path{margin-inline-end:auto}",
    "@container (max-width:400px){.nexus-reply>section{padding:12px}.nexus-reply-files>div{grid-template-columns:minmax(0,1fr);gap:1px}.nexus-reply-compare :is(th,td){font-size:12px;padding:6px 3px}.nexus-reply-share{display:flex;align-items:center;gap:6px}}",
    "@media(pointer:coarse){.nexus-reply-files dd button{min-height:38px}}"
  ].join("");

  // src/client/editor-data.ts
  var labels = {
    summary: "tplSummary",
    items: "tplItems",
    files: "tplFileGroup",
    comparison: "tplComparison",
    metrics: "tplMetricGroup",
    telemetry: "tplActivity"
  };
  function randomId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  function sectionId() {
    return "section-" + randomId();
  }
  function newSection(t, kind = "items") {
    return { id: sectionId(), kind, title: t(labels[kind]), required: true, limit: kind === "summary" ? 180 : 400 };
  }
  function newTemplate(t, source) {
    return {
      id: "custom-" + randomId(),
      name: source ? t("tplCopyName").replace("{name}", () => source.name.slice(0, 54)) : t("tplUntitled"),
      sections: source ? source.sections.map((row) => ({ ...row, id: sectionId() })) : [newSection(t, "summary")]
    };
  }
  function moveSection(rows, from, to) {
    if (from === to || !rows[from] || !rows[to]) return rows;
    const result = rows.slice();
    result.splice(from, 1);
    result.splice(to, 0, rows[from]);
    return result;
  }
  function changeKind(t, row, kind) {
    const title2 = row.title === t(labels[row.kind]) ? t(labels[kind]) : row.title;
    const { highlight, ...base } = row;
    const { min, max } = sectionLimits(kind);
    return { ...base, title: title2, kind, limit: Math.min(max, Math.max(row.limit, min)) };
  }
  function sample(t, { kind, limit }) {
    function take(text2, reserve = 0) {
      const value = text2.slice(0, Math.max(0, limit - reserve)).trim();
      limit -= value.length;
      return value;
    }
    switch (kind) {
      case "summary":
        return { kind, text: take(t("tplExampleSummary")), status: t("done") };
      case "items":
        return { kind, items: [{ title: take(t("tplExampleTitle"), 1), text: take(t("tplExampleText")), file: "src/export.ts", line: 24 }] };
      case "files": {
        const files2 = [
          { kind: "source", path: "src/export.ts" },
          { kind: "test", path: "tests/export.test.ts" },
          { kind: "config", path: "export.json" }
        ];
        return { kind, files: files2.filter((file) => {
          if (file.path.length > limit) return false;
          limit -= file.path.length;
          return true;
        }) };
      }
      case "comparison": {
        const result = { kind, rows: [{ title: take(t("tplExampleDate"), 1), text: take(t("tplExampleRecent")), status: "recommended" }] };
        if (limit >= 2) result.rows.push({ title: take(t("tplExampleName"), 1), text: take(t("tplExampleLookup")), status: "alternative" });
        return result;
      }
      case "metrics": {
        const metrics2 = [{ label: take(t("tplExampleRecords")), value: 24 }];
        if (limit) metrics2.push({ label: take(t("tplExampleGroups")), value: 3 });
        return { kind, metrics: metrics2 };
      }
      case "telemetry":
        return { kind, data: {
          counts: { research: 3, execute: 5, test: 2 },
          durations: { research: 8500, execute: 21e3, test: 5500 },
          passed: 2,
          failed: 0,
          pending: 0,
          warning: false
        } };
    }
  }
  function previewCard(t, template) {
    const blocks = {};
    for (const row of template.sections) blocks[row.id] = sample(t, row);
    return { template, blocks };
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
  function providerRank(id2) {
    return id2 === "deepseek-account" ? 0 : id2 === "deepseek-official" ? 1 : 2;
  }
  function score(value, query) {
    const text2 = value.toLowerCase();
    if (text2 === query) return 0;
    if (text2.startsWith(query)) return 1;
    if (text2.includes(query)) return 2;
    let start = 0;
    for (const c of query) {
      const index = text2.indexOf(c, start);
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

  // src/client/editor.ts
  var zh5 = {
    tplDefault: "默认回复模板",
    tplSession: "当前会话回复模板",
    tplFollow: "跟随预设",
    tplReset: "恢复默认",
    tplLibrary: "回复模板",
    tplManage: "管理模板",
    tplManager: "回复模板管理",
    tplBuiltIn: "内置",
    tplReadOnly: "只读",
    tplNew: "新建模板",
    tplCopy: "复制模板",
    tplEdit: "编辑模板",
    tplName: "模板名称",
    tplUntitled: "新模板",
    tplCopyName: "{name} 副本",
    tplSections: "板块",
    tplSectionTitle: "板块标题",
    tplKind: "展示方式",
    tplRequired: "必填",
    tplHighlight: "高亮",
    tplLimit: "字数上限",
    tplItems: "条目列表",
    tplFileGroup: "文件分组",
    tplComparison: "对比矩阵",
    tplMetricGroup: "指标块",
    tplActivity: "宿主遥测",
    tplAdd: "添加板块",
    tplRemove: "删除板块",
    tplUp: "上移板块",
    tplDown: "下移板块",
    tplDrag: "拖动排序",
    tplSaved: "模板已保存",
    tplPreview: "示例预览",
    tplDuplicate: "模板名称已存在",
    tplInvalid: "模板名称和板块标题不能为空",
    tplRange: "字数上限须为 {min} 至 {max} 的整数",
    tplExampleSummary: "导出列表已按日期排序。",
    tplExampleTitle: "排序规则",
    tplExampleText: "同一日期内按名称排列。",
    tplExampleRecords: "记录数",
    tplExampleGroups: "分组数",
    tplExampleDate: "按日期",
    tplExampleRecent: "优先查看最近记录",
    tplExampleName: "按名称",
    tplExampleLookup: "便于查找指定记录"
  };
  var en5 = {
    tplDefault: "Default reply template",
    tplSession: "Session reply template",
    tplFollow: "Use preset template",
    tplReset: "Reset to default",
    tplLibrary: "Reply template",
    tplManage: "Manage templates",
    tplManager: "Reply templates",
    tplBuiltIn: "Built-in",
    tplReadOnly: "Read only",
    tplNew: "New template",
    tplCopy: "Duplicate",
    tplEdit: "Edit template",
    tplName: "Template name",
    tplUntitled: "New template",
    tplCopyName: "{name} copy",
    tplSections: "Sections",
    tplSectionTitle: "Section title",
    tplKind: "Display type",
    tplRequired: "Required",
    tplHighlight: "Highlight",
    tplLimit: "Character limit",
    tplItems: "Items",
    tplFileGroup: "Files",
    tplComparison: "Comparison",
    tplMetricGroup: "Metrics",
    tplActivity: "Host telemetry",
    tplAdd: "Add section",
    tplRemove: "Remove section",
    tplUp: "Move up",
    tplDown: "Move down",
    tplDrag: "Drag to reorder",
    tplSaved: "Template saved",
    tplPreview: "Sample preview",
    tplDuplicate: "Template name already exists",
    tplInvalid: "Enter a template name and section titles",
    tplRange: "Use a whole number from {min} to {max}",
    tplExampleSummary: "The export is sorted by date.",
    tplExampleTitle: "Sort order",
    tplExampleText: "Records on the same date are sorted by name.",
    tplExampleRecords: "Records",
    tplExampleGroups: "Groups",
    tplExampleDate: "By date",
    tplExampleRecent: "Recent records first",
    tplExampleName: "By name",
    tplExampleLookup: "Easier to find a specific record"
  };
  function bound(data) {
    const profile = data.library && profileById(data.library, data.profileId);
    return !!profile && matchesConfig(profile, data);
  }
  function invalidLimit(row) {
    const { min, max } = sectionLimits(row.kind);
    return !Number.isInteger(row.limit) || row.limit < min || row.limit > max;
  }
  function validation(t, template, custom) {
    const row = template.sections.find(invalidLimit);
    if (row) {
      const { min, max } = sectionLimits(row.kind);
      return t("tplRange").replace("{min}", String(min)).replace("{max}", String(max));
    }
    if (!isTemplate(template)) return t("tplInvalid");
    if (!validTemplates(upsertTemplate(template, custom))) return t("tplDuplicate");
  }
  function createEditor(React) {
    const h = React.createElement;
    const Modal = createModal(React);
    const Menu = createPresetMenu(React);
    const Preview = createCard(React);
    const icon = (path2) => h(
      "svg",
      { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": true },
      h("path", { d: path2, fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" })
    );
    function templateOptions(t, custom) {
      return [
        ...builtins.map((row) => ({ id: row.id, name: displayTemplate(row, t).name, badges: [{ label: t("tplBuiltIn") }] })),
        ...custom.map((row) => ({ id: row.id, name: row.name, badges: [{ label: t("custom") }] }))
      ];
    }
    function picker({ t, store, Portal }, data, busy, temporary) {
      const custom = data.library?.templates ?? [];
      const base = displayTemplate(getTemplate(data.templateId, custom), t);
      const override = temporary ? data.templateOverride : void 0;
      const current = override ? displayTemplate(getTemplate(override, custom), t) : base;
      const items = [
        ...temporary ? [{ id: "", name: t(bound(data) ? "tplFollow" : "tplReset"), description: base.name }] : [],
        ...templateOptions(t, custom)
      ];
      const label = t(temporary ? "tplSession" : "tplDefault") + " " + current.name;
      return h(
        Menu,
        {
          items,
          current: temporary ? override ?? "" : base.id,
          label,
          busy,
          Portal,
          choose: (id2) => void store.load(temporary ? { templateOverride: id2 || null } : { templateId: id2 })
        },
        icon("M3 2H13Q14 2 14 3V13Q14 14 13 14H3Q2 14 2 13V3Q2 2 3 2ZM2 6H14M6 6V14"),
        h("span", { className: "nexus-truncate", title: label }, current.name)
      );
    }
    function TemplateBar(props) {
      const { store } = props;
      const { data, busy } = React.useSyncExternalStore(store.subscribe, store.snapshot);
      if (!data?.library || !store.id) return null;
      return h("span", { className: "nexus-template-bar", "data-override": !!data.templateOverride }, picker(props, data, busy, true));
    }
    function TemplateSettings(props) {
      const { t, store } = props;
      const { data, busy } = React.useSyncExternalStore(store.subscribe, store.snapshot);
      const [managing, setManaging] = React.useState(false);
      if (!data?.library) return null;
      const linked = bound(data);
      return h(
        "div",
        { className: "nexus-template-settings" },
        h("h4", null, t(linked ? "tplDefault" : "tplSession")),
        picker(props, data, busy, !linked),
        linked && h("button", {
          type: "button",
          className: "nexus-action nexus-new",
          disabled: busy,
          "aria-haspopup": "dialog",
          onClick: () => setManaging(true)
        }, t("tplManage")),
        managing && linked && h(Manager, {
          store,
          t,
          busy,
          custom: data.library.templates ?? [],
          initial: getTemplate(data.templateId, data.library.templates).id,
          close: () => setManaging(false)
        })
      );
    }
    function Sections({ t, rows, editing, busy, change }) {
      const panel = React.useRef(null);
      const focus = React.useRef(void 0);
      const [drag, setDrag] = React.useState();
      const writable = editing && !busy;
      const full = rows.length >= 12;
      const hasTelemetry = rows.some((row) => row.kind === "telemetry");
      React.useLayoutEffect(() => {
        if (focus.current === void 0) return;
        const target = panel.current?.querySelectorAll(".nexus-template-title")[focus.current];
        focus.current = void 0;
        target?.focus();
        target?.setSelectionRange(0, target.value.length);
      }, [rows]);
      function move(from, to) {
        const reordered = moveSection(rows, from, to);
        if (!writable || reordered === rows) return;
        focus.current = to;
        change(reordered);
      }
      function section2(row, index) {
        const summary2 = row.kind === "summary";
        const { min, max } = sectionLimits(row.kind);
        const update = (next) => change(rows.map((item) => item.id === row.id ? next : item));
        function keyDown2(event) {
          if (!event.altKey || event.nativeEvent.isComposing || event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          move(index, index + (event.key === "ArrowUp" ? -1 : 1));
        }
        function action(label, path2, disabled, onClick) {
          return h("button", { type: "button", className: "nexus-action nexus-icon", title: label, "aria-label": label, disabled, onClick }, icon(path2));
        }
        const dropping = drag && drag.to === index && drag.from !== index;
        return h(
          "fieldset",
          {
            key: row.id,
            className: "nexus-template-section",
            disabled: !writable,
            "aria-label": row.title,
            "data-drop": dropping ? drag.from < index ? "after" : "before" : void 0,
            onDragOver: (event) => {
              if (!writable || !drag) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "move";
              if (drag.to !== index) setDrag({ ...drag, to: index });
            },
            onDrop: (event) => {
              if (!writable || !drag) return;
              event.preventDefault();
              event.stopPropagation();
              move(drag.from, index);
              setDrag(void 0);
            }
          },
          h(
            "div",
            { className: "nexus-template-line" },
            editing && h("span", {
              className: "nexus-template-drag",
              draggable: writable,
              title: t("tplDrag"),
              "aria-hidden": true,
              onDragStart: (event) => {
                event.stopPropagation();
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-nexus-section", row.id);
                setDrag({ from: index, to: index });
              },
              onDragEnd: () => setDrag(void 0)
            }, icon("M6 4h.2M10 4h.2M6 8h.2M10 8h.2M6 12h.2M10 12h.2")),
            h("input", {
              type: "text",
              className: "nexus-template-title",
              value: row.title,
              maxLength: 64,
              autoComplete: "off",
              "aria-label": t("tplSectionTitle"),
              "aria-invalid": !row.title.trim(),
              "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
              placeholder: t("tplSectionTitle"),
              onKeyDown: keyDown2,
              onChange: (e) => update({ ...row, title: e.target.value })
            }),
            editing && action(t("tplUp"), "M4 10L8 6L12 10", !index, () => move(index, index - 1)),
            editing && action(t("tplDown"), "M4 6L8 10L12 6", index === rows.length - 1, () => move(index, index + 1)),
            editing && action(t("tplRemove"), "M4 4L12 12M12 4L4 12", summary2, () => {
              focus.current = Math.min(index, rows.length - 2);
              change(rows.filter((item) => item.id !== row.id));
            })
          ),
          h(
            "div",
            { className: "nexus-template-options" },
            !editing || summary2 ? h("span", { className: "nexus-template-kind" }, t(labels[row.kind])) : h(Menu, {
              current: row.kind,
              busy,
              label: t("tplKind") + " " + t(labels[row.kind]),
              items: primitives.filter((kind) => kind !== "summary").map((kind) => ({
                id: kind,
                name: t(labels[kind]),
                disabled: kind === "telemetry" && hasTelemetry && row.kind !== kind
              })),
              choose: (id2) => {
                const kind = primitives.find((k) => k === id2);
                if (kind) update(changeKind(t, row, kind));
              }
            }, t(labels[row.kind])),
            h("label", null, h("input", {
              type: "checkbox",
              checked: row.required,
              disabled: summary2,
              onChange: (e) => update({ ...row, required: e.target.checked })
            }), t("tplRequired")),
            row.kind === "items" && h("label", null, h("input", {
              type: "checkbox",
              checked: !!row.highlight,
              onChange: (e) => update({ ...row, highlight: e.target.checked })
            }), t("tplHighlight")),
            h("label", null, t("tplLimit"), h("input", {
              type: "number",
              inputMode: "numeric",
              min,
              max,
              step: 1,
              value: row.limit || "",
              "aria-invalid": invalidLimit(row),
              onChange: (e) => update({ ...row, limit: e.target.valueAsNumber || 0 })
            }))
          )
        );
      }
      return h(
        "div",
        { className: "nexus-template-fields" },
        h(
          "div",
          { className: "nexus-template-line" },
          h("h4", null, t("tplSections")),
          h("span", { className: "nexus-caption" }, rows.length + " / 12"),
          editing && h("button", { type: "button", className: "nexus-action", disabled: full || busy, onClick: () => {
            focus.current = rows.length;
            change([...rows, newSection(t)]);
          } }, icon("M3 8H13M8 3V13"), t("tplAdd"))
        ),
        h("div", {
          ref: panel,
          className: "nexus-template-scroll scrollable",
          role: "group",
          "aria-label": t("tplSections"),
          tabIndex: editing ? void 0 : 0
        }, rows.map(section2))
      );
    }
    function Manager({ t, store, custom, initial: initial2, busy, close }) {
      const [id2, select] = React.useState(initial2);
      const [draft, setDraft] = React.useState();
      const [failure, setFailure] = React.useState();
      const [saved, setSaved] = React.useState(false);
      const [preview, setPreview] = React.useState(false);
      const name = React.useRef(null);
      const list = React.useRef(null);
      const editing = !!draft;
      const readOnly = builtins.some((row) => row.id === id2);
      const current = draft ?? displayTemplate(getTemplate(id2, custom), t);
      const prepared = { ...current, name: current.name.trim(), sections: current.sections.map((row) => ({ ...row, title: row.title.trim() })) };
      const issue = editing && validation(t, prepared, custom);
      const error = issue || failure;
      React.useLayoutEffect(() => {
        if (editing) {
          name.current?.focus();
          name.current?.setSelectionRange(0, name.current.value.length);
        } else list.current?.querySelector(".nexus-preset")?.focus({ preventScroll: true });
      }, [editing]);
      function change(value) {
        setFailure(void 0);
        setSaved(false);
        setDraft(value);
      }
      function edit(value) {
        setPreview(false);
        change(value);
      }
      async function save() {
        if (busy || !editing || issue) return;
        setFailure(void 0);
        await store.load({ saveTemplate: prepared });
        const { error: error2, data } = store.snapshot();
        if (error2) return setFailure(t(error2 === "duplicate" ? "tplDuplicate" : errorLabel[error2]));
        if (!data?.library?.templates?.some((row) => row.id === prepared.id)) return setFailure(t("unconfirmed"));
        select(prepared.id);
        setDraft(void 0);
        setSaved(true);
      }
      const feedback = error ? h("span", { role: "alert", className: "nexus-template-error" }, error) : saved && h("span", { role: "status", className: "nexus-template-saved" }, t("tplSaved"));
      const footer = h(
        React.Fragment,
        null,
        feedback,
        editing && h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: () => change() }, t("cancel")),
        h("button", {
          type: "button",
          className: "nexus-action nexus-save",
          disabled: busy || !!issue,
          onClick: editing ? () => void save() : close
        }, t(editing ? busy ? "saving" : "save" : "done"))
      );
      const toolbar = draft ? h(
        "label",
        { className: "nexus-template-tools" },
        t("tplName"),
        h("input", {
          ref: name,
          type: "text",
          value: draft.name,
          maxLength: 64,
          autoComplete: "off",
          readOnly: busy,
          "aria-invalid": !draft.name.trim(),
          onChange: (e) => change({ ...draft, name: e.target.value })
        })
      ) : h(
        "div",
        { ref: list, className: "nexus-template-tools" },
        h(Menu, {
          label: t("tplLibrary") + " " + current.name,
          current: id2,
          items: templateOptions(t, custom),
          busy,
          choose: (next) => {
            select(next);
            setSaved(false);
          }
        }, h("span", { className: "nexus-truncate" }, current.name)),
        readOnly && h("span", { className: "nexus-tag" }, t("tplReadOnly")),
        h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: () => edit(newTemplate(t)) }, t("tplNew")),
        h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: () => edit(newTemplate(t, current)) }, t("tplCopy")),
        !readOnly && h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: () => edit(current) }, t("tplEdit"))
      );
      return h(
        Modal,
        { title: t("tplManager"), className: "nexus-template-manager", wide: true, busy, onClose: close, closeLabel: t("close"), footer },
        h(
          "div",
          { className: "nexus-template-studio", "data-preview": preview },
          toolbar,
          h(
            "div",
            { className: "nexus-template-tabs" },
            h("button", { type: "button", className: "nexus-action", "aria-pressed": !preview, onClick: () => setPreview(false) }, t("tplSections")),
            h("button", { type: "button", className: "nexus-action", "aria-pressed": preview, onClick: () => setPreview(true) }, t("tplPreview"))
          ),
          h(
            "div",
            { className: "nexus-template-grid" },
            h(Sections, { editing, busy, t, rows: current.sections, change: (sections) => change({ ...current, sections }) }),
            h(
              "div",
              { className: "nexus-template-preview" },
              h("h4", null, t("tplPreview")),
              h(
                "div",
                { className: "nexus-template-scroll scrollable", role: "region", "aria-label": t("tplPreview"), tabIndex: 0 },
                h(Preview, { t, card: previewCard(t, current), preview: true })
              )
            )
          )
        )
      );
    }
    return { TemplateBar, TemplateSettings };
  }
  var css4 = [
    ".nexus-template-bar{display:inline-flex;min-width:0;max-width:min(24vw,155px)}.nexus-header-group .nexus-template-bar .nexus-preset{max-width:100%}.nexus-template-bar[data-override=true] svg:first-child{color:var(--dsw-alias-state-business-primary)}",
    "@media(max-width:650px){.nexus-template-bar{flex:none}.nexus-template-bar .nexus-truncate,.nexus-template-bar .nexus-preset-chevron{display:none}}",
    ".nexus-template-settings{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}.nexus-template-settings .nexus-preset{background:var(--dsw-alias-bg-module-platform)}.nexus-template-settings>.nexus-action{margin-inline-start:auto}",
    ".nexus-template-studio{min-width:0}.nexus-template-tools,.nexus-template-line,.nexus-template-options,.nexus-template-options label{display:flex;align-items:center;gap:4px;min-width:0}.nexus-template-tools,.nexus-template-options{flex-wrap:wrap;gap:8px}.nexus-template-tools{padding:2px;margin:0 0 10px}",
    ".nexus-template-tools>.nexus-preset,.nexus-template-tools>input{flex:1 1 160px;max-width:100%}.nexus-template-tools>.nexus-preset,.nexus-template-options>.nexus-preset{background:var(--dsw-alias-bg-module-platform);min-height:32px;justify-content:space-between}.nexus-template-kind{font-weight:500}.nexus-template-options>.nexus-preset{font-size:12px}.nexus-template-tabs{display:none}.nexus-template-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px}",
    ".nexus-template-preview,.nexus-template-fields{min-width:0;display:grid;align-content:start;grid-template-rows:auto minmax(0,1fr);gap:8px}.nexus-template-preview h4,.nexus-template-fields>.nexus-template-line{min-height:32px;display:flex;align-items:center;gap:8px}.nexus-template-fields>.nexus-template-line .nexus-action{margin-inline-start:auto;color:var(--dsw-alias-state-business-primary)}",
    ".nexus-template-scroll{min-width:0;height:min(480px,52dvh);overflow:auto;overscroll-behavior:contain;padding:2px;scroll-padding:12px}.nexus-template-scroll:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px;border-radius:10px}",
    ".nexus-template-section{min-width:0;padding:9px;margin:0;border-radius:11px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3)}.nexus-template-section+.nexus-template-section{margin-top:8px}.nexus-template-title{flex:1;font-weight:500}",
    ".nexus-template-options{margin-top:8px;font-size:12px;line-height:18px}.nexus-template-options label{cursor:pointer}.nexus-template-options label:last-child{margin-inline-start:auto}.nexus-template-drag{flex:none;display:flex;align-items:center;min-height:30px;cursor:grab;user-select:none;color:var(--dsw-alias-label-secondary)}.nexus-template-drag:active{cursor:grabbing}",
    ".nexus-template-section[data-drop=before]{box-shadow:0 -2px var(--dsw-alias-state-business-primary)}.nexus-template-section[data-drop=after]{box-shadow:0 2px var(--dsw-alias-state-business-primary)}",
    ".nexus-template-studio input:not([type=checkbox]){box-sizing:border-box;min-width:0;max-width:100%;height:32px;font:inherit;color:inherit;outline:none;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l4);border-radius:8px;padding:0 7px;user-select:text;-webkit-user-select:text}",
    ".nexus-template-studio input[type=checkbox]{margin:0;width:15px;height:15px;accent-color:var(--dsw-alias-state-business-primary)}.nexus-template-studio input[type=number]{width:calc(5ch + 32px)}.nexus-template-studio input:focus{border-color:var(--dsw-alias-state-business-primary)}.nexus-template-studio input:disabled{opacity:.8;color:var(--dsw-alias-label-secondary);-webkit-text-fill-color:currentColor}",
    ".nexus-template-studio input[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.nexus-template-error,.nexus-template-saved{margin-inline-end:auto;font-size:12px;overflow-wrap:anywhere;color:var(--dsw-alias-state-error-primary)}.nexus-template-saved{color:var(--dsw-alias-state-success-primary)}",
    "@media(max-width:795px){.nexus-template-tabs{display:flex;padding:3px;background:var(--dsw-alias-bg-module-platform);border-radius:10px}.nexus-template-tabs button{flex:1}.nexus-template-grid{grid-template-columns:minmax(0,1fr);margin-top:8px}.nexus-template-studio[data-preview=true] .nexus-template-fields,.nexus-template-studio[data-preview=false] .nexus-template-preview,.nexus-template-preview h4{display:none}.nexus-template-scroll{height:min(46dvh,440px)}}",
    "@media(pointer:coarse){.nexus-template-studio input:not([type=checkbox]){height:38px;font-size:16px}.nexus-template-options label,.nexus-template-options>.nexus-preset,.nexus-template-tools>.nexus-preset{min-height:38px}.nexus-template-studio input[type=checkbox]{height:18px;width:18px}}"
  ].join("");

  // src/client/locale.ts
  var presetKeys = /* @__PURE__ */ new Map([
    ["standard", "presetStandard"],
    ["chat", "presetChat"],
    ["ptc", "presetPtc"],
    ["minimal", "presetMinimal"],
    ["cordis", "presetCordis"]
  ]);
  function presetKeyFor(id2) {
    const known = presetKeys.get(id2);
    if (known) return known;
    if (!/^[a-z][a-z0-9-]*$/.test(id2)) return void 0;
    const pascal = id2.split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join("");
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
  var zh6 = {
    ...zh,
    ...zh3,
    ...zh2,
    ...zh4,
    ...zh5,
    liveError: "任务状态暂不可用",
    fileError: "无法打开文件",
    visitError: "无法打开子代理会话",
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
    allProviders: "全部提供方",
    specify: "指定模型",
    coordinator: "主代理",
    canvas: "派遣画布",
    sessionLimit: "会话派发上限",
    unlimited: "不限",
    invalidLimit: "请输入非负整数",
    clearLimit: "设为不限",
    defaultProfileTag: "新会话默认"
  };
  var en6 = {
    ...en,
    ...en3,
    ...en2,
    ...en4,
    ...en5,
    liveError: "Task status unavailable",
    fileError: "Could not open file",
    visitError: "Could not open worker session",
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
    sharedScope: "Session and preset",
    sessionOnly: "This session only",
    confirmSwitch: "Switch",
    clearSelection: "Switching to “{source}” will deselect {count} models.",
    addModel: "Add models",
    editModel: "Edit model",
    removeModel: "Remove model",
    done: "Done",
    close: "Close",
    allProviders: "All providers",
    specify: "Selected models",
    coordinator: "Coordinator",
    canvas: "Dispatch canvas",
    sessionLimit: "Session dispatch limit",
    unlimited: "Unlimited",
    invalidLimit: "Enter a non-negative integer",
    clearLimit: "Set unlimited",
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

  // src/client/model-picker.ts
  function createModelPicker(React, resolve, modelText, icon) {
    const h = React.createElement;
    const Modal = createModal(React);
    const check = () => icon("dsw-icon-check-outline-regular", 15, "nexus-model-check");
    const spinner = () => h("span", { className: "nexus-model-loader", "aria-hidden": true });
    function Frame({ props, children, footer }) {
      const { dialog, t, dismiss, pending, issue, fallback } = props;
      const adding = dialog === "add";
      return h(
        Modal,
        {
          className: "nexus-model-dialog",
          wide: adding,
          title: t(adding ? "addModel" : "editModel"),
          closeLabel: t("close"),
          onClose: dismiss,
          busy: !!pending,
          fallbackFocus: fallback,
          footer
        },
        issue && h("div", { className: "nexus-model-error", role: "alert" }, issue),
        children
      );
    }
    function Catalog(props) {
      const { store, state, directory, t, target, busy, pending, commit, dismiss } = props;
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
      function search(text2) {
        setQuery(text2);
        setCursor(0);
        if (list.current) list.current.scrollTop = 0;
      }
      function keyDown2(event) {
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
            const reasoning = !!model.reasoning?.efforts.length;
            const details = badge || image || reasoning ? `${searchId}-${index}-info` : void 0;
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
                "data-row": index,
                "data-highlighted": selected === index,
                title: model.name,
                "aria-label": model.name,
                "aria-describedby": details,
                onFocus: () => setCursor(index),
                onClick: () => {
                  if (!disabled) void commit({ kind: "toggle", route: route2 });
                }
              },
              h(
                "span",
                { className: "nexus-option-copy" },
                h("span", { className: "nexus-truncate" }, model.name),
                details && h(
                  "span",
                  { id: details, className: "nexus-status" },
                  badge && h("span", { className: "nexus-tag", "data-tone": model.badge?.tone }, badge),
                  image && h("span", { className: "nexus-tag" }, t("vision")),
                  reasoning && h("span", { className: "nexus-tag" }, t("reasoning"))
                )
              ),
              h("span", { className: "nexus-pick" }, saving ? spinner() : enabled ? check() : icon("dsw-icon-plus-outline-regular", 14, ""))
            );
          })
        );
      }
      return h(
        Frame,
        { props, footer: h(
          React.Fragment,
          null,
          h("span", { role: "status", className: "nexus-selected-count" }, h("strong", null, target.models.length), t("modelSelectedLabel")),
          h("button", { type: "button", className: "nexus-action nexus-save", onClick: dismiss, disabled: !!pending }, t("done"))
        ) },
        h(
          "div",
          { className: "nexus-search", onKeyDown: keyDown2 },
          h("input", {
            role: "searchbox",
            ref: input,
            value: query,
            "data-modal-autofocus": true,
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
              onKeyDown: keyDown2
            },
            shown.map(renderGroup),
            !count && !failed && h(
              "span",
              { className: "nexus-caption", role: "status" },
              modelText(loading ? "status.loading" : query ? "search.empty" : "empty.models")
            )
          )
        )
      );
    }
    function Editor(props) {
      const { store, data, state, directory, t, target, busy, commit, dismiss, route: route2 } = props;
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
        Frame,
        { props, footer: h(
          React.Fragment,
          null,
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
        ) },
        h(
          "div",
          { className: "nexus-editor scrollable" },
          h(
            "div",
            { className: "nexus-node-title" },
            h("strong", null, model?.name ?? route2.model),
            isPrimary && h("span", { className: "nexus-tag", "data-tone": "default" }, t("primary"))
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
            options.map((option2) => h("button", {
              key: option2.id ?? "",
              type: "button",
              className: "nexus-action",
              "aria-pressed": effort === void 0 ? option2.selected : (option2.id ?? "") === effort,
              onClick: () => setEffort(option2.selected ? void 0 : option2.id ?? "")
            }, option2.name))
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
                const text2 = event.target.value;
                setDraft(text2);
                store.setScenarioDraft(route2, text2.trim() === original ? void 0 : text2);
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
        )
      );
    }
    return function ModelDialog(props) {
      const { dialog, target, close, store, issue, reportFailure } = props;
      const [failure, setFailure] = React.useState();
      const adding = dialog === "add";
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
      const body = { ...props, commit, dismiss, issue: failure || issue };
      return adding ? h(Catalog, body) : h(Editor, { ...body, route: dialog });
    };
  }

  // src/client/canvas.ts
  var tones2 = ["business", "success", "warn"];
  function tone(provider) {
    let hash = 0;
    for (const ch of provider) hash = hash * 31 + ch.charCodeAt(0) >>> 0;
    return `var(--dsw-alias-state-${tones2[hash % tones2.length]}-primary)`;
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
  function limitFromInput(text2) {
    if (!text2.trim()) return null;
    const value = Number(text2);
    return /^[0-9]+$/.test(text2.trim()) && isDispatchValue(value) ? value : void 0;
  }
  function createCanvas(React, resolve, modelText, icon) {
    const h = React.createElement;
    const Modal = createModal(React);
    const ModelDialog = createModelPicker(React, resolve, modelText, icon);
    function Limit({ store, data, t, busy }) {
      const [value, setValue] = React.useState();
      const [failure, setFailure] = React.useState();
      const profile = data.library && profileById(data.library, data.profileId);
      const form = React.useId();
      const field = React.useRef(null);
      const limit = limitFromInput(value ?? "");
      const dirty = limit !== (data.dispatchLimit ?? null);
      const feedback = limit === void 0 ? t("invalidLimit") : dirty && store.id && t(profile && matchesConfig(profile, data) ? "sharedScope" : "sessionOnly");
      const close = () => {
        setValue(void 0);
        setFailure(void 0);
      };
      const save = async (event) => {
        event.preventDefault();
        if (limit === void 0 || !dirty || busy || store.snapshot().busy) return;
        setFailure(void 0);
        await store.load({ dispatchLimit: limit });
        const { error } = store.snapshot();
        if (error) setFailure(t(errorLabel[error]));
        else close();
      };
      return h(
        React.Fragment,
        null,
        h(
          "button",
          {
            type: "button",
            className: "nexus-action nexus-limit-trigger",
            disabled: busy,
            "aria-haspopup": "dialog",
            onClick: () => setValue(String(data.dispatchLimit ?? ""))
          },
          t("sessionLimit"),
          h("strong", null, data.dispatchLimit ?? t("unlimited")),
          icon("dsw-icon-chevron-down-outline-regular", 14)
        ),
        value !== void 0 && h(Modal, {
          className: "nexus-limit",
          title: t("sessionLimit"),
          onClose: close,
          closeLabel: t("close"),
          busy,
          footer: h(
            React.Fragment,
            null,
            h("button", { type: "button", className: "nexus-action", disabled: busy, onClick: close }, t("cancel")),
            h("button", { type: "submit", form, className: "nexus-action nexus-save", disabled: busy || !dirty || limit === void 0 }, t("save"))
          )
        }, h(
          "form",
          { id: form, className: "nexus-config-form", onSubmit: save },
          h(
            "div",
            { className: "nexus-limit-field" },
            h("input", {
              ref: field,
              type: "text",
              inputMode: "numeric",
              autoComplete: "off",
              value,
              readOnly: busy,
              "data-modal-autofocus": "select",
              "aria-label": t("sessionLimit"),
              placeholder: t("unlimited"),
              "aria-invalid": limit === void 0,
              "aria-describedby": feedback ? form + "-hint" : void 0,
              onChange: (event) => {
                setValue(event.target.value);
                setFailure(void 0);
              }
            }),
            value && h("button", {
              type: "button",
              className: "nexus-action nexus-icon",
              disabled: busy,
              "aria-label": t("clearLimit"),
              title: t("clearLimit"),
              onClick: () => {
                setValue("");
                setFailure(void 0);
                field.current?.focus();
              }
            }, icon("dsw-icon-close-fill-regular", 13))
          ),
          feedback && h("span", { id: form + "-hint", className: limit === void 0 ? "nexus-field-error" : "nexus-caption" }, feedback),
          failure && h("span", { className: "nexus-field-error", role: "alert" }, failure)
        ))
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
        used !== void 0 && h(
          "dl",
          { className: "nexus-usage" },
          h("div", null, h("dt", null, t("dispatchUsedLabel")), h("dd", null, used)),
          left !== void 0 && h(
            "div",
            { className: "nexus-balance", "data-empty": left === 0 },
            h("dt", null, t("dispatchLeftLabel")),
            h("dd", null, left)
          )
        )
      );
    }
    return function Canvas({ store, data, state, t, directory, busy, pending, reportFailure, issue }) {
      const [dialog, open] = React.useState();
      const addButton = React.useRef(null);
      const target = targetFor(store, data, state, t, !!pending);
      const [chosen, setChosen] = React.useState();
      const [failure, setFailure] = React.useState();
      const reset = data.models.length ? target.resets.find((row) => row.id === chosen) : void 0;
      async function switchSource(kind) {
        if (store.snapshot().busy) return;
        setFailure(void 0);
        const error = await target.change({ kind });
        if (error && reset) setFailure(error);
        else if (error) reportFailure(error);
        else setChosen(void 0);
      }
      const cancelSwitch = () => {
        setChosen(void 0);
        setFailure(void 0);
      };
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
        const effort = effortOptions(data, state, t, route2).find((option2) => option2.selected)?.name;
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
              "aria-disabled": busy,
              onClick: () => show(route2)
            },
            h("span", { className: "nexus-sr-only" }, t("editModel")),
            h("span", { className: "nexus-monogram", style: { color: tone(route2.provider) }, "aria-hidden": true }, Array.from(provider)[0]?.toUpperCase()),
            h(
              "span",
              { className: "nexus-node-copy" },
              h(
                "span",
                { className: "nexus-node-title" },
                h("strong", { className: "nexus-truncate", title: name }, name),
                pos === 0 && h("span", { className: "nexus-tag", "data-tone": "default" }, t("primary"))
              ),
              h(
                "span",
                { className: "nexus-status" },
                h("span", { className: "nexus-caption nexus-truncate", title: provider }, provider),
                effort && h("span", { className: "nexus-tag" }, effort)
              ),
              unavailable ? h("span", { className: "nexus-tag", "data-tone": "danger" }, t("removed")) : scenario && h("span", { className: "nexus-scenario-preview", title: scenario, "aria-hidden": true }, scenario)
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
              "aria-haspopup": nodes.length ? "dialog" : void 0,
              "aria-pressed": row.selected,
              onClick: () => {
                if (row.selected) return;
                if (nodes.length) {
                  setFailure(void 0);
                  setChosen(row.id);
                } else void switchSource(row.id);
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
          Modal,
          {
            title: t("modelSourceTitle"),
            closeLabel: t("close"),
            onClose: cancelSwitch,
            busy,
            footer: h(
              React.Fragment,
              null,
              h("button", { type: "button", className: "nexus-action", "data-modal-autofocus": true, disabled: busy, onClick: cancelSwitch }, t("cancel")),
              h("button", { type: "button", className: "nexus-action nexus-save", disabled: busy, onClick: () => void switchSource(reset.id) }, t("confirmSwitch"))
            )
          },
          h("div", { className: "nexus-confirm" }, t("clearSelection").replace("{count}", String(nodes.length)).replace("{source}", () => reset.label)),
          failure && h("div", { className: "nexus-field-error", role: "alert" }, failure)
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
      const description = mode ? presetText(mode, localize).name : t("missing");
      const badges = [];
      if (row.id === data.library?.defaultId) badges.push({ label: t("defaultProfile"), tone: "default" });
      if (locked) badges.push({ label: t("lockedTag"), tone: "locked" });
      return { id: row.id, name: profileName(row, t), description, badges, disabled: locked };
    }) ?? [];
    return { items, current, name: profileName(current ? active : void 0, t) };
  }
  function createSettings(React, directory, localize, resolve, modelText) {
    const h = React.createElement;
    const Menu = createPresetMenu(React);
    const Modal = createModal(React);
    function icon(id2, size, className = "") {
      return h("svg", { width: size, height: size, className, "data-icon": id2, "aria-hidden": true }, h("use", { href: "#" + id2 }));
    }
    const Canvas = createCanvas(React, resolve, modelText, icon);
    const label = (text2) => h("span", { className: "nexus-truncate" }, text2);
    function useSettings(store, started = false) {
      const state = React.useSyncExternalStore(store.subscribe, store.snapshot);
      React.useLayoutEffect(() => store.mount(started), [store, started]);
      return state;
    }
    function Picker({ store, t, data, busy, Portal }) {
      const { items, current, name } = profileOptions(data, t, localize);
      return h(Menu, { items, current, label: `${t("profile")} ${name}`, busy, Portal, choose: (id2) => {
        if (!store.id) store.browse(id2);
        else void store.load({ profile: { kind: "use", id: id2 } });
      } }, label(name));
    }
    function Bar({ t, store, started, open, Portal, children }) {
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
        children,
        open && h(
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
    function ProfileDialog({ store, t, data, busy, active, action, close, fallbackFocus }) {
      const form = React.useId();
      const deleting = action === "delete";
      const [value, setValue] = React.useState(() => action === "rename" ? profileName(active, t) : "");
      const [failure, setFailure] = React.useState();
      const duplicate = !deleting && data.library.profiles.some((p) => !(action === "rename" && p.id === active?.id) && profileName(p, t).toLowerCase() === value.trim().toLowerCase());
      const invalid = action !== "create" && !active;
      const issue = invalid ? t("stale") : duplicate ? t("duplicate") : failure;
      const disabled = busy || invalid || (deleting ? data.library.profiles.length < 2 : !value.trim() || duplicate);
      async function save(event) {
        event.preventDefault();
        if (disabled || store.snapshot().busy) return;
        const profile = deleting ? { kind: "delete" } : { kind: action, name: value.trim() };
        setFailure(void 0);
        await store.load({ profile });
        const { error } = store.snapshot();
        if (error) setFailure(t(errorLabel[error]));
        else close();
      }
      return h(Modal, {
        title: t(deleting ? "presetDeleteTitle" : action === "rename" ? "presetRenameTitle" : "create"),
        closeLabel: t("close"),
        onClose: close,
        busy,
        fallbackFocus,
        footer: h(
          React.Fragment,
          null,
          h("button", {
            type: "button",
            className: "nexus-action",
            disabled: busy,
            onClick: close,
            "data-modal-autofocus": deleting || void 0
          }, t("cancel")),
          h(
            "button",
            { type: "submit", form, disabled, className: "nexus-action " + (deleting ? "nexus-danger" : "nexus-save") },
            t(deleting ? "remove" : "save")
          )
        )
      }, h(
        "form",
        { id: form, className: "nexus-config-form", onSubmit: save },
        deleting ? h("span", { className: "nexus-confirm" }, t("deleteProfile").replace("{name}", () => profileName(active, t))) : h("label", null, t("name"), h("input", {
          value,
          autoComplete: "off",
          maxLength: maxProfileName,
          "data-modal-autofocus": "select",
          readOnly: busy,
          "aria-invalid": duplicate,
          "aria-describedby": issue ? form + "-error" : void 0,
          onChange: (event) => {
            setValue(event.target.value);
            setFailure(void 0);
          }
        })),
        issue && h("span", { id: form + "-error", className: "nexus-field-error", role: "alert" }, issue)
      ));
    }
    function Controls({ store, t, data, busy, back, children }) {
      const book = data.library;
      const linked = profileById(book, data.profileId);
      const active = linked && matchesConfig(linked, data) ? linked : void 0;
      const modes = data.presets.map((p) => presetText(p, localize));
      const mode = modes.find((p) => p.id === data.preset)?.name ?? t("missing");
      const [editing, setEditing] = React.useState();
      const create = React.useRef(null);
      React.useLayoutEffect(() => {
        setEditing(void 0);
      }, [data.profileId]);
      const actions = [
        { id: "rename", name: t("rename"), dialog: true },
        ...active?.id === book.defaultId ? [] : [{ id: "default", name: t("makeDefault") }],
        { id: "delete", name: t("remove"), dialog: true, disabled: book.profiles.length < 2 }
      ];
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
            ref: create,
            type: "button",
            className: "nexus-action nexus-new",
            disabled: busy,
            "aria-haspopup": "dialog",
            onClick: () => setEditing("create")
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
              "div",
              { className: "nexus-status" },
              h("span", { className: "nexus-caption" }, t(store.id ? "sessionProfile" : "library")),
              active?.id === book.defaultId && h("span", { className: "nexus-tag", "data-tone": "default" }, t("defaultProfileTag"))
            ),
            h(Picker, { store, t, data, busy })
          ),
          active && h(Menu, { label: t("manage"), busy, actions: true, items: actions, choose: (action) => {
            if (action === "default") void store.load({ profile: { kind: "default" } });
            else if (action === "rename" || action === "delete") setEditing(action);
          } }, icon("dsw-icon-ellipsis-outline-regular", 16)),
          h(
            "div",
            { className: "nexus-mode" },
            h("span", { className: "nexus-caption" }, t("preset")),
            data.locked ? h(
              "span",
              { className: "nexus-locked" },
              label(mode),
              h("span", { className: "nexus-tag", "data-tone": "locked" }, t("lockedTag"))
            ) : h(Menu, {
              label: `${t("preset")} ${mode}`,
              busy,
              items: modes,
              current: data.preset,
              choose: (preset2) => void store.load({ preset: preset2 })
            }, label(mode))
          )
        ),
        editing && h(ProfileDialog, { t, store, data, busy, active, action: editing, fallbackFocus: create, close: () => setEditing(void 0) }),
        h("div", { key: data.profileId, className: "nexus-catalog" }, children)
      );
    }
    function Settings({ store, t, back, children }) {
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
        const section2 = root.current;
        if (!back || !section2) return;
        section2.focus({ preventScroll: true });
        const reveal = () => section2.scrollIntoView({ block: "start" });
        const frame = requestAnimationFrame(reveal);
        const observer = new IntersectionObserver(([entry]) => {
          if (!entry.isIntersecting) reveal();
        });
        observer.observe(section2);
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
          { t, store, data, busy, back },
          children,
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
  function route(value) {
    return record(value) && typeof value.provider === "string" && !!value.provider && typeof value.model === "string" && !!value.model;
  }
  function preset(value) {
    return record(value) && typeof value.id === "string" && (value.name === void 0 || typeof value.name === "string") && (value.description === void 0 || typeof value.description === "string");
  }
  function preference(value, templates) {
    return typeof value.preset === "string" && Array.isArray(value.models) && value.models.every(route) && validTemplateId(value.templateId, templates) && (value.dispatchLimit === void 0 || isDispatchValue(value.dispatchLimit)) && value.models.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i) && (value.modelSettings === void 0 || Array.isArray(value.modelSettings) && value.modelSettings.every(isModelSetting) && value.modelSettings.every((r, i, all) => all.findIndex((other) => sameRoute(r, other)) === i)) && (!value.followParent || !value.models.length) && (!value.reasoningEffort || value.models.length === 1) && (value.followParent === void 0 || typeof value.followParent === "boolean") && (value.reasoningEffort === void 0 || typeof value.reasoningEffort === "string");
  }
  function validLibrary(library) {
    if (!record(library) || library.templates !== void 0 && !validTemplates(library.templates)) return false;
    const { templates } = library;
    return typeof library.revision === "number" && Number.isSafeInteger(library.revision) && library.revision >= 0 && Array.isArray(library.profiles) && library.profiles.every((p) => record(p) && typeof p.id === "string" && !!p.id && typeof p.name === "string" && p.name.length <= maxProfileName && p.templateOverride === void 0 && preference(p, templates)) && library.profiles.some((p) => p.id === library.defaultId) && new Set(library.profiles.map((p) => p.id)).size === library.profiles.length;
  }
  function valid(value, standalone) {
    if (!record(value) || value.library !== void 0 && !validLibrary(value.library)) return false;
    return preference(value, value.library?.templates) && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0 && typeof value.locked === "boolean" && (value.library === void 0 ? value.profileId === void 0 : typeof value.profileId === "string") && (standalone ? value.templateOverride === void 0 : validTemplateId(value.templateOverride, value.library?.templates)) && Array.isArray(value.presets) && value.presets.every(preset) && (value.defaultModel === void 0 || route(value.defaultModel)) && (value.dispatchCount === void 0 || isDispatchValue(value.dispatchCount)) && (value.activeWorkers === void 0 || Number.isSafeInteger(value.activeWorkers));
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
  function sameTemplates(expected = [], actual = []) {
    return expected.length === actual.length && expected.every((t, i) => {
      const row = actual[i];
      return t.id === row.id && t.name === row.name && t.sections.length === row.sections.length && t.sections.every((section2, j) => {
        const other = row.sections[j];
        return section2.id === other.id && section2.title === other.title && section2.kind === other.kind && section2.required === other.required && section2.limit === other.limit && section2.highlight === other.highlight;
      });
    });
  }
  function independent(change) {
    return !!change.saveTemplate || change.templateOverride !== void 0;
  }
  function confirms(before, change, after, standalone) {
    if (after.revision !== before.revision + 1) return false;
    const op = change.profile;
    const reset = op?.kind === "use" || op?.kind === "create" || standalone && op?.kind === "delete";
    const override = change.templateOverride === void 0 ? before.templateOverride : change.templateOverride ?? void 0;
    if (after.templateOverride !== (reset ? void 0 : override)) return false;
    const prev = before.library, book = after.library;
    if (prev) {
      if (!book || !after.profileId) return false;
      const templates = change.saveTemplate ? upsertTemplate(change.saveTemplate, prev.templates) : prev.templates;
      if (!sameTemplates(templates, book.templates)) return false;
      if (independent(change)) {
        return book.revision === prev.revision + (change.saveTemplate ? 1 : 0) && before.profileId === after.profileId && matchesConfig(before, after) && prev.defaultId === book.defaultId && prev.profiles.length === book.profiles.length && prev.profiles.every((p, i) => {
          const row = book.profiles[i];
          return p.id === row.id && p.name === row.name && matchesConfig(p, row);
        });
      }
      const selected = profileById(book, after.profileId);
      const source = profileById(prev, before.profileId);
      const linked = source && matchesConfig(source, before);
      if (change.templateId !== void 0 && !linked) return false;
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
    } else if (op || independent(change) || change.templateId !== void 0) return false;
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
    queued = [];
    queuedReload = false;
    activeLoop;
    owners = 0;
    started = false;
    // Drafts belong to a single session, profile and provider/model pair.
    drafts = /* @__PURE__ */ new Map();
    id;
    send;
    constructor(id2, send) {
      this.id = id2;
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
    setScenarioDraft(route2, text2) {
      const key = this.draftKey(route2);
      if (text2 === void 0) this.drafts.delete(key);
      else this.drafts.set(key, text2);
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
      this.queued.length = 0;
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
          const last = this.queued.at(-1);
          if (last && !independent(last) && !independent(change)) this.queued[this.queued.length - 1] = mergeChange(last, change);
          else this.queued.push(change);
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
        return valid(value, !this.id) ? { data: value } : { error: "response" };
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
          if (ack && this.queued.length) {
            data = outcome.data;
            change = this.queued.shift();
            continue;
          }
          error = outcome.error ?? (ack ? void 0 : "unconfirmed");
          if (error === "locked" && change.preset !== void 0) {
            const first = this.queued[0];
            const { preset: _locked, ...remaining } = first && !independent(first) ? mergeChange(change, this.queued.shift()) : change;
            if (Object.keys(remaining).length) this.queued.unshift(remaining);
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
        const fresh = read.data && (!data || (read.data.library?.revision ?? 0) >= (data.library?.revision ?? 0) && (read.data.revision > data.revision || read.data.revision === data.revision && read.data.profileId === data.profileId && data.templateOverride === read.data.templateOverride && matchesConfig(data, read.data))) ? read.data : void 0;
        if (change && data) {
          const verified = fresh && confirms(data, change, fresh, !this.id);
          if (verified && (error === "retry" || error === "response" || error === "unconfirmed")) error = void 0;
          if (!verified) error ??= read.error ?? (fresh && fresh.revision > data.revision + 1 ? "stale" : "unconfirmed");
        } else if (!fresh) error = read.error ?? "stale";
        data = fresh ?? data;
        if (error || !this.queued.length) {
          this.queued.length = 0;
          this.set({ data, busy: false, ...error ? { error } : {} });
          return;
        }
        change = this.queued.shift();
      }
    }
  };

  // src/client/style.ts
  var css5 = [
    ".nexus-preset,.nexus-action,.nexus-item{box-sizing:border-box;appearance:none;-webkit-appearance:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer;border:0;background:transparent;border-radius:7px;font:inherit;color:var(--dsw-alias-label-primary)}",
    ".nexus-preset,.nexus-action{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:0;max-width:min(100%,220px);min-height:28px;padding:0 8px;font-size:13px;font-weight:500;line-height:20px;white-space:nowrap}",
    ".nexus-header-group{display:inline-flex;align-items:center;min-width:0;max-width:100%;color:var(--dsw-alias-label-primary);-webkit-app-region:no-drag}",
    ".nexus-header-group .nexus-preset{padding:0 5px;max-width:min(27vw,160px);font-weight:400}@media(max-width:560px){.nexus-header-group .nexus-preset{max-width:22vw}}",
    ".nexus-action.nexus-icon{flex:none;height:28px;width:28px;padding:0;color:var(--dsw-alias-label-secondary)}",
    ".nexus-preset svg,.nexus-action svg{flex:none}.nexus-preset-chevron{color:var(--dsw-alias-label-caption)}",
    ".nexus-gear{position:relative}.nexus-tip{position:absolute;top:calc(100% + 5px);right:0;z-index:1100;pointer-events:none;visibility:hidden;opacity:0;font-size:12px;line-height:18px;padding:4px 8px;border-radius:7px;background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label)}",
    ".nexus-gear:focus-visible .nexus-tip{visibility:visible;opacity:1}@media(hover:hover){.nexus-gear:hover .nexus-tip{visibility:visible;opacity:1;transition:opacity .1s .45s,visibility 0s .45s}}",
    ".nexus-preset[aria-disabled=true],.nexus-item:disabled,.nexus-action:disabled,.nexus-action[aria-disabled=true]{opacity:.56;cursor:default}",
    ".nexus-preset[aria-expanded=true],.nexus-action[aria-expanded=true],.nexus-menu .nexus-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}",
    ".nexus-preset-check{flex:none;color:var(--dsw-alias-label-primary)}",
    ".nexus-preset:focus-visible,.nexus-action:focus-visible,.nexus-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}",
    ".nexus-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
    ".nexus-sr-only{position:absolute;overflow:hidden;clip-path:inset(50%);width:1px;height:1px;white-space:nowrap}",
    ".nexus-status{display:flex;align-items:center;flex-wrap:wrap;min-width:0;max-width:100%;gap:4px 6px}",
    ".nexus-tag{display:inline-flex;align-items:center;gap:5px;box-sizing:border-box;max-width:100%;border-radius:6px;padding:1px 6px;font-size:11px;font-weight:500;line-height:16px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-module-platform);overflow-wrap:anywhere;white-space:normal}",
    ".nexus-tag:is([data-tone=default],[data-tone=info]){--nx-dot:var(--dsw-alias-state-business-primary)}.nexus-tag:is([data-tone=locked],[data-tone=warning]){--nx-dot:var(--dsw-alias-state-warn-primary)}.nexus-tag[data-tone=danger]{--nx-dot:var(--dsw-alias-state-error-primary)}.nexus-tag[data-tone=success]{--nx-dot:var(--dsw-alias-state-success-primary)}",
    ".nexus-tag[data-tone]:not([data-tone=neutral]){background:color-mix(in srgb,var(--nx-dot) 10%,transparent);color:var(--dsw-alias-label-primary)}.nexus-tag[data-tone]:not([data-tone=neutral])::before{content:'';width:6px;height:6px;flex:none;border-radius:50%;background:var(--nx-dot)}",
    ".nexus-menu{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;margin:0;padding:4px;overflow-y:auto;overscroll-behavior:contain;isolation:isolate;white-space:normal;font:inherit;font-size:13px;font-weight:400;line-height:20px;text-align:start;border:0;border-radius:14px;background:var(--dsw-alias-bg-layer-2);box-shadow:0 0 0 1px var(--dsw-alias-border-l1),0 10px 36px color-mix(in srgb,var(--dsw-alias-bg-mask-1) 57%,transparent);-webkit-touch-callout:none}",
    ".nexus-menu{--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}",
    ".nexus-item{display:flex;width:100%;align-items:center;text-align:start;gap:8px;padding:6px 9px;min-height:32px}",
    ".nexus-menu .nexus-item{gap:6px;padding:6px 8px;min-height:34px;border-radius:9px}",
    ".nexus-preset-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".nexus-preset-copy{display:flex;flex-direction:column;gap:2px;max-width:280px}",
    ".nexus-preset-name{font-size:13px;line-height:20px;min-width:0;max-width:100%;white-space:nowrap;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis}",
    ".nexus-preset-description{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption);white-space:normal;overflow-wrap:anywhere}",
    ".nexus-menu .nexus-item:focus-visible{outline:none}",
    "@media(hover:hover){.nexus-preset:hover:not([aria-disabled=true]),.nexus-action:hover:not(:disabled):not([aria-disabled=true]),.nexus-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-config{box-sizing:border-box;min-width:0;width:100%;padding:0 0 12px;outline:none;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:start;scroll-margin-block-start:calc(20px + var(--dsh-frame-top-clearance,0px))}",
    ".nexus-config-heading,.nexus-locked{display:flex;align-items:center;gap:6px;min-width:0}",
    ".nexus-config-heading{margin-bottom:8px;min-height:32px;font-weight:600}",
    ".nexus-config h3,.nexus-config h4{margin:0;font-size:13px;font-weight:600;line-height:20px}.nexus-config h3{margin-inline-end:auto}.nexus-config h4{margin:0}",
    ".nexus-config .nexus-action{font-size:12px;line-height:18px}.nexus-config .nexus-new{box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsw-alias-border-l3);padding:0 10px}",
    ".nexus-locked{color:var(--dsw-alias-label-secondary);padding-inline-end:8px}.nexus-caption{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);white-space:nowrap;max-width:100%;flex:none}",
    ".nexus-config-form,.nexus-config-form label{display:flex;flex-direction:column;min-width:0;gap:8px;margin:0}.nexus-confirm{overflow-wrap:anywhere;line-height:22px;font-size:14px}.nexus-confirm+.nexus-field-error{margin-top:8px}",
    ".nexus-config-form label input,.nexus-limit-field{box-sizing:border-box;min-width:0;width:100%;color:inherit;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l4);border-radius:9px}",
    ".nexus-config-form input{box-sizing:border-box;appearance:none;font:inherit;color:inherit;min-height:36px;outline:none;min-width:0;padding:0 10px;user-select:text;-webkit-user-select:text}",
    ".nexus-config-form label input:focus,.nexus-limit-field:focus-within{border-color:var(--dsw-alias-state-business-primary)}.nexus-config-form label input[aria-invalid=true],.nexus-limit-field:has([aria-invalid=true]){border-color:var(--dsw-alias-state-error-primary)}.nexus-field-error{font-size:12px;overflow-wrap:anywhere}",
    ".nexus-action.nexus-save{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}.nexus-action.nexus-save:hover:not(:disabled):not([aria-disabled=true]){background:var(--dsw-alias-button-primary-hover)}",
    ".nexus-action.nexus-danger,.nexus-field-error{color:var(--dsw-alias-state-error-primary)}.nexus-action.nexus-danger:hover:not(:disabled):not([aria-disabled=true]){background:var(--dsw-alias-interactive-bg-hover-danger)}",
    ".nexus-model-error{display:flex;align-items:flex-start;justify-content:space-between;gap:6px;margin-bottom:3px;padding:6px 7px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}",
    ".nexus-model-error button{flex:none;padding:0;border:none;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}",
    ".nexus-model-toast{position:fixed;top:40px;left:50%;z-index:1100;pointer-events:none;display:flex;align-items:center;gap:10px;width:max-content;max-width:min(640px,calc(100vw - 48px));padding:12px 16px;border-radius:14px;background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);font-size:14px;line-height:22px;box-shadow:0 0 0 1px var(--dsw-alias-border-l1),0 10px 36px color-mix(in srgb,var(--dsw-alias-bg-mask-1) 57%,transparent);transform:translateX(-50%);animation:nexus-toast-fade 1s ease 3s forwards}",
    "@keyframes nexus-toast-fade{to{opacity:0;visibility:hidden}}",
    ".nexus-model-loader{flex:none;box-sizing:border-box;width:14px;height:14px;border-radius:50%;color:var(--dsw-alias-label-tertiary);border:1.2px solid color-mix(in srgb,currentColor 20%,transparent);border-top-color:currentColor;animation:nexus-spin 1s linear infinite}",
    "@keyframes nexus-spin{to{transform:rotate(1turn)}}",
    "@media(prefers-reduced-motion:reduce){.nexus-model-loader{animation:none}}",
    // Dispatch canvas
    ".nexus-config{max-width:860px;margin-inline:auto}.nexus-config,.nexus-dialog{--nx-line:var(--dsw-alias-border-l3);--nx-paper:var(--dsw-alias-bg-layer-1);--nx-accent:var(--dsw-alias-state-business-primary);--nx-tint:color-mix(in srgb,var(--nx-accent) 8%,var(--nx-paper))}",
    ".nexus-catalog{container-type:inline-size}",
    ".nexus-profile,.nexus-canvas-head,.nexus-strategy,.nexus-mode,.nexus-node,.nexus-node-title,.nexus-limit-field{display:flex;align-items:center;gap:10px;min-width:0}",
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
    ".nexus-lead{position:relative;flex:0 0 clamp(116px,22cqi,168px);display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;gap:4px;text-align:center;padding:17px 8px;overflow-wrap:anywhere}",
    ".nexus-lead svg{color:var(--nx-accent);margin-bottom:4px}.nexus-lead strong,.nexus-node-title strong{font-size:14px;font-weight:600}",
    ".nexus-usage{display:flex;align-items:stretch;justify-content:center;gap:6px;flex-wrap:wrap;max-width:100%;min-width:0;margin:6px 0 0;padding:0}",
    ".nexus-usage>div{display:flex;flex-direction:column;min-width:0;padding:4px 6px;border-radius:9px;background:var(--dsw-alias-bg-module-platform)}.nexus-usage dt{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}.nexus-usage dd{order:-1;margin:0;font-size:20px;line-height:24px;font-variant-numeric:tabular-nums;font-weight:600}",
    ".nexus-balance dd{color:var(--nx-accent)}.nexus-balance[data-empty=true] dd{color:var(--dsw-alias-state-warn-primary)}",
    ".nexus-lead:after{content:'';position:absolute;left:100%;top:50%;width:calc(var(--nx-arm) + 1px);height:1.5px;background:var(--nx-accent)}",
    ".nexus-tree{flex:1;min-width:0;padding-inline-start:calc(var(--nx-arm) * 2)}.nexus-branch{position:relative;padding-block:6px}",
    ".nexus-branch:before,.nexus-branch:after{content:'';box-sizing:border-box;position:absolute;inset-inline-start:calc(-1 * var(--nx-arm));width:var(--nx-arm);height:calc(50% + 1px);border-inline-start:1.5px solid var(--dsw-alias-border-l4)}",
    ".nexus-branch:before{top:0;border-bottom:1.5px solid var(--dsw-alias-border-l4)}.nexus-branch:after{bottom:0}.nexus-branch:last-child:before{border-end-start-radius:13px}.nexus-branch:last-child:after,.nexus-branch:first-child:before{display:none}",
    ".nexus-branch:first-child:after{border-top:1.5px solid var(--nx-accent);border-inline-start-color:var(--nx-accent);border-start-start-radius:13px}",
    ".nexus-node{width:100%;text-align:start;color:inherit;font:inherit;padding:15px;gap:12px;appearance:none;overflow-wrap:anywhere}",
    "button.nexus-node{cursor:pointer;touch-action:manipulation}.nexus-node[data-primary=true]{background:linear-gradient(110deg,var(--nx-tint),var(--nx-paper));border-color:color-mix(in srgb,var(--nx-accent) 35%,var(--nx-paper))}",
    ".nexus-node svg{color:var(--dsw-alias-label-secondary);flex:none}.nexus-node-copy{flex:1}.nexus-node-copy>*{max-width:100%}.nexus-node-title{flex-wrap:wrap;gap:3px 8px}",
    ".nexus-monogram{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:10px;font-size:16px;font-weight:650;background:color-mix(in srgb,currentColor 11%,var(--nx-paper))}",
    ".nexus-scenario-preview{color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;line-height:18px}",
    ".nexus-map .nexus-add{max-width:none;width:100%;border-style:dashed;border-color:var(--dsw-alias-border-l4);box-shadow:none;padding:12px;color:var(--nx-accent);font-size:13px}",
    "button.nexus-node:focus-visible{outline:2px solid var(--nx-accent);outline-offset:2px}@media(hover:hover){button.nexus-node:hover,.nexus-map .nexus-add:hover:not([aria-disabled=true]){border-color:var(--nx-accent);background:var(--nx-tint)}}",
    ".nexus-action.nexus-limit-trigger{margin-top:14px;min-height:34px;max-width:100%;white-space:normal;gap:9px;padding:5px 10px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-module-platform);border-radius:9px}.nexus-limit-trigger strong{font-size:14px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",
    ".nexus-limit-field{gap:0;padding-inline-end:3px}.nexus-limit-field input{flex:1;font-variant-numeric:tabular-nums;border:0;background:none}.nexus-limit .nexus-caption{white-space:normal}",
    "@container (max-width:540px){.nexus-map{--nx-arm:18px;flex-direction:column;align-items:stretch;padding:16px}.nexus-lead{display:flex;flex:auto;padding:10px 12px;gap:7px;flex-wrap:wrap;align-items:center;justify-content:center;align-self:flex-start}.nexus-lead svg{width:22px;height:22px;margin:0}.nexus-lead:after{height:13px;width:1.5px;left:var(--nx-arm);top:100%}.nexus-tree{padding-block-start:12px}.nexus-branch:first-child:before{display:block;border-color:var(--nx-accent)}.nexus-branch:first-child:after{border-top:0;border-start-start-radius:0;border-color:var(--dsw-alias-border-l4)}.nexus-node{padding:12px;gap:8px}.nexus-strategy{width:100%}.nexus-strategy .nexus-action{flex:1 1 auto;min-height:34px}.nexus-usage{margin:0}.nexus-usage dd{font-size:18px;line-height:22px}}",
    "@container (max-width:350px){.nexus-map{--nx-arm:12px;padding:10px}.nexus-monogram{display:none}.nexus-node{padding:10px}.nexus-node-title strong{font-size:13px}}",
    // Dialog content stays in the native top layer without leaving the settings slot.
    ".nexus-dialog{position:fixed;inset:0;padding:0;margin:auto;box-sizing:border-box;width:416px;max-width:calc(100vw - 48px);max-height:none;border:0;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:400;line-height:20px;text-align:start;white-space:normal;overflow-wrap:anywhere;letter-spacing:normal;border-radius:18px;box-shadow:0 0 0 1px var(--dsw-alias-border-l1),0 10px 36px color-mix(in srgb,var(--dsw-alias-bg-mask-1) 57%,transparent);overflow:hidden;overscroll-behavior:contain;-webkit-app-region:no-drag}",
    ".nexus-dialog:focus{outline:none}.nexus-dialog[data-wide=true]{width:860px}.nexus-dialog::backdrop{background:var(--dsw-alias-bg-mask-1)}",
    ".nexus-dialog-panel{display:flex;flex-direction:column;box-sizing:border-box;min-height:0;max-height:calc(100dvh - 2 * max(24px,var(--dsh-frame-overlay-top,0px)));padding:20px 24px 24px;gap:16px;overflow:auto;overscroll-behavior:contain}",
    ".nexus-dialog-heading,.nexus-dialog-actions,.nexus-search,.nexus-browser,.nexus-option{display:flex;align-items:center;gap:8px;min-width:0}",
    ".nexus-dialog-heading{flex:none}.nexus-dialog-heading h2{margin:0;margin-inline-end:auto;min-width:0;font-size:16px;font-weight:550;line-height:24px;color:var(--dsw-alias-label-primary)}",
    ".nexus-dialog-body{min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;padding:2px;margin:-2px}",
    "@media(max-height:440px){.nexus-dialog .nexus-dialog-body{flex:none;overflow:visible}.nexus-dialog .nexus-dialog-panel{gap:12px;padding-block:12px}}",
    ".nexus-dialog-actions{justify-content:flex-end;flex-wrap:wrap;flex:none}.nexus-dialog-actions .nexus-action{padding:6px 12px;white-space:normal;max-width:100%;overflow-wrap:anywhere;min-height:32px}.nexus-dialog .nexus-action{font-size:13px;line-height:20px}",
    ".nexus-dialog.nexus-model-dialog[data-wide=true]{width:650px}.nexus-model-dialog .nexus-dialog-body{display:flex;flex-direction:column;gap:12px}.nexus-model-dialog .nexus-dialog-actions{border-top:1px solid var(--nx-line);padding-top:12px}.nexus-model-dialog .nexus-dialog-actions>:first-child{margin-inline-end:auto}",
    ".nexus-selected-count{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px}.nexus-selected-count strong{font-variant-numeric:tabular-nums;font-size:18px;color:var(--dsw-alias-label-primary)}",
    ".nexus-search{flex:none}.nexus-search,.nexus-scenario textarea{border:1px solid var(--dsw-alias-border-l4);border-radius:10px;background:var(--nx-paper);padding:0 10px}.nexus-search:focus-within,.nexus-scenario textarea:focus{border-color:var(--nx-accent)}",
    ".nexus-search input,.nexus-scenario textarea{box-sizing:border-box;min-width:0;width:100%;font:inherit;color:inherit;outline:none;user-select:text;-webkit-user-select:text;appearance:none}.nexus-search input{background:none;padding:8px 0;border:0}",
    ".nexus-browser{align-items:stretch;height:min(380px,48dvh);min-height:112px;overflow:hidden}.nexus-providers,.nexus-options,.nexus-editor{overflow:auto;overscroll-behavior:contain;min-width:0}.nexus-providers{width:29%;flex:none;display:flex;flex-direction:column;gap:3px;padding-inline-end:8px;border-inline-end:1px solid var(--nx-line)}",
    ".nexus-providers .nexus-action{justify-content:flex-start;min-height:36px;flex:none;width:100%}.nexus-model-dialog .nexus-action[aria-pressed=true],.nexus-option[aria-selected=true]{background:var(--nx-tint);color:var(--nx-accent)}",
    ".nexus-options{flex:1;scroll-padding-top:28px}.nexus-group-heading{position:sticky;top:0;padding:4px 8px;color:var(--dsw-alias-label-secondary);font-size:12px;background:var(--dsw-alias-bg-layer-2);overflow-wrap:anywhere;z-index:1}",
    ".nexus-option-copy{display:flex;flex-direction:column;min-width:0;gap:4px}",
    ".nexus-option{font:inherit;color:inherit;border:0;background:none;width:100%;padding:10px 9px;cursor:pointer;text-align:start;border-radius:9px}.nexus-pick{display:flex;margin-inline-start:auto;flex:none}.nexus-option[aria-disabled=true]{opacity:.62;cursor:default}.nexus-option:focus-visible,.nexus-dialog-panel:has(.nexus-search input:focus) .nexus-option[data-highlighted=true]{outline:1.5px solid var(--nx-accent);outline-offset:-2px}@media(hover:hover){.nexus-option:hover:not([aria-disabled=true]){background:var(--dsw-alias-interactive-bg-hover)}}",
    ".nexus-editor{padding:4px 1px;overflow-wrap:anywhere}.nexus-editor .nexus-caption{white-space:normal}.nexus-editor strong{font-size:15px}.nexus-effort{border:none;padding:0;margin:18px 0 0;display:flex;gap:6px;flex-wrap:wrap;min-width:0}.nexus-effort legend{padding:0 0 7px}.nexus-effort .nexus-action,.nexus-make-primary{border:1px solid var(--nx-line);white-space:normal;max-width:100%}.nexus-scenario{display:block;margin:18px 0 12px}.nexus-scenario textarea{display:block;max-height:30dvh;resize:vertical;padding:9px;margin-top:7px}",
    "@media(max-width:560px){.nexus-dialog{max-width:calc(100vw - 24px);border-radius:15px}.nexus-dialog-panel{padding:16px;gap:14px;max-height:calc(100dvh - 2 * max(12px,var(--dsh-frame-overlay-top,0px)))}.nexus-browser{flex-direction:column;height:52dvh}.nexus-providers{flex-direction:row;width:100%;padding:0;border:0}.nexus-providers .nexus-action{width:auto}.nexus-dialog-actions .nexus-action{padding:6px 8px}}",
    "@media(pointer:coarse){.nexus-action,.nexus-preset,.nexus-menu .nexus-item,.nexus-dialog .nexus-action,.nexus-action.nexus-limit-trigger{min-height:40px}.nexus-action.nexus-icon{width:40px;height:40px}.nexus-search input,.nexus-scenario textarea,.nexus-config-form input{font-size:16px}.nexus-option,.nexus-dialog-actions .nexus-action,.nexus-config-form input{min-height:44px}}"
  ].join("");

  // src/client/live-store.ts
  var initial = {};
  var string = (v) => typeof v === "string";
  function valid2(value) {
    if (!record(value) || !string(value.revision) || value.decision !== void 0 && !isDecision(value.decision)) return false;
    const data = value.activity;
    if (!record(data) || !isTelemetry(data)) return false;
    return Array.isArray(data.workers) && data.workers.every((w) => record(w) && string(w.id) && string(w.name) && string(w.label) && Number.isFinite(w.startedAt) && (w.endedAt === void 0 || Number.isFinite(w.endedAt)) && ["running", "completed", "aborted", "error", "max-tokens", "refusal"].some((s) => s === w.status)) && Array.isArray(data.files) && data.files.every((f) => record(f) && string(f.agentId) && string(f.path) && typeof f.created === "boolean" && (f.kind === "source" || f.kind === "test" || f.kind === "other")) && Array.isArray(data.events) && data.events.every((e) => record(e) && phases.some((p) => p === e.phase) && string(e.agentId) && string(e.tool) && string(e.label) && Number.isFinite(e.start) && (e.end === void 0 || Number.isFinite(e.end)));
  }
  function createLiveStore(send, supportsCards) {
    const active = /* @__PURE__ */ new Map();
    const url = (id2) => path + "?view=live&sessionId=" + encodeURIComponent(id2);
    function create(id2) {
      let value = initial;
      let timer;
      let controller;
      const listeners = /* @__PURE__ */ new Set();
      function set(next) {
        value = next;
        listeners.forEach((fn) => fn());
      }
      function stop() {
        clearTimeout(timer);
        controller?.abort();
      }
      async function read(force = false) {
        stop();
        controller = new AbortController();
        const { signal } = controller;
        try {
          const since = !force && value.update ? "&since=" + encodeURIComponent(value.update.revision) : "";
          const response = await send(url(id2) + since + (supportsCards() ? "&cards=1" : ""), {
            method: "GET",
            cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(2e4)])
          });
          if (!response.ok) throw new Error();
          if (response.status !== 204) {
            const update = await response.json();
            if (!valid2(update)) throw new Error();
            if (!signal.aborted) set({ update });
          } else if (!signal.aborted && value.error) set({ update: value.update });
        } catch {
          if (!signal.aborted && !value.error) set({ ...value, error: true });
        }
        if (!signal.aborted) timer = setTimeout(() => void read(), value.error ? 3e3 : 120);
      }
      return {
        snapshot: () => value,
        stop,
        refresh: () => void read(true),
        subscribe(fn) {
          listeners.add(fn);
          if (listeners.size === 1) void read();
          return () => {
            listeners.delete(fn);
            if (!listeners.size) {
              stop();
              active.delete(id2);
            }
          };
        }
      };
    }
    return {
      source(id2) {
        return {
          snapshot: () => active.get(id2)?.snapshot() ?? initial,
          subscribe(fn) {
            const source = active.get(id2) ?? create(id2);
            active.set(id2, source);
            return source.subscribe(fn);
          }
        };
      },
      async answer(id2, input) {
        const response = await send(url(id2), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(15e3)
        });
        active.get(id2)?.refresh();
        if (!response.ok) throw new Error(response.status === 409 ? "stale" : "retry");
      },
      refresh() {
        active.forEach((source) => source.refresh());
      },
      dispose() {
        active.forEach((source) => source.stop());
        active.clear();
      }
    };
  }

  // src/client/surfaces.ts
  var boardKind = "nexusboard";
  var boardKey = "dsh-nexus/board";
  var cardKey = "nexus-delivery";
  function readCard(_, { event }) {
    return { turn: event.data.turn, card: cardFromMeta(event.data.meta) };
  }
  var cardDefinition = {
    kind: cardKey,
    match({ type, data }) {
      if (type !== "tool/result" || data.message?.isError || !record(data.meta) || data.meta.nexusDelivery !== 1 || !data.meta.terminal) return null;
      return { id: String(data.turn), role: "start" };
    },
    start: readCard,
    update: readCard,
    buildLocationData({ state }, scope) {
      return scope === "turn" && state?.card ? { kind: "turn", turn: state.turn, key: cardKey, value: state.card } : null;
    }
  };
  var noteKey = "nexus-delivery-note";
  function deliveryText({ data }) {
    return data.message?.content?.flatMap((b) => record(b) && b.type === "text" && typeof b.text === "string" ? [b.text] : []).join("\n").trim() ?? "";
  }
  var noteDefinition = {
    kind: noteKey,
    target: "chat",
    match(event) {
      if (event.type !== "assistant/message" || event.surfaceOp !== "append" || event.data.interrupted) return null;
      const blocks = event.data.message?.content;
      if (!Array.isArray(blocks) || blocks.length < 2) return null;
      let deliver = false;
      for (const b of blocks) {
        if (!record(b)) return null;
        if (b.type === "text" && typeof b.text === "string") continue;
        if (deliver || b.type !== "tool-call" || b.name !== "nexus_deliver") return null;
        deliver = true;
      }
      return deliver && deliveryText(event) ? { id: String(event.data.turn), role: "start", exclusive: true } : null;
    },
    start(_, { event }) {
      return { turn: event.data.turn, text: deliveryText(event) };
    },
    update({ state }, { event }) {
      return { turn: state.turn, text: state.text + "\n\n" + deliveryText(event) };
    },
    buildLocationData({ state }, scope) {
      return scope === "turn" && state ? { kind: "turn", turn: state.turn, key: noteKey, value: state.text } : null;
    },
    buildViewNode: () => null
  };
  function fileAddress(sessionId, file, hostId) {
    const path2 = file.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
    const encode = (part) => encodeURIComponent(part).replace(/%3A/gi, ":");
    const query = hostId ? "?host=" + encodeURIComponent(hostId) : "";
    return "dsh-resource://file/session/" + encode(sessionId) + "/" + path2.split("/").map(encode).join("/") + query;
  }
  function createSurfaces(React, ctx, locale2, fallbackPortal) {
    const h = React.createElement;
    const { Board, Trigger, Anchor } = createBoard(React);
    const Decision = createDecision(React), Card = createCard(React), Modal = createModal(React);
    let sidebar, workspace;
    let cards = false;
    const feed = createLiveStore(settingsTransport(window), () => cards);
    ctx.effect(() => () => feed.dispose());
    ctx.on("connection/reset", () => feed.refresh());
    function Live({ sessionId, hostId, t, seat, Portal }) {
      const source = React.useMemo(() => feed.source(sessionId), [sessionId]);
      const { update, error } = React.useSyncExternalStore(source.subscribe, source.snapshot);
      const [modal, setModal] = React.useState(false);
      const [notice, setNotice] = React.useState();
      React.useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(void 0), 4e3);
        return () => clearTimeout(timer);
      }, [notice]);
      if (!update) return seat === "dock" ? null : error ? h("span", { role: "alert", className: "nexus-field-error" }, t("liveError")) : h("span", { className: "nexus-model-loader", role: "status", "aria-label": t("loading") });
      const { activity, decision } = update;
      const props = {
        activity,
        t,
        open() {
          if (sidebar && window.matchMedia("(min-width: 900px)").matches) {
            try {
              if (sidebar.openTabIn(sessionId, boardKind)) return;
            } catch {
            }
          }
          setModal(true);
        },
        async stop(id2) {
          const result = await ctx.remote.subagents.interruptByUser(id2);
          if (!result.ok || !result.value.accepted) throw new Error("Not accepted");
        },
        visit(id2) {
          try {
            if (!workspace) throw new Error();
            workspace.openSession({ parentSessionId: sessionId, childSessionId: id2, mode: "continuable" });
            setModal(false);
          } catch {
            setNotice("visitError");
          }
        },
        openFile(file, line2) {
          try {
            if (!sidebar) throw new Error();
            sidebar.openResource(fileAddress(sessionId, file, hostId), line2 ? { params: { line: line2 } } : void 0);
            setModal(false);
          } catch {
            setNotice("fileError");
          }
        }
      };
      const content = () => h(React.Fragment, null, (error || notice) && h(
        "div",
        { role: "alert", className: "nexus-field-error" },
        t(notice ?? "liveError")
      ), h(Board, props));
      if (seat === "panel") return h("div", { className: "nexus-board-pane" }, content());
      return h(
        React.Fragment,
        null,
        seat === "trigger" ? h(Trigger, props) : h(Anchor, props),
        seat === "dock" && decision && h(Decision, { t, decision, Portal, answer: (input) => feed.answer(sessionId, input) }),
        modal && h(Portal, null, h(Modal, {
          wide: true,
          title: t("boardTitle"),
          closeLabel: t("close"),
          onClose: () => setModal(false)
        }, content()))
      );
    }
    function registerSeat(name, seat, key) {
      return ctx.slots.register({ name, locale: locale2, id: key ? void 0 : boardKey, key }, function Seat(props) {
        const { sessionId, t } = props;
        const selected = props.useProjection("agentPreset");
        const hostId = props.useProjection("workingDirectoryHost")?.id;
        const session = props.useSessions((state) => state.byId[sessionId]);
        const Portal = props.useDocumentPortal?.() ?? fallbackPortal;
        if (session?.origin === "subagent" || (selected ?? session?.projectionValues?.agentPreset) !== presetId) return null;
        return h(Live, { key: sessionId, sessionId, hostId, seat, t, Portal });
      });
    }
    const dock = "conversation.input.dock", tab = "sidebar.right.pane.tab";
    ctx.slots.inject(dock, () => registerSeat(dock, "dock"));
    ctx.inject(["uiWorkspace"], (scope) => scope.effect(() => {
      workspace = scope.uiWorkspace;
      return () => {
        workspace = void 0;
      };
    }));
    ctx.inject(["sidebarRight", "sidebarRightTabs"], (scope) => {
      const t = scope.locale.bind(locale2);
      scope.effect(() => scope.sidebarRightTabs.register({ id: boardKey, kind: boardKind, title: () => t("boardTitle") }));
      scope.slots.inject(tab, () => {
        const off = registerSeat(tab, "panel", boardKey);
        sidebar = scope.sidebarRight;
        return () => {
          sidebar = void 0;
          off();
        };
      });
    });
    ctx.inject(["uiConversation"], (scope) => {
      const name = "conversation.chat.turnTail";
      scope.slots.inject(name, () => {
        const release = scope.uiConversation.events.register(cardDefinition);
        const releaseNote = scope.uiConversation.events.register(noteDefinition);
        const off = scope.slots.register({ name, id: cardKey, locale: locale2 }, function Delivery({ t, turn, openFile }) {
          const card = turn.data.get(cardKey);
          const note = turn.data.get(noteKey);
          const extra = typeof note === "string" ? note : void 0;
          if (!isCard(card)) return extra ? h("div", { className: "nexus-reply-intro" }, extra) : null;
          return h(Card, { card, t, extra, openFile: (file, line2) => openFile(file, line2 ? { line: line2 } : void 0) });
        });
        cards = true;
        feed.refresh();
        return () => {
          cards = false;
          off();
          releaseNote();
          release();
        };
      });
    });
    const tool = "tool.call.toolview";
    for (const key of ["nexus_decide", "nexus_deliver"]) {
      ctx.slots.inject(tool, () => ctx.slots.register(
        { name: tool, key, locale: locale2 },
        function Tool({ block, t }) {
          return block.isError ? h("span", { className: "nexus-field-error" }, t("invalid")) : null;
        }
      ));
    }
    return function BoardEntry(props) {
      return h(Live, { ...props, seat: "trigger" });
    };
  }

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
        ctx.effect(() => ctx.locale.register(locale, { zh: zh6, en: en6 }));
        ctx.effect(() => {
          if (typeof document === "undefined" || !document.head) return () => {
          };
          const style = document.createElement("style");
          style.dataset.nexusStyle = "true";
          style.textContent = [
            css5,
            css,
            css3,
            css4,
            css2,
            ".nexus-board-pane{box-sizing:border-box;min-width:0;height:100%;overflow:auto;overscroll-behavior:contain;padding:14px;color:var(--dsw-alias-label-primary)}"
          ].join("\n");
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
        function getStore(id2) {
          const current = stores.get(id2);
          if (current) {
            stores.delete(id2);
            stores.set(id2, current);
            return current;
          }
          const store = new SessionSettings(id2, settingsTransport(window));
          stores.set(id2, store);
          if (stores.size > maxCachedStores) {
            for (const [oldId, oldStore] of stores) {
              if (oldId !== id2 && oldStore.subscribers === 0 && !oldStore.snapshot().busy) {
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
        const BoardEntry = createSurfaces(React, ctx, locale, LegacyPortal);
        let modernCatalog;
        const catalog = modelCatalog(() => modernCatalog ? modernCatalog() : ctx.remote.session.modelCatalog());
        ctx.inject(["remote:models"], (modern) => {
          modern.effect(() => {
            modernCatalog = () => modern.remote.models.catalog();
            catalog.refresh();
            return () => {
              modernCatalog = void 0;
              catalog.refresh(true);
            };
          });
        });
        const { TemplateBar, TemplateSettings } = createEditor(React);
        const { Bar, Settings } = createSettings(
          React,
          catalog.directory,
          presetLocale,
          (text2) => ctx.locale.resolveText(text2),
          ctx.locale.bind("model")
        );
        const events = ["llm/adapters-updated", "llm/models-updated", "credentials/record-updated", "credentials/reference-updated"];
        for (const event of events) ctx.effect(() => ctx.remote.$on(event, () => catalog.refresh()));
        ctx.effect(() => ctx.remote.$on("settings/document-updated", (namespace) => {
          catalog.refresh();
          if (namespace === "subagent-model-selection-settings") refresh();
        }));
        ctx.on("connection/reset", () => {
          catalog.refresh(true);
          refresh();
        });
        let navigate;
        const listeners = /* @__PURE__ */ new Set();
        const subscribe = (fn) => {
          listeners.add(fn);
          return () => {
            listeners.delete(fn);
          };
        };
        ctx.inject(["pluginNavigation", "layout"], (scope) => {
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
            const store = getStore(session ?? "");
            return h(Settings, { store, t, back: session ? back : void 0 }, h(TemplateSettings, { key: store.id, store, t }));
          }
          const config = "plugins.bundle.config";
          scope.slots.inject(config, () => scope.slots.register({ name: config, key: bundle, locale }, Configuration));
          scope.effect(() => {
            navigate = (sessionId) => {
              origin = sessionId;
              scope.pluginNavigation.openBundle(bundle);
            };
            listeners.forEach((fn) => fn());
            return () => {
              navigate = void 0;
              listeners.forEach((fn) => fn());
            };
          });
        });
        function toolbar(header2) {
          return function NexusBar(props) {
            const { sessionId, t } = props;
            const selected = props.useProjection("agentPreset");
            const selectable = props.useProjection("agentPresetSelectable");
            const hostId = props.useProjection("workingDirectoryHost")?.id;
            const open = React.useSyncExternalStore(subscribe, () => navigate);
            const session = props.useSessions((s) => s.byId[sessionId]);
            const started = selectable == null ? session?.blank === false : selectable === false || selectable === "started";
            const inHeader = session?.blank === false || started;
            const Portal = props.useDocumentPortal?.() ?? LegacyPortal;
            if (session?.origin === "subagent" || (selected ?? session?.projectionValues?.agentPreset) !== presetId || header2 !== inHeader) return null;
            const store = getStore(sessionId);
            return h(
              Bar,
              { key: sessionId, t, started, store, Portal, open: open && (() => open(sessionId)) },
              h(TemplateBar, { store, t, Portal }),
              h(BoardEntry, { sessionId, hostId, t, Portal })
            );
          };
        }
        const hero = "conversation.hero.options", header = "conversation.session.header.utilities";
        ctx.slots.inject(hero, () => ctx.slots.register({ name: hero, id: "nexus-profiles", locale, order: -100 }, toolbar(false)));
        ctx.slots.inject(header, () => ctx.slots.register({ name: header, id: "nexus-header", locale, order: -50 }, toolbar(true)));
      } };
    }
  });
})();
//# sourceMappingURL=client.js.map
