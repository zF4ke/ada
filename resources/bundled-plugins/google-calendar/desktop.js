// src/google-calendar/desktop/settings.tsx
import { useEffect as useEffect2, useState as useState2 } from "react";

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

// ../ada/packages/plugin-sdk/src/ui.tsx
function openExternalLink(url) {
  return window.ada.openExternalLink(url);
}

// src/google-calendar/assets/brand.svg
var brand_default = 'data:image/svg+xml,<svg height="1em" style="flex:none;line-height:1" viewBox="0 0 24 24" width="1em" xmlns="http://www.w3.org/2000/svg"><title>Google</title><path d="M23 12.245c0-.905-.075-1.565-.236-2.25h-10.54v4.083h6.186c-.124 1.014-.797 2.542-2.294 3.569l-.021.136 3.332 2.53.23.022C21.779 18.417 23 15.593 23 12.245z" fill="%234285F4"></path><path d="M12.225 23c3.03 0 5.574-.978 7.433-2.665l-3.542-2.688c-.948.648-2.22 1.1-3.891 1.1a6.745 6.745 0 01-6.386-4.572l-.132.011-3.465 2.628-.045.124C4.043 20.531 7.835 23 12.225 23z" fill="%2334A853"></path><path d="M5.84 14.175A6.65 6.65 0 015.463 12c0-.758.138-1.491.361-2.175l-.006-.147-3.508-2.67-.115.054A10.831 10.831 0 001 12c0 1.772.436 3.447 1.197 4.938l3.642-2.763z" fill="%23FBBC05"></path><path d="M12.225 5.253c2.108 0 3.529.892 4.34 1.638l3.167-3.031C17.787 2.088 15.255 1 12.225 1 7.834 1 4.043 3.469 2.197 7.062l3.63 2.763a6.77 6.77 0 016.398-4.572z" fill="%23EB4335"></path></svg>';

// src/google-calendar/desktop/settings.tsx
import { jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
function GoogleCalendarSettings({ connection }) {
  const [state2, setState] = useState2(), [clientId, setId] = useState2(""), [clientSecret, setSecret] = useState2(""), [setup, setSetup] = useState2(false), [busy, setBusy] = useState2(false), [checking, setChecking] = useState2(false), [error, setError] = useState2("");
  useEffect2(() => {
    let alive = true;
    const refresh = () => {
      void connection().then((value) => {
        if (alive) setState(value);
      }).catch(() => {
        if (alive) setError("Calendar settings are unavailable.");
      });
    };
    refresh();
    const timer = setInterval(refresh, 2e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [connection]);
  async function act(input) {
    setBusy(true);
    setChecking(input?.action === "check");
    setError("");
    try {
      setState(await connection(input));
      setSecret("");
      setId("");
      if (input?.action === "configure") setSetup(false);
    } catch {
      setError("Calendar connection failed. Check the Google configuration and try again.");
    } finally {
      setBusy(false);
      setChecking(false);
    }
  }
  return /* @__PURE__ */ jsxs4("section", { className: "provider-connection calendar-settings", "aria-label": "Google Calendar connection", children: [
    /* @__PURE__ */ jsxs4("div", { className: "provider-heading", children: [
      /* @__PURE__ */ jsxs4("h4", { className: "settings-section-title", children: [
        /* @__PURE__ */ jsx4("span", { className: "brand-icon brand-icon-compact", "aria-hidden": "true", children: /* @__PURE__ */ jsx4("img", { src: brand_default, alt: "", draggable: false }) }),
        "Google Calendar and Tasks"
      ] }),
      /* @__PURE__ */ jsx4("span", { role: "status", children: checking ? "Checking access" : state2?.authorizing ? "Waiting for Google" : state2?.connected ? state2.access === "blocked" ? "Read access blocked" : state2.access === "ready" ? state2.tasks && state2.tasks.access !== "ready" ? "Calendar connected" : "Connected" : "Signed in, access not checked" : state2 ? "Not connected" : error ? "Unavailable" : "Loading" })
    ] }),
    /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "Find events and to-dos. Allow changes to schedule events, edit tasks and mark them complete when you ask." }),
    state2?.connected && state2.tasks && /* @__PURE__ */ jsxs4("div", { className: "calendar-services", children: [
      /* @__PURE__ */ jsxs4("div", { children: [
        /* @__PURE__ */ jsx4("span", { children: "Calendar events" }),
        /* @__PURE__ */ jsx4("span", { children: state2.access === "ready" ? state2.permissions?.calendar === "read-write" ? "Read and write" : "Read-only" : state2.access === "blocked" ? "Blocked" : "Not checked" })
      ] }),
      /* @__PURE__ */ jsxs4("div", { children: [
        /* @__PURE__ */ jsx4("span", { children: "Google Tasks" }),
        /* @__PURE__ */ jsx4("span", { children: state2.tasks.access === "ready" ? state2.permissions?.tasks === "read-write" ? "Read and write" : "Read-only" : state2.tasks.access === "permission-needed" ? "Reconnect to grant access" : state2.tasks.access === "blocked" ? "Blocked" : "Not checked" })
      ] })
    ] }),
    /* @__PURE__ */ jsxs4("div", { className: "calendar-actions", children: [
      state2?.connected && /* @__PURE__ */ jsx4(TextButton, { disabled: busy || state2.authorizing, onClick: () => void act({ action: "check" }), children: "Check access" }),
      /* @__PURE__ */ jsx4(TextButton, { onClick: () => setSetup(true), children: state2?.configured ? "Edit Google configuration" : "Set up Google connection" }),
      /* @__PURE__ */ jsx4(TextButton, { disabled: busy || !state2?.configured || state2.authorizing, onClick: () => void act({ action: "authorize", access: state2?.permissions?.calendar === "read-write" || state2?.permissions?.tasks === "read-write" ? "read-write" : "read-only" }), children: state2?.connected ? "Reconnect with Google" : "Connect with Google" }),
      state2?.configured && /* @__PURE__ */ jsx4(TextButton, { icon: "edit", disabled: busy || state2.authorizing, onClick: () => void act({ action: "authorize", access: state2.permissions?.calendar === "read-write" && state2.permissions?.tasks === "read-write" ? "read-only" : "read-write" }), children: state2.permissions?.calendar === "read-write" && state2.permissions?.tasks === "read-write" ? "Use read-only access" : "Allow changes" }),
      state2?.configured && /* @__PURE__ */ jsx4(TextButton, { disabled: busy, onClick: () => void act({ action: "disconnect" }), children: "Disconnect" })
    ] }),
    setup && /* @__PURE__ */ jsx4(Dialog, { title: "Google Calendar and Tasks setup", onClose: () => setSetup(false), children: /* @__PURE__ */ jsxs4("div", { className: "calendar-settings", children: [
      /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "Create a Desktop app OAuth client in Google Cloud, then enter its credentials below. Enable both APIs in that same project. Add your account as a test user if the app is in testing, and sign in on the Ada server PC." }),
      /* @__PURE__ */ jsxs4("div", { className: "calendar-actions", children: [
        /* @__PURE__ */ jsx4(TextButton, { onClick: () => void openExternalLink(state2?.apiSetup?.calendar ?? "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"), children: "Enable Calendar API" }),
        /* @__PURE__ */ jsx4(TextButton, { onClick: () => void openExternalLink(state2?.apiSetup?.tasks ?? "https://console.cloud.google.com/apis/library/tasks.googleapis.com"), children: "Enable Tasks API" })
      ] }),
      /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "These buttons open Google Cloud. Choose Enable there, then return and check access." }),
      /* @__PURE__ */ jsxs4("form", { className: "provider-connect", onSubmit: (event) => {
        event.preventDefault();
        void act({ action: "configure", clientId, clientSecret });
      }, children: [
        /* @__PURE__ */ jsx4("label", { htmlFor: "calendar-client-id", children: "Google client ID" }),
        /* @__PURE__ */ jsx4("input", { id: "calendar-client-id", autoComplete: "off", value: clientId, onChange: (event) => setId(event.target.value), disabled: busy }),
        /* @__PURE__ */ jsx4("label", { htmlFor: "calendar-client-secret", children: "Google client secret" }),
        /* @__PURE__ */ jsx4("input", { id: "calendar-client-secret", type: "password", autoComplete: "off", value: clientSecret, onChange: (event) => setSecret(event.target.value), disabled: busy }),
        /* @__PURE__ */ jsx4(TextButton, { type: "submit", disabled: busy || !clientId || !clientSecret, children: "Save OAuth client" })
      ] }),
      /* @__PURE__ */ jsx4("p", { className: "setting-detail", children: "Credentials stay encrypted for your Windows account on the server. Requested events and tasks can enter task history and model context. Google testing grants may expire after seven days." }),
      error && /* @__PURE__ */ jsx4(InlineNotice, { tone: "warning", children: error })
    ] }) }),
    !setup && (error || state2?.error) && /* @__PURE__ */ jsx4(InlineNotice, { tone: "warning", children: error || state2?.error }),
    !setup && state2?.setupUrl && /* @__PURE__ */ jsx4(TextButton, { onClick: () => void openExternalLink(state2.setupUrl), children: "Enable Calendar API" }),
    !setup && state2?.tasks?.error && /* @__PURE__ */ jsx4(InlineNotice, { tone: "warning", children: state2.tasks.error }),
    !setup && state2?.tasks?.setupUrl && /* @__PURE__ */ jsx4(TextButton, { onClick: () => void openExternalLink(state2.tasks.setupUrl), children: "Enable Tasks API" })
  ] });
}

// src/google-calendar/desktop/index.tsx
import { useCallback } from "react";
import { jsx as jsx5 } from "react/jsx-runtime";
function state(value) {
  if (!value || typeof value !== "object" || typeof value.configured !== "boolean" || typeof value.connected !== "boolean" || typeof value.authorizing !== "boolean") throw new Error("Google connection state is unavailable.");
  return value;
}
function GoogleConnection({ action }) {
  const connection = useCallback(async (input) => {
    if (input) {
      const { action: id, ...args } = input;
      const result = await action(id, args);
      if (id !== "authorize") return state(result);
    }
    const value = state(await action("state", {}));
    return value.authorizationPending ? state(await action("complete", {})) : value;
  }, [action]);
  return /* @__PURE__ */ jsx5(GoogleCalendarSettings, { connection });
}
export {
  GoogleConnection as default
};
