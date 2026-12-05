"use client"

import { Button } from "@workspace/ui/components/button"
import { ArrowLeft } from "lucide-react"
import { useRouter } from "next/navigation"

interface DetailPageLayoutProps {
  title: string
  badges?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}

export function DetailPageLayout({ title, badges, actions, children }: DetailPageLayoutProps) {
  const router = useRouter()

  return (
    <div className="min-w-0">
      <div className="mb-6">
        <Button className="mb-4 -ml-2" onClick={() => router.back()} size="sm" variant="ghost">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div className="flex flex-col items-start gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">{title}</h1>
            {badges}
          </div>
          {actions && (
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 xl:w-auto xl:shrink-0">
              {actions}
            </div>
          )}
        </div>
      </div>
      {children}
    </div>
  )
}
