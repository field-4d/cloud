import React from "react";
import ReactDOM from "react-dom/client";
import ReggieAccess from "./ReggieAccess";
// Legacy email flow: restore this import and the <App /> mount below to roll back.
// import App from "./App";
import "./index.css";
import { installHebrewInputGuard } from "./inputLanguageGuard";

installHebrewInputGuard();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* <App /> */}
    <ReggieAccess />
  </React.StrictMode>
);
