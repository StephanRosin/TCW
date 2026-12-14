import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "@tcw/ui-tokens/fonts.css";
import "@tcw/ui-tokens/tokens.css";
import "@tcw/ui-tokens/components.css";
import "@tcw/shared/styles/app.css";

import "@tcw/shared/styles/compact.css";
import "./features/teams/teams.css";
import "./scene.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root-Element #root wurde nicht gefunden.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
