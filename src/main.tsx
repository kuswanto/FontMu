import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import App from "./App";
import { SettingsWindow } from "./components/SettingsWindow";
import { ExtensionsContext } from "./lib/extensions";
import { upgradeExtensions } from "./upgrade";

const isSettings = new URLSearchParams(window.location.search).get("window") === "settings";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ExtensionsContext.Provider value={upgradeExtensions}>
      {isSettings ? <SettingsWindow /> : <App />}
    </ExtensionsContext.Provider>
  </StrictMode>,
);
