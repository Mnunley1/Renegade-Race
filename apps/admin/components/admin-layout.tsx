"use client"

import { AdminSidebar } from "./admin-sidebar"

export function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh min-h-0 bg-muted/30">
      <AdminSidebar />
      <main className="admin-workspace min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain pt-14 lg:pt-0">
        <div className="mx-auto w-full min-w-0 max-w-[1600px] p-4 sm:p-6 xl:p-8">{children}</div>
      </main>
    </div>
  )
}
