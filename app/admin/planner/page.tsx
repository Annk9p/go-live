"use client";
import { AdminOnly } from "@/components/AdminOnly";
import { SchedulePlanner } from "@/components/SchedulePlanner";

export default function PlannerPage() {
  return <AdminOnly><SchedulePlanner /></AdminOnly>;
}
