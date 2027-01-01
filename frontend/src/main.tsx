import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";
import { initNativePush } from "./lib/nativePush";
import { lockPageZoom } from "./lib/lockZoom";

lockPageZoom();

if (localStorage.getItem("user")) {
  void initNativePush();
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
