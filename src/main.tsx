import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import App from "./App";
import { SettingsWindow } from "./components/SettingsWindow";

const isSettings = new URLSearchParams(window.location.search).get("window") === "settings";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isSettings ? <SettingsWindow /> : <App />}</StrictMode>,
);
