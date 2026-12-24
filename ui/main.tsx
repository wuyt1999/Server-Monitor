import { createRoot } from "react-dom/client";
import { useMonitor, applyTheme, init } from "./store";
import { Popup } from "./Notifications";
import { App } from "./App";
import "./style.css";

// Keep native text editing commands, but suppress WebView page menus in both windows.
document.addEventListener(
  "contextmenu",
  (event) => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest(
          "textarea, input:not([type=range]):not([type=checkbox])",
        ))
    )
      return;
    event.preventDefault();
  },
  true,
);

const root = createRoot(document.getElementById("root")!);
if (location.hash === "#popup") {
  document.title = "GPU 空闲提醒";
  root.render(<Popup />);
} else {
  applyTheme(useMonitor.getState().theme);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
    applyTheme(useMonitor.getState().theme),
  );
  useMonitor.subscribe((s, old) => {
    if (old.theme !== s.theme) applyTheme(s.theme);
  });
  root.render(<App />);
  void init();
}
