import * as Sentry from "@sentry/nextjs"
import { isDiagnosticsAllowed } from "@/lib/cookie-consent"

let current: { disable: () => void } | undefined

/** Browser diagnostics are optional. Each client has an irreversible revocation gate. */
export function initSentry() {
  if (
    typeof window === "undefined" ||
    !process.env.NEXT_PUBLIC_SENTRY_DSN ||
    !isDiagnosticsAllowed() ||
    current
  )
    return

  let active = true
  const allowed = () => active && isDiagnosticsAllowed()
  let client: ReturnType<typeof Sentry.init>
  const session = {
    disable() {
      active = false
      if (!client) return
      client.getOptions().enabled = false
      if (Sentry.getClient() === client) Sentry.getCurrentScope().setClient(undefined)
      // Do not revive this client's pending events after a later opt-in.
      void Promise.resolve(client.close(1)).catch(() => undefined)
    },
  }
  current = session
  try {
    client = Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      sendDefaultPii: false,
      sendClientReports: false,
      autoSessionTracking: false,
      // Next.js adds BrowserTracing by default, even with a zero sampling rate.
      // Keep only error-handling integrations; omit all tracing options entirely.
      integrations: (defaults) =>
        defaults.filter((integration) =>
          [
            "InboundFilters",
            "FunctionToString",
            "BrowserApiErrors",
            "GlobalHandlers",
            "LinkedErrors",
            "Dedupe",
            "NextjsClientStackFrameNormalization",
          ].includes(integration.name)
        ),
      debug: false,
      // Session Replay is deliberately not installed or started.
      beforeBreadcrumb: () => null,
      beforeSend(event) {
        if (!allowed()) return null
        if (
          process.env.NODE_ENV === "development" &&
          process.env.NEXT_PUBLIC_SENTRY_DEBUG !== "true"
        )
          return null
        // Do not attach request credentials, form data, user profiles or application context.
        event.user = undefined
        event.request = undefined
        event.extra = undefined
        event.breadcrumbs = undefined
        event.contexts = undefined
        return event
      },
      transport(
        options: Parameters<typeof Sentry.makeFetchTransport>[0]
      ): ReturnType<typeof Sentry.makeFetchTransport> {
        const transport = Sentry.makeFetchTransport(options)
        return {
          send(envelope) {
            // Recheck at dispatch, not only at SDK startup or event capture.
            if (!allowed()) return Promise.resolve({ statusCode: 200 })
            return transport.send(envelope)
          },
          flush(timeout) {
            if (!allowed()) return Promise.resolve(true)
            return transport.flush(timeout)
          },
        }
      },
    })
  } catch (error) {
    session.disable()
    if (current === session) current = undefined
    throw error
  }
  if (!client) {
    session.disable()
    if (current === session) current = undefined
  }
}

export function disableSentry() {
  const previous = current
  current = undefined
  previous?.disable()
}
