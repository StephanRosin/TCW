import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Auswertung } from "./Auswertung";
import { Admin } from "./Admin";
import "./helfer.css";

// Der öffentliche Server liefert /admin gar nicht aus; nur der Admin-Port kommt hierher.
const istAdmin = window.location.pathname.startsWith("/admin");

createRoot(document.getElementById("root")!).render(<StrictMode>{istAdmin ? <Admin /> : <Auswertung />}</StrictMode>);
