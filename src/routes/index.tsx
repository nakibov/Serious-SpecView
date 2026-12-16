import { createFileRoute } from "@tanstack/react-router";
import { SpecViewApp } from "@/components/specview/SpecViewApp.tsx";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <SpecViewApp />;
}
