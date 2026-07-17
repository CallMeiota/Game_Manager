import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";

const rootElement = document.getElementById("root");

if (!rootElement) {
  document.body.innerHTML = "<p style='color:#fff;font-family:sans-serif;padding:24px'>Game Manager failed to start: missing root element.</p>";
} else {
  try {
    ReactDOM.createRoot(rootElement).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    rootElement.innerHTML = `<p style="color:#fff;font-family:sans-serif;padding:24px">Game Manager failed to start.<br/>${message}</p>`;
  }
}
