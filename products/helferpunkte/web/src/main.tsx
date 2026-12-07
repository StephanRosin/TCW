import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Zuerst: setzt das gespeicherte Farbthema auf <html>, bevor irgendetwas rendert.
import "@tcw/ui-tokens";
import "@tcw/ui-tokens/fonts.css";
import "@tcw/ui-tokens/tokens.css";
import "@tcw/ui-tokens/components.css";
import { Auswertung } from "./Auswertung";
import { Admin } from "./Admin";
import "./helfer.css";

// Der öffentliche Server liefert /admin gar nicht aus; nur der Admin-Port kommt hierher.
const istAdmin = window.location.pathname.startsWith("/admin");

createRoot(document.getElementById("root")!).render(<StrictMode>{istAdmin ? <Admin /> : <Auswertung />}</StrictMode>);
