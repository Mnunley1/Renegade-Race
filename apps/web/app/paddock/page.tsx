import type { Metadata } from "next"
import { PaddockFeed } from "@/components/paddock/paddock-feed"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Paddock",
  description:
    "The digital paddock — see what drivers, teams, and coaches are up to across the platform.",
}

export default function PaddockPage() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 border-b pb-6">
        <p className="mb-2 font-medium text-primary text-xs uppercase tracking-[0.15em]">
          Track community
        </p>
        <h1 className="font-bold text-3xl tracking-tight sm:text-4xl">The Paddock</h1>
        <p className="mt-2 max-w-xl text-muted-foreground text-sm leading-relaxed">
          Share the build. Find your next track day. Meet the people behind the wheel.
        </p>
      </header>
      <PaddockFeed />
    </div>
  )
}
