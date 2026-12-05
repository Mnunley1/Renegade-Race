import { afterEach, beforeEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  allowed: false,
  init: vi.fn(),
  send: vi.fn(),
  flush: vi.fn(),
  close: vi.fn(),
  setClient: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  options: { enabled: true },
}))
const client = {
  getOptions: () => state.options,
  close: state.close,
}
vi.mock("@/lib/cookie-consent", () => ({
  isDiagnosticsAllowed: () => state.allowed,
  subscribeCookieConsent: state.subscribe,
}))
vi.mock("@sentry/nextjs", () => ({
  init: state.init,
  getClient: () => client,
  getCurrentScope: () => ({ setClient: state.setClient }),
  makeFetchTransport: () => ({ send: state.send, flush: state.flush }),
}))
type TestOptions = {
  sendDefaultPii: boolean
  sendClientReports: boolean
  autoSessionTracking: boolean
  integrations: (defaults: Array<{ name: string }>) => Array<{ name: string }>
  beforeBreadcrumb: () => unknown
  beforeSend: (event: Record<string, unknown>) => Record<string, unknown> | null
  transport: (options: unknown) => {
    send: (value: unknown) => Promise<unknown>
    flush: () => Promise<unknown>
  }
}
function initOptions(): TestOptions {
  return state.init.mock.calls[0]?.[0] as TestOptions
}
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.doUnmock("@/sentry.client.config")
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://synthetic.invalid/sentry")
  vi.stubEnv("NODE_ENV", "test")
  state.allowed = false
  state.options = { enabled: true }
  state.init.mockReturnValue(client)
  state.send.mockResolvedValue({ statusCode: 200 })
  state.flush.mockResolvedValue(true)
  state.close.mockResolvedValue(true)
  state.subscribe.mockImplementation(() => state.unsubscribe)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.doUnmock("@/sentry.client.config")
})

it("does not initialize browser diagnostics without explicit consent and a DSN", async () => {
  const config = await import("@/sentry.client.config")
  config.initSentry()
  expect(state.init).not.toHaveBeenCalled()
  state.allowed = true
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "")
  config.initSentry()
  expect(state.init).not.toHaveBeenCalled()
})

it("disables replay/tracing and strips request, user and application context from error events", async () => {
  state.allowed = true
  const config = await import("@/sentry.client.config")
  config.initSentry()
  config.initSentry()
  expect(state.init).toHaveBeenCalledOnce()
  const options = initOptions()
  expect(options.sendDefaultPii).toBe(false)
  expect(options.sendClientReports).toBe(false)
  expect(options.autoSessionTracking).toBe(false)
  expect(options).not.toHaveProperty("tracesSampleRate")
  expect(options).not.toHaveProperty("replaysSessionSampleRate")
  expect(
    options.integrations([
      { name: "GlobalHandlers" },
      { name: "BrowserTracing" },
      { name: "Replay" },
      { name: "HttpContext" },
    ])
  ).toEqual([{ name: "GlobalHandlers" }])
  expect(options.beforeBreadcrumb()).toBeNull()
  const event = options.beforeSend({
    message: "Synthetic error",
    user: { id: "synthetic" },
    request: { cookie: "synthetic" },
    extra: { input: "synthetic" },
    breadcrumbs: ["synthetic"],
    contexts: { app: "synthetic" },
  })
  expect(event?.message).toBe("Synthetic error")
  for (const key of ["user", "request", "extra", "breadcrumbs", "contexts"])
    expect(event?.[key]).toBeUndefined()
})

it("rechecks consent at event capture, envelope dispatch and flush", async () => {
  state.allowed = true
  const config = await import("@/sentry.client.config")
  config.initSentry()
  const options = initOptions()
  const transport = options.transport({})
  await transport.send("authorized synthetic envelope")
  expect(state.send).toHaveBeenCalledOnce()
  state.allowed = false
  expect(options.beforeSend({ message: "Must not leave the browser" })).toBeNull()
  await transport.send("revoked synthetic envelope")
  await transport.flush()
  expect(state.send).toHaveBeenCalledOnce()
  expect(state.flush).not.toHaveBeenCalled()
})

it("permanently revokes an old SDK client even after a later fresh opt-in", async () => {
  state.allowed = true
  const config = await import("@/sentry.client.config")
  config.initSentry()
  const old = initOptions()
  const oldTransport = old.transport({})
  config.disableSentry()
  expect(state.options.enabled).toBe(false)
  expect(state.setClient).toHaveBeenCalledWith(undefined)
  expect(state.close).toHaveBeenCalledWith(1)
  state.allowed = true
  config.initSentry()
  expect(state.init).toHaveBeenCalledTimes(2)
  expect(old.beforeSend({ message: "old pending event" })).toBeNull()
  await oldTransport.send("old pending envelope")
  expect(state.send).not.toHaveBeenCalled()
})

it("does not start a lazy-imported SDK if consent is revoked before the import finishes", async () => {
  state.allowed = true
  let finish!: () => void
  const ready = new Promise<void>((resolve) => {
    finish = resolve
  })
  const init = vi.fn()
  const disable = vi.fn()
  vi.doMock("@/sentry.client.config", async () => {
    await ready
    return { initSentry: init, disableSentry: disable }
  })
  const loader = await import("@/lib/sentry-loader")
  const loading = loader.loadSentry()
  state.allowed = false
  loader.stopSentry()
  finish()
  await loading
  expect(init).not.toHaveBeenCalled()
})

it("keeps optional import failure from breaking the application", async () => {
  state.allowed = true
  vi.doMock("@/sentry.client.config", () => {
    throw new Error("Synthetic optional SDK failure")
  })
  const loader = await import("@/lib/sentry-loader")
  await expect(loader.loadSentry()).resolves.toBeUndefined()
})

it("stops diagnostics immediately on subscription revocation and cleans up the subscription", async () => {
  const init = vi.fn()
  const disable = vi.fn()
  vi.doMock("@/sentry.client.config", () => ({ initSentry: init, disableSentry: disable }))
  const loader = await import("@/lib/sentry-loader")
  state.allowed = true
  await loader.loadSentry()
  expect(init).toHaveBeenCalledOnce()
  const cleanup = loader.startSentryConsentSync()
  const sync = state.subscribe.mock.calls[0]?.[0] as () => void
  state.allowed = false
  sync()
  expect(disable).toHaveBeenCalled()
  cleanup()
  expect(state.unsubscribe).toHaveBeenCalledOnce()
})
