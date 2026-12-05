import { afterEach, beforeEach, expect, it, vi } from "vitest"

const now = Date.UTC(2026, 11, 4)
const maxAge = 180 * 24 * 60 * 60 * 1000
const subscriptions: Array<() => void> = []
const channels: TestChannel[] = []
class TestChannel {
  listener?: (event: MessageEvent<unknown>) => void
  postMessage = vi.fn()
  close = vi.fn()
  constructor(_name: string) {
    channels.push(this)
  }
  addEventListener(_type: string, listener: (event: MessageEvent<unknown>) => void) {
    this.listener = listener
  }
  deliver(data: unknown) {
    this.listener?.({ data } as MessageEvent<unknown>)
  }
}
function record(preferences = { diagnostics: true, functional: true }, timestamp = now) {
  return { version: "2.0", timestamp, expiresAt: timestamp + maxAge, preferences }
}
async function consent() {
  return await import("@/lib/cookie-consent")
}
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(now)
  window.localStorage.clear()
  channels.length = 0
  vi.stubGlobal("BroadcastChannel", TestChannel)
})
afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) unsubscribe()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("defaults both optional categories off and preserves essential session storage", async () => {
  const c = await consent()
  localStorage.setItem("essential-session", "retained")
  localStorage.setItem("renegade-recently-viewed", "legacy history")
  expect(c.getCookieConsentSnapshot()).toEqual({
    status: "pending",
    preferences: { diagnostics: false, functional: false },
    persisted: true,
  })
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(c.isFunctionalStorageAllowed()).toBe(false)
  expect(c.getServerCookieConsentSnapshot().status).toBe("pending")
  subscriptions.push(c.subscribeCookieConsent(vi.fn()))
  expect(localStorage.getItem("renegade-recently-viewed")).toBeNull()
  expect(localStorage.getItem("essential-session")).toBe("retained")
})

it.each([
  { version: "1.0" },
  { timestamp: now + 1 },
  { timestamp: -1 },
  { timestamp: 1.5 },
  { expiresAt: now },
  { expiresAt: now + maxAge + 1 },
  { preferences: { diagnostics: "true", functional: true } },
  { preferences: { diagnostics: true } },
])("rejects invalid or stale consent records: %j", async (override) => {
  const c = await consent()
  expect(c.parseCookieConsent({ ...record(), ...override })).toBeNull()
})

it("does not silently migrate legacy acceptance or malformed storage into permission", async () => {
  const c = await consent()
  for (const raw of ["accepted", JSON.stringify({ status: "accepted", version: "1.0" }), "{"]) {
    localStorage.setItem(c.COOKIE_CONSENT_KEY, raw)
    expect(c.isDiagnosticsAllowed()).toBe(false)
    expect(c.isFunctionalStorageAllowed()).toBe(false)
  }
})

it("persists separate explicit choices and returns stable, immutable snapshots", async () => {
  const c = await consent()
  const notify = vi.fn()
  subscriptions.push(c.subscribeCookieConsent(notify))
  c.saveCookiePreferences({ diagnostics: true, functional: false })
  expect(c.isDiagnosticsAllowed()).toBe(true)
  expect(c.isFunctionalStorageAllowed()).toBe(false)
  const snapshot = c.getCookieConsentSnapshot()
  expect(c.getCookieConsentSnapshot()).toBe(snapshot)
  expect(Object.isFrozen(snapshot.preferences)).toBe(true)
  expect(snapshot.persisted).toBe(true)
  expect(notify).toHaveBeenCalledOnce()
  expect(JSON.parse(localStorage.getItem(c.COOKIE_CONSENT_KEY) || "null")).toEqual(
    record({ diagnostics: true, functional: false })
  )
})

it("revokes optional history without removing unrelated essential keys", async () => {
  const c = await consent()
  subscriptions.push(c.subscribeCookieConsent(vi.fn()))
  c.saveCookiePreferences({ diagnostics: true, functional: true })
  localStorage.setItem("renegade-recently-viewed", "history")
  localStorage.setItem("essential-session", "retained")
  c.saveCookiePreferences({ diagnostics: false, functional: false })
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(localStorage.getItem("renegade-recently-viewed")).toBeNull()
  expect(localStorage.getItem("essential-session")).toBe("retained")
})

it("applies an explicit tab-only choice if persistence fails and erases a stale grant", async () => {
  const c = await consent()
  localStorage.setItem(c.COOKIE_CONSENT_KEY, JSON.stringify(record()))
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  c.saveCookiePreferences({ diagnostics: false, functional: false })
  expect(c.getCookieConsentSnapshot()).toEqual({
    status: "saved",
    preferences: { diagnostics: false, functional: false },
    persisted: false,
  })
  expect(localStorage.getItem(c.COOKIE_CONSENT_KEY)).toBeNull()
})

it("fails closed when storage is unreadable but allows an explicit current-tab decision", async () => {
  const c = await consent()
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  expect(c.isDiagnosticsAllowed()).toBe(false)
  c.saveCookiePreferences({ diagnostics: false, functional: true })
  expect(c.isFunctionalStorageAllowed()).toBe(true)
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(c.getCookieConsentSnapshot().persisted).toBe(false)
})

it("synchronizes revocation from the latest persistent value rather than an old event payload", async () => {
  const c = await consent()
  const notify = vi.fn()
  subscriptions.push(c.subscribeCookieConsent(notify))
  c.saveCookiePreferences({ diagnostics: true, functional: true })
  localStorage.setItem("renegade-recently-viewed", "history")
  localStorage.setItem(
    c.COOKIE_CONSENT_KEY,
    JSON.stringify(record({ diagnostics: false, functional: false }))
  )
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: c.COOKIE_CONSENT_KEY,
      newValue: JSON.stringify(record()),
      storageArea: localStorage,
    })
  )
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(localStorage.getItem("renegade-recently-viewed")).toBeNull()
  expect(notify).toHaveBeenCalledTimes(2)
})

it("ignores session-storage events and never expands permissions from a broadcast", async () => {
  const c = await consent()
  subscriptions.push(c.subscribeCookieConsent(vi.fn()))
  localStorage.setItem(
    c.COOKIE_CONSENT_KEY,
    JSON.stringify(record({ diagnostics: false, functional: false }))
  )
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: c.COOKIE_CONSENT_KEY,
      newValue: JSON.stringify(record()),
      storageArea: sessionStorage,
    })
  )
  channels[0]?.deliver(record())
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(c.isFunctionalStorageAllowed()).toBe(false)
})

it("broadcasts revoke even if storage is blocked and later stale grants cannot revive permission", async () => {
  const c = await consent()
  subscriptions.push(c.subscribeCookieConsent(vi.fn()))
  c.saveCookiePreferences({ diagnostics: true, functional: true })
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  channels[0]?.deliver(record({ diagnostics: false, functional: false }))
  channels[0]?.deliver(record())
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(c.isFunctionalStorageAllowed()).toBe(false)
})

it("expires opted-in choices and purges history without a page reload", async () => {
  const c = await consent()
  const notify = vi.fn()
  subscriptions.push(c.subscribeCookieConsent(notify))
  c.saveCookiePreferences({ diagnostics: true, functional: true })
  localStorage.setItem("renegade-recently-viewed", "history")
  vi.advanceTimersByTime(maxAge)
  expect(c.isDiagnosticsAllowed()).toBe(false)
  expect(c.getCookieConsentSnapshot().status).toBe("pending")
  expect(localStorage.getItem("renegade-recently-viewed")).toBeNull()
  expect(notify.mock.calls.length).toBeGreaterThan(1)
})

it("rejects nonboolean runtime choices rather than recording a coerced grant", async () => {
  const c = await consent()
  expect(() => c.saveCookiePreferences({ diagnostics: "true", functional: true } as never)).toThrow(
    TypeError
  )
  expect(c.isDiagnosticsAllowed()).toBe(false)
})
