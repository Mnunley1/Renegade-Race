"use client"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import { Switch } from "@workspace/ui/components/switch"
import Link from "next/link"
import { useEffect, useState } from "react"
import { useCookieConsent } from "@/hooks/useCookieConsent"
import type { CookiePreferences } from "@/lib/cookie-consent"

export default function CookiePreferencesPage() {
  const { preferences, savePreferences, needsConsent, isLoading, persisted } = useCookieConsent()
  const [draft, setDraft] = useState<CookiePreferences>(preferences)
  const [hasSaved, setHasSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(preferences)
  }, [preferences])

  const updateDraft = (key: keyof CookiePreferences, value: boolean) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setHasSaved(false)
    setSaveError(null)
  }

  const save = (next: CookiePreferences) => {
    setSaveError(null)
    try {
      savePreferences(next)
      setDraft(next)
      setHasSaved(true)
    } catch {
      setHasSaved(false)
      setSaveError("Your choices could not be applied. Please try again.")
    }
  }

  return (
    <div className="container mx-auto w-full min-w-0 max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="mb-6 space-y-2 sm:mb-8">
        <h1 className="break-words font-bold text-2xl tracking-tight sm:text-3xl">
          Cookie preferences
        </h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Choose which optional cookies and browser storage this site may use. You can change these
          choices at any time without signing in.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Your choices</CardTitle>
          <CardDescription>
            Optional storage is off until you allow it. These choices do not change essential
            authentication, payment security or rental request functionality.
          </CardDescription>
        </CardHeader>
        <CardContent aria-busy={isLoading} className="space-y-6">
          <section aria-labelledby="necessary-storage-heading" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-base" id="necessary-storage-heading">
                Necessary storage
              </h2>
              <span className="text-muted-foreground text-sm">Always on</span>
            </div>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Supports sign-in, security and payment functions, rental selections during your
              request, and remembering your privacy choices. These features remain available if you
              reject optional storage.
            </p>
          </section>

          <Separator />

          <div className="flex min-w-0 items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Label className="flex min-h-11 items-center text-base" htmlFor="functional-storage">
                Recent vehicle history
              </Label>
              <p
                className="text-muted-foreground text-sm leading-relaxed"
                id="functional-description"
              >
                Remember vehicles you recently viewed on this browser for up to 30 days. Turning
                this off removes the saved history.
              </p>
            </div>
            <div className="flex min-h-11 shrink-0 items-center">
              <Switch
                aria-describedby="functional-description"
                checked={draft.functional}
                className="data-[size=default]:h-6 data-[size=default]:w-11"
                disabled={isLoading}
                id="functional-storage"
                onCheckedChange={(checked) => updateDraft("functional", checked)}
              />
            </div>
          </div>

          <Separator />

          <div className="flex min-w-0 items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Label className="flex min-h-11 items-center text-base" htmlFor="browser-diagnostics">
                Browser diagnostics
              </Label>
              <p
                className="text-muted-foreground text-sm leading-relaxed"
                id="diagnostics-description"
              >
                Allow optional browser error reports through Sentry to help identify bugs. This does
                not enable session replay or change operational server monitoring.
              </p>
            </div>
            <div className="flex min-h-11 shrink-0 items-center">
              <Switch
                aria-describedby="diagnostics-description"
                checked={draft.diagnostics}
                className="data-[size=default]:h-6 data-[size=default]:w-11"
                disabled={isLoading}
                id="browser-diagnostics"
                onCheckedChange={(checked) => updateDraft("diagnostics", checked)}
              />
            </div>
          </div>

          <div className="rounded-md border bg-muted/30 p-4 text-sm">
            <p className="font-medium">Session replay is off</p>
            <p className="mt-1 text-muted-foreground">Browser session recording is disabled.</p>
          </div>

          <Separator />

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button disabled={isLoading} onClick={() => save(draft)}>
              Save selected choices
            </Button>
            <Button
              disabled={isLoading}
              onClick={() => save({ diagnostics: false, functional: false })}
              variant="outline"
            >
              Reject optional
            </Button>
            <Button
              disabled={isLoading}
              onClick={() => save({ diagnostics: true, functional: true })}
              variant="outline"
            >
              Accept optional
            </Button>
          </div>

          {isLoading && <p className="text-muted-foreground text-sm">Loading your choices…</p>}
          {!(isLoading || needsConsent) && (hasSaved || !persisted) && (
            <output aria-live="polite" className="block rounded-md border bg-muted/30 p-4 text-sm">
              {persisted
                ? "Your choices have been saved and applied. No page refresh is needed."
                : "Your choices have been applied in this tab, but browser storage is unavailable. They may not be remembered after you close or reload this page."}
            </output>
          )}
          {saveError && (
            <p className="text-destructive text-sm" role="alert">
              {saveError}
            </p>
          )}

          <p className="text-muted-foreground text-sm leading-relaxed">
            Learn more about the services and storage we use in our{" "}
            <Link className="text-primary underline underline-offset-2" href="/privacy">
              Privacy Policy
            </Link>
            .
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
