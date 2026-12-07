// Theme first: importing it sets data-theme on <html> before the first render (no flash).
import "@tcw/ui-tokens";
import "@tcw/ui-tokens/fonts.css";
import "@tcw/ui-tokens/tokens.css";
import "@tcw/ui-tokens/components.css";
import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root-Element #root wurde nicht gefunden.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
