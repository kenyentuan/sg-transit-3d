import { NextResponse } from "next/server";
import { getDatasetSummary } from "@/lib/corridors-store";

export async function GET() {
  const hasApiKey = Boolean(process.env.LTA_DATAMALL_API_KEY?.trim());
  const forceMock = process.env.LTA_USE_MOCK === "true";
  const datasets = getDatasetSummary();

  return NextResponse.json(
    {
      status: "ok",
      mode: hasApiKey && !forceMock ? "live" : "demo",
      region: process.env.VERCEL_REGION ?? "local",
      datasets,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
