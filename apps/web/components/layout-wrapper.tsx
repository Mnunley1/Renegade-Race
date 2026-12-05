"use client"

import { cn } from "@workspace/ui/lib/utils"
import { usePathname } from "next/navigation"
import type * as React from "react"
import { Footer } from "@/components/footer"
import { Navigation } from "@/components/navigation"

export function LayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const isAuthPage =
    pathname?.startsWith("/sign-in") ||
    pathname?.startsWith("/sign-up") ||
    pathname?.startsWith("/reset-password")

  const isMessagesPage = pathname === "/messages" || pathname?.startsWith("/messages/")

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        isMessagesPage ? "h-dvh min-h-0 overflow-hidden" : "min-h-dvh"
      )}
    >
      {!isAuthPage &&
        (isMessagesPage ? (
          <div className="shrink-0">
            <Navigation />
          </div>
        ) : (
          <Navigation />
        ))}
      <main className={cn("min-w-0 flex-1", isMessagesPage && "flex min-h-0 flex-col")}>
        {children}
      </main>
      {!(isAuthPage || isMessagesPage) && <Footer />}
    </div>
  )
}
