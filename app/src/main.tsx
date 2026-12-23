import { isPhone } from "@/lib/platform";
import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { ThemeProvider, applyInitialTheme } from "@/lib/theme";
import App from "./App";
import { logError } from "@/lib/api";

// Problems in the screens themselves also go to the log on this computer.
window.addEventListener("error", (e) => logError("screens", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => logError("screens", e.reason));
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { DataProvider } from "@/lib/data";
import { ScreenError } from "@/components/app/ScreenError";
import "./index.css";

// Set light or dark before the first paint, so dark mode never flashes light at start-up.
applyInitialTheme();

// Hash routing: the app is served from local files, so every screen must load without a server.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <TooltipProvider delay={400}>
        <DataProvider>
          <HashRouter>
            {/* Each screen has its own of these (see AppShell); this one catches what that one cannot,
                such as a fault while a screen is being left, which would otherwise blank the window. */}
            <ScreenError><App /></ScreenError>
          </HashRouter>
        </DataProvider>
        {/* On the phone, at the top: the bottom bar stays free, and the phone's status bar uncovered. */}
        <Toaster position={isPhone ? "top-center" : "bottom-right"} mobileOffset={{ top: "calc(env(safe-area-inset-top) + 8px)" }} richColors closeButton />
      </TooltipProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
