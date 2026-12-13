import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { RacingEngineerDemo } from "@/components/demo/racingengineer-demo"
import { racingEngineerDemoEnabled } from "@/lib/racingengineer-demo"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  title: "RacingEngineer concept demo - fictional sample data",
  description: "A fictional team listing for discussion. No real results or available seats.",
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
}

export default function RacingEngineerDemoPage() {
  if (!racingEngineerDemoEnabled(process.env)) notFound()
  return <RacingEngineerDemo />
}
