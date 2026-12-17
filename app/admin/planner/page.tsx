"use client";
import { AdminOnly } from "@/components/AdminOnly";
import { SchedulePlanner } from "@/components/SchedulePlanner";

export default function PlannerPage() {
  return <AdminOnly module="schedule"><SchedulePlanner /></AdminOnly>;
}
