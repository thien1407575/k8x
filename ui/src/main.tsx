import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyTheme, DEFAULT_THEME_PREFERENCE } from "./lib/theme/theme";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("k8x UI failed to start: #root element is missing from index.html");
}

// cs-ui-q1 R3: resolve the theme before first paint (auto = OS preference;
// no attribute yet ⇒ @theme dark, same as the window theme ⇒ no flash).
applyTheme(DEFAULT_THEME_PREFERENCE);

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
