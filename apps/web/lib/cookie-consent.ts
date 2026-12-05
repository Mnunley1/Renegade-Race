/** Browser consent is deliberately separate from essential authentication/session storage. */
export const COOKIE_CONSENT_KEY = "cookie-consent"
export const COOKIE_CONSENT_VERSION = "2.0"
// Product retention policy, not a statutory consent lifetime.
export const COOKIE_CONSENT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000
const CHANNEL_NAME = "renegade-cookie-consent"
const MAX_TIMER_MS = 2_147_483_647

export type CookiePreferences = Readonly<{ diagnostics: boolean; functional: boolean }>
export type ConsentSnapshot = Readonly<{
  status: "pending" | "saved"
  preferences: CookiePreferences
  persisted: boolean
}>
export type CookieConsentRecord = {
  version: typeof COOKIE_CONSENT_VERSION
  timestamp: number
  expiresAt: number
  preferences: CookiePreferences
}

const OFF = Object.freeze({ diagnostics: false, functional: false })
const PENDING = Object.freeze({ status: "pending", preferences: OFF, persisted: true })
const UNAVAILABLE = Object.freeze({ ...PENDING, persisted: false })
const listeners = new Set<() => void>()
let memoryRecord: CookieConsentRecord | undefined
let cachedKey = ""
let cachedSnapshot: ConsentSnapshot = PENDING
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let channel: BroadcastChannel | undefined
let listening = false

export function parseCookieConsent(value: unknown, now = Date.now()): CookieConsentRecord | null {
  if (!value || typeof value !== "object") return null
  const record = value as Partial<CookieConsentRecord>
  if (
    record.version !== COOKIE_CONSENT_VERSION ||
    typeof record.timestamp !== "number" ||
    typeof record.expiresAt !== "number" ||
    !Number.isSafeInteger(record.timestamp) ||
    !Number.isSafeInteger(record.expiresAt) ||
    record.timestamp < 0 ||
    record.timestamp > now ||
    record.expiresAt <= now ||
    record.expiresAt <= record.timestamp ||
    record.expiresAt - record.timestamp > COOKIE_CONSENT_MAX_AGE_MS ||
    !record.preferences ||
    typeof record.preferences.diagnostics !== "boolean" ||
    typeof record.preferences.functional !== "boolean"
  )
    return null
  return {
    version: COOKIE_CONSENT_VERSION,
    timestamp: record.timestamp,
    expiresAt: record.expiresAt,
    preferences: {
      diagnostics: record.preferences.diagnostics,
      functional: record.preferences.functional,
    },
  }
}

function readPersistentRecord(): { record: CookieConsentRecord | null; persisted: boolean } {
  if (typeof window === "undefined") return { record: null, persisted: true }
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_KEY)
    return { record: raw ? parseCookieConsent(JSON.parse(raw)) : null, persisted: true }
  } catch {
    return { record: null, persisted: false }
  }
}

function readStoredRecord(): { record: CookieConsentRecord | null; persisted: boolean } {
  return memoryRecord
    ? { record: parseCookieConsent(memoryRecord), persisted: false }
    : readPersistentRecord()
}

/** Stable snapshots support React subscriptions; reads never write storage or notify listeners. */
export function getCookieConsentSnapshot(): ConsentSnapshot {
  if (typeof window === "undefined") return PENDING
  const { record, persisted } = readStoredRecord()
  if (!record) return persisted ? PENDING : UNAVAILABLE
  const key = JSON.stringify([record, persisted])
  if (key !== cachedKey) {
    cachedKey = key
    cachedSnapshot = Object.freeze({
      status: "saved",
      preferences: Object.freeze({ ...record.preferences }),
      persisted,
    })
  }
  return cachedSnapshot
}

export function getServerCookieConsentSnapshot(): ConsentSnapshot {
  return PENDING
}

export function isDiagnosticsAllowed(): boolean {
  const consent = getCookieConsentSnapshot()
  return consent.status === "saved" && consent.preferences.diagnostics
}

export function isFunctionalStorageAllowed(): boolean {
  const consent = getCookieConsentSnapshot()
  return consent.status === "saved" && consent.preferences.functional
}

function scheduleExpiry() {
  if (expiryTimer !== undefined) clearTimeout(expiryTimer)
  expiryTimer = undefined
  if (listeners.size === 0) return
  const { record } = readStoredRecord()
  if (!record) return
  expiryTimer = setTimeout(notify, Math.min(record.expiresAt - Date.now(), MAX_TIMER_MS))
}

function purgeDisallowedStorage() {
  if (typeof window === "undefined") return
  if (!readPersistentRecord().record) {
    try {
      window.localStorage.removeItem(COOKIE_CONSENT_KEY)
    } catch {
      // An unreadable decision is never treated as consent.
    }
  }
  if (isFunctionalStorageAllowed()) return
  try {
    // Revocation must erase history even when its page/hook is not mounted.
    window.localStorage.removeItem("renegade-recently-viewed")
  } catch {
    // Storage denial also prevents access to the previously stored history.
  }
}

function notify() {
  purgeDisallowedStorage()
  scheduleExpiry()
  for (const listener of listeners) listener()
}

function handleStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== COOKIE_CONSENT_KEY) return
  try {
    if (event.storageArea && event.storageArea !== window.localStorage) return
  } catch {
    // Re-read below fails closed when localStorage is unavailable.
  }
  // Read the latest stored decision rather than trusting an out-of-order event's payload.
  const stored = readPersistentRecord().record
  const override = memoryRecord && parseCookieConsent(memoryRecord)
  if (override && stored && stored.timestamp < override.timestamp) return
  if (override && stored && stored.timestamp === override.timestamp) {
    const sameChoices =
      stored.preferences.diagnostics === override.preferences.diagnostics &&
      stored.preferences.functional === override.preferences.functional
    if (!sameChoices) {
      memoryRecord = {
        ...override,
        preferences: {
          diagnostics: override.preferences.diagnostics && stored.preferences.diagnostics,
          functional: override.preferences.functional && stored.preferences.functional,
        },
      }
      notify()
      return
    }
  }
  memoryRecord = undefined
  notify()
}

function handleBroadcast(event: MessageEvent<unknown>) {
  const incoming = parseCookieConsent(event.data)
  if (!incoming) return
  const current = readStoredRecord().record
  if (!current && (incoming.preferences.diagnostics || incoming.preferences.functional)) return
  if (current && incoming.timestamp < current.timestamp) return
  // Broadcasts may revoke consent even if storage is blocked. They cannot expand a
  // tab's permissions beyond its latest readable or explicitly saved decision.
  const synchronized = {
    ...incoming,
    preferences: {
      diagnostics: !!current?.preferences.diagnostics && incoming.preferences.diagnostics,
      functional: !!current?.preferences.functional && incoming.preferences.functional,
    },
  }
  try {
    const stored = window.localStorage.getItem(COOKIE_CONSENT_KEY)
    memoryRecord = stored === JSON.stringify(synchronized) ? undefined : synchronized
  } catch {
    memoryRecord = synchronized
  }
  notify()
}

export function subscribeCookieConsent(listener: () => void): () => void {
  listeners.add(listener)
  if (typeof window !== "undefined" && !listening) {
    listening = true
    window.addEventListener("storage", handleStorage)
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME)
        channel.addEventListener("message", handleBroadcast)
      } catch {
        // Storage events still synchronize browsers without BroadcastChannel support.
      }
    }
  }
  purgeDisallowedStorage()
  scheduleExpiry()
  return () => {
    listeners.delete(listener)
    if (listeners.size !== 0 || !listening) return
    window.removeEventListener("storage", handleStorage)
    listening = false
    channel?.close()
    channel = undefined
    if (expiryTimer !== undefined) clearTimeout(expiryTimer)
    expiryTimer = undefined
  }
}

export function saveCookiePreferences(preferences: CookiePreferences): void {
  if (typeof window === "undefined") return
  // Public callers cannot persist invalid runtime values through TypeScript casts.
  if (
    typeof preferences?.diagnostics !== "boolean" ||
    typeof preferences?.functional !== "boolean"
  ) {
    throw new TypeError("Cookie preferences must contain boolean choices")
  }
  const now = Date.now()
  const record: CookieConsentRecord = {
    version: COOKIE_CONSENT_VERSION,
    timestamp: now,
    expiresAt: now + COOKIE_CONSENT_MAX_AGE_MS,
    preferences: { diagnostics: preferences.diagnostics, functional: preferences.functional },
  }
  try {
    const serialized = JSON.stringify(record)
    window.localStorage.setItem(COOKIE_CONSENT_KEY, serialized)
    memoryRecord =
      window.localStorage.getItem(COOKIE_CONSENT_KEY) === serialized ? undefined : record
  } catch {
    memoryRecord = record
    try {
      // If removals remain available, do not leave a stale persisted grant behind.
      window.localStorage.removeItem(COOKIE_CONSENT_KEY)
    } catch {
      // The UI explains that this explicit choice applies only to the current tab.
    }
  }
  notify()
  try {
    channel?.postMessage(record)
  } catch {
    // Current-tab consent remains effective even if cross-tab messaging is unavailable.
  }
}
