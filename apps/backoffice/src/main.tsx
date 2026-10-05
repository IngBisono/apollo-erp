import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createZonesApi } from "./api/zones-client";
import "./styles.css";

const element = document.getElementById("root");
if (!element) throw new Error("Missing application root");
createRoot(element).render(
  <StrictMode>
    <App api={createZonesApi()} />
  </StrictMode>,
);
