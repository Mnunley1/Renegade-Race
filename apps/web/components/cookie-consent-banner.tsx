"use client"

import { Button } from "@workspace/ui/components/button"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useCookieConsent } from "@/hooks/useCookieConsent"

export function CookieConsentBanner() {
  const pathname = usePathname()
  const { needsConsent, acceptCookies, rejectCookies, isLoading } = useCookieConsent()

  if (isLoading || !needsConsent || pathname?.startsWith("/cookie-preferences")) return null

  return (
    <section
      aria-label="Cookie choices"
      className="fixed inset-x-0 bottom-0 z-50 border-t bg-background px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg sm:px-6"
    >
      <div className="container mx-auto flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <p className="min-w-0 max-w-2xl text-sm leading-relaxed">
          Necessary storage keeps the site working. Choose whether to allow recent vehicle history
          and optional browser diagnostics.
        </p>
        <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Button className="min-h-11 whitespace-normal" onClick={rejectCookies} variant="outline">
            Reject optional
          </Button>
          <Button className="min-h-11 whitespace-normal" onClick={acceptCookies} variant="outline">
            Accept optional
          </Button>
          <Button asChild className="col-span-2 min-h-11 whitespace-normal" variant="ghost">
            <Link href="/cookie-preferences">Settings</Link>
          </Button>
        </div>
      </div>
    </section>
  )
}
