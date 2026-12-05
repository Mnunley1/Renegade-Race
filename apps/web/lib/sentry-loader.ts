import { isDiagnosticsAllowed, subscribeCookieConsent } from "./cookie-consent"

let sdk: typeof import("../sentry.client.config") | undefined
let generation = 0

export function stopSentry() {
  generation++
  sdk?.disableSentry()
}

/** A lazy import must not turn an earlier permission into a later authorization. */
export async function loadSentry() {
  if (
    typeof window === "undefined" ||
    !process.env.NEXT_PUBLIC_SENTRY_DSN ||
    !isDiagnosticsAllowed()
  )
    return
  const requestedGeneration = generation
  try {
    const loaded = await import("../sentry.client.config")
    sdk = loaded
    if (requestedGeneration !== generation || !isDiagnosticsAllowed()) return
    loaded.initSentry()
  } catch {
    // Optional diagnostics failure must not break browsing, authentication or payment.
    stopSentry()
  }
}

export function startSentryConsentSync() {
  const sync = () => {
    if (isDiagnosticsAllowed()) void loadSentry()
    else stopSentry()
  }
  const unsubscribe = subscribeCookieConsent(sync)
  sync()
  return () => {
    unsubscribe()
    stopSentry()
  }
}
