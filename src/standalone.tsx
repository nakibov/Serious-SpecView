import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SpecViewApp } from "@/components/specview/SpecViewApp.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Нет корневого элемента");
createRoot(root).render(
  <StrictMode>
    <SpecViewApp />
  </StrictMode>,
);
