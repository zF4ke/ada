// src/discord/desktop/settings.tsx
import { useCallback, useEffect as useEffect2, useId as useId2, useRef as useRef2, useState as useState2 } from "react";

// ../ada/apps/desktop/src/renderer/design-system/dialog.tsx
import { useEffect, useId, useRef, useState } from "react";

// ../ada/apps/desktop/src/renderer/design-system/components.tsx
import { jsx, jsxs } from "react/jsx-runtime";
var paths = {
  puzzle: "M4 8h4a3 3 0 1 1 5 0h7v5a3 3 0 1 0 0 5v3h-7a3 3 0 1 0-5 0H4v-7a3 3 0 1 0 0-5V8Z",
  palette: "M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2A4 4 0 0 0 21 11a9 9 0 0 0-9-8ZM7 10h.01M10 6h.01M15 6h.01M17 10h.01",
  "git-branch": "M6 6v12M6 12h7a5 5 0 0 0 5-5V6M8 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 20a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  keyboard: "M3 5h18v14H3zM6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 11h.01M10 11h.01M14 11h.01M18 11h.01M7 15h10",
  archive: "M4 9h16v11H4V9ZM3 4h18v5H3V4ZM9 13h6",
  terminal: "m4 6 6 6-6 6M13 18h7",
  edit: "m14 4 6 6M4 20l5-1L21 7l-4-4L5 15l-1 5Z",
  search: "M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15ZM16 16l5 5",
  server: "M4 3h16v7H4zM4 14h16v7H4zM7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6",
  devices: "M2 4h14v11H2zM6 19h6M9 15v4M19 8h3v13h-7v-3",
  laptop: "M5 4h14v12H5zM2 20h20l-3-4H5l-3 4Z",
  copy: "M8 8h13v13H8zM16 8V3H3v13h5",
  plus: "M12 5v14M5 12h14",
  settings: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z",
  expand: "M9 3H3v6m0-6 6 6M15 3h6v6m0-6-6 6M3 15v6h6m-6 0 6-6M21 15v6h-6m6 0-6-6",
  minimize: "M5 12h14",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  image: "M3 3h18v18H3V3ZM3 16l5-5 4 4 3-3 6 6M9 7h.01",
  screen: "M3 4h18v13H3V4ZM8 21h8M12 17v4",
  window: "M3 4h18v16H3V4ZM3 9h18M6 6.5h.01M9 6.5h.01",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  checkpoint: "M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Zm-4 9 3 3 5-6",
  pin: "M8 3h8l-1 6 3 3v2H6v-2l3-3-1-6ZM12 14v7",
  alert: "M12 3 2 21h20L12 3ZM12 9v5M12 18h.01",
  volume: "M11 4 6 8H3v8h3l5 4V4ZM15 8a6 6 0 0 1 0 8M18 4a11 11 0 0 1 0 16",
  spark: "m12 2 1.8 7.2L21 11l-7.2 1.8L12 20l-1.8-7.2L3 11l7.2-1.8L12 2ZM19 18l.5 1.5L21 20l-1.5.5L19 22l-.5-1.5L17 20l1.5-.5L19 18Z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  connections: "M8 7h8M8 17h8M6 9v6m12-6v6M8 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  group: "M3 7h7l2-3h9v15H3V7ZM7 11h10M7 15h6",
  conversation: "M5 4h14v12H9l-4 4V4Z",
  tasks: "m3 6 2 2 3-4M11 6h10M3 13h5M11 13h10M3 20h5M11 20h10",
  costs: "M4 20h16M6 16v-5M12 16V4M18 16V8",
  close: "m7 7 10 10M17 7 7 17",
  send: "M12 19V5m-6 6 6-6 6 6",
  check: "m5 12 4 4L19 6",
  circle: "M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z",
  chevron: "m7 10 5 5 5-5",
  refresh: "M20 7v5h-5M4 17v-5h5M6.1 6.1a8.3 8.3 0 0 1 13.7 5.1M4.2 12.8a8.3 8.3 0 0 0 13.7 5.1",
  key: "M14 9a5 5 0 1 1 2 4L9 20H5v-4l7-7h2M18 6h.01",
  play: "m8 5 11 7-11 7V5Z",
  stop: "M6 6h12v12H6z",
  model: "m12 3 9 5v8l-9 5-9-5V8l9-5ZM3 8l9 5 9-5M12 13v8",
  history: "M3 4v5h5M3.4 9a9 9 0 1 1 0 6M12 7v5l3 2",
  pause: "M8 5v14M16 5v14",
  clock: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  document: "M14 3H6v18h12V7l-4-4ZM14 3v5h4M9 12h6M9 16h6",
  reply: "m9 5-6 6 6 6M3 11h10a7 7 0 0 1 7 7v2"
};
function Icon({ name, className = "" }) {
  return /* @__PURE__ */ jsx("svg", { className: `ui-icon ${className}`, viewBox: "0 0 24 24", "aria-hidden": "true", children: /* @__PURE__ */ jsx("path", { d: paths[name] }) });
}
function IconButton({ label, icon, variant = "quiet", className = "", type = "button", ...props }) {
  return /* @__PURE__ */ jsx("button", { ...props, type, className: `icon-button ${variant === "primary" ? "icon-button-primary" : ""} ${className}`, "aria-label": label, title: label, children: /* @__PURE__ */ jsx(Icon, { name: icon }) });
}
function TextButton({ icon, children, className = "", type = "button", ...props }) {
  return /* @__PURE__ */ jsxs("button", { ...props, type, className: `text-button ${className}`, onClick: (event) => {
    event.currentTarget.style.setProperty("--pending-width", `${event.currentTarget.offsetWidth}px`);
    props.onClick?.(event);
  }, children: [
    icon && /* @__PURE__ */ jsx(Icon, { name: icon }),
    children
  ] });
}
function InlineNotice({ children, tone = "warning", className = "", ...props }) {
  return /* @__PURE__ */ jsxs("div", { ...props, className: `inline-notice inline-notice-${tone} ${className}`, role: tone === "danger" ? "alert" : "status", children: [
    /* @__PURE__ */ jsx("span", { className: "notice-symbol", "aria-hidden": "true", children: /* @__PURE__ */ jsx(Icon, { name: "alert" }) }),
    /* @__PURE__ */ jsx("div", { className: "notice-body", children })
  ] });
}

// ../ada/apps/desktop/src/renderer/design-system/dialog.tsx
import { jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
function Dialog({ title, children, onClose, closeDisabled = false }) {
  const dialog = useRef(null), heading = useId();
  const [closing, setClosing] = useState(false), timer = useRef(void 0);
  const close = useRef(onClose);
  close.current = onClose;
  function requestClose() {
    if (closeDisabled || timer.current || closing) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || dialog.current?.querySelector(".task-thread")) {
      close.current();
      return;
    }
    setClosing(true);
    timer.current = setTimeout(() => close.current(), 110);
  }
  useEffect(() => {
    const element = dialog.current, previous = document.activeElement;
    const unsubscribe = window.ada.onNavigation(() => close.current());
    element.showModal();
    return () => {
      clearTimeout(timer.current);
      unsubscribe();
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected && !previous.closest("[hidden]")) previous.focus();
    };
  }, []);
  return /* @__PURE__ */ jsxs2("dialog", { ref: dialog, className: "app-dialog", "data-closing": closing || void 0, "aria-labelledby": heading, onKeyDown: (event) => {
    if (event.key === "Escape") event.stopPropagation();
  }, onCancel: (event) => {
    event.preventDefault();
    event.stopPropagation();
    requestClose();
  }, children: [
    /* @__PURE__ */ jsxs2("header", { children: [
      /* @__PURE__ */ jsx2("h2", { id: heading, children: title }),
      /* @__PURE__ */ jsx2(IconButton, { icon: "close", label: `Close ${title.toLowerCase()}`, disabled: closing || closeDisabled, onClick: requestClose })
    ] }),
    children
  ] });
}

// ../ada/apps/desktop/src/renderer/connection-status.tsx
import { jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
function ConnectionStatus({ connected }) {
  return /* @__PURE__ */ jsxs3("span", { className: "connection-status", "data-connected": connected, children: [
    connected && /* @__PURE__ */ jsx3(Icon, { name: "check" }),
    connected ? "Connected" : "Not connected"
  ] });
}

// src/discord/assets/brand.svg
var brand_default = 'data:image/svg+xml,<svg fill="%235865F2" role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Discord</title><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>';

// src/discord/desktop/settings.tsx
import { jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
function DiscordConnection({ connection }) {
  const [state, setState] = useState2(), [setup, setSetup] = useState2(false), [pending, setPending] = useState2(), [error, setError] = useState2(""), [hasToken, setHasToken] = useState2(false);
  const token = useRef2(null), mounted = useRef2(false), request = useRef2(0), inputId = useId2(), detailsId = useId2();
  const attachToken = useCallback((element) => {
    if (token.current && token.current !== element) token.current.value = "";
    token.current = element;
  }, []);
  function clearToken() {
    if (token.current) token.current.value = "";
    setHasToken(false);
  }
  function closeSetup() {
    clearToken();
    setSetup(false);
  }
  async function act(input) {
    const current = ++request.current;
    setPending(input?.action ?? "refresh");
    setError("");
    try {
      const next = await connection(input);
      if (!mounted.current || current !== request.current) return;
      setState(next);
      if (input?.action === "connect" && next.connected) closeSetup();
      else if (input?.action === "connect") setError("Discord did not connect. Enter your token again to retry.");
    } catch {
      if (!mounted.current || current !== request.current) return;
      setError(input?.action === "connect" ? "Discord connection failed. Enter your token again to retry." : input?.action === "disconnect" ? "Discord could not be disconnected. Try again." : "Discord settings are unavailable. Try again.");
    } finally {
      if (mounted.current && current === request.current) setPending(void 0);
    }
  }
  useEffect2(() => {
    mounted.current = true;
    void act();
    return () => {
      mounted.current = false;
      request.current++;
      if (token.current) token.current.value = "";
    };
  }, []);
  return /* @__PURE__ */ jsxs4("section", { className: "provider-connection calendar-settings", "aria-label": "Discord connection", children: [
    /* @__PURE__ */ jsxs4("div", { className: "provider-heading", children: [
      /* @__PURE__ */ jsxs4("h4", { className: "settings-section-title", children: [
        /* @__PURE__ */ jsx4("span", { className: "brand-icon brand-icon-compact", "aria-hidden": "true", children: /* @__PURE__ */ jsx4("img", { src: brand_default, alt: "", draggable: false }) }),
        "Discord"
      ] }),
      pending ? /* @__PURE__ */ jsx4("span", { role: "status", children: pending === "connect" ? "Connecting..." : pending === "disconnect" ? "Disconnecting..." : "Loading" }) : state ? /* @__PURE__ */ jsx4(ConnectionStatus, { connected: state.connected }) : /* @__PURE__ */ jsx4("span", { role: "status", children: "Unavailable" })
    ] }),
    /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "Read-only access to DMs, guilds, channels and friends. Ada cannot send messages or change your account." }),
    state?.connected && state.account && /* @__PURE__ */ jsxs4("p", { className: "setting-detail", children: [
      "Connected as ",
      state.account.displayName || state.account.username,
      "."
    ] }),
    /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "Discord does not support automation of normal user accounts. Connecting may put your account at risk." }),
    /* @__PURE__ */ jsxs4("div", { className: "calendar-actions", children: [
      /* @__PURE__ */ jsx4(TextButton, { disabled: Boolean(pending) || !state, onClick: () => {
        clearToken();
        setError("");
        setSetup(true);
      }, children: state?.connected ? "Replace Discord token" : "Connect Discord" }),
      state?.connected && /* @__PURE__ */ jsx4(TextButton, { disabled: Boolean(pending), onClick: () => {
        clearToken();
        void act({ action: "disconnect" });
      }, children: "Disconnect" }),
      !state && !pending && /* @__PURE__ */ jsx4(TextButton, { onClick: () => void act(), children: "Retry" })
    ] }),
    !setup && (error || state?.error) && /* @__PURE__ */ jsx4(InlineNotice, { tone: "warning", children: error || "Discord needs attention. Reconnect to check your access." }),
    setup && /* @__PURE__ */ jsx4(Dialog, { title: "Connect Discord", onClose: closeSetup, children: /* @__PURE__ */ jsxs4("div", { className: "calendar-settings", children: [
      /* @__PURE__ */ jsx4("p", { className: "setting-detail", id: detailsId, children: "Your token is encrypted for your Windows account on the Ada server. Discord content you ask Ada to read can enter task history and the selected model's context." }),
      /* @__PURE__ */ jsxs4("form", { className: "provider-connect", "aria-busy": pending === "connect", onSubmit: (event) => {
        event.preventDefault();
        const value = token.current?.value.trim() ?? "";
        clearToken();
        if (pending || !value) return;
        void act({ action: "connect", token: value });
      }, children: [
        /* @__PURE__ */ jsx4("label", { htmlFor: inputId, children: "Discord account token" }),
        /* @__PURE__ */ jsx4("input", { ref: attachToken, id: inputId, type: "password", autoComplete: "off", autoCapitalize: "none", spellCheck: false, "aria-describedby": detailsId, disabled: Boolean(pending), onChange: (event) => setHasToken(Boolean(event.currentTarget.value.trim())) }),
        /* @__PURE__ */ jsxs4("div", { className: "calendar-actions", children: [
          /* @__PURE__ */ jsx4(TextButton, { type: "submit", disabled: Boolean(pending) || !hasToken, children: pending === "connect" ? "Connecting..." : "Connect" }),
          /* @__PURE__ */ jsx4(TextButton, { onClick: closeSetup, children: "Cancel" })
        ] })
      ] }),
      error && /* @__PURE__ */ jsx4(InlineNotice, { tone: "warning", children: error })
    ] }) })
  ] });
}

// src/discord/desktop/index.tsx
import { useCallback as useCallback2 } from "react";
import { jsx as jsx5 } from "react/jsx-runtime";
function DiscordSettings({ action }) {
  const connection = useCallback2(async (input) => {
    const { action: id, ...args } = input ?? { action: "state" };
    const value = await action(id, args);
    if (!value || typeof value !== "object" || typeof value.connected !== "boolean" || value.access !== "read-only") throw new Error("Discord connection state is unavailable.");
    return value;
  }, [action]);
  return /* @__PURE__ */ jsx5(DiscordConnection, { connection });
}
export {
  DiscordSettings as default
};
