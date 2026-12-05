"use client"

import { useSyncExternalStore } from "react"
import { isFunctionalStorageAllowed, subscribeCookieConsent } from "@/lib/cookie-consent"

type RecentlyViewedItem = {
  id: string
  name: string
  image: string
  imageKey?: string
  pricePerDay: number
  viewedAt: number
}

const STORAGE_KEY = "renegade-recently-viewed"
const MAX_ITEMS = 10
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const MAX_TIMEOUT_MS = 2_147_483_647
const EMPTY_ITEMS: RecentlyViewedItem[] = []
const listeners = new Set<() => void>()
let items: RecentlyViewedItem[] = EMPTY_ITEMS
let serializedItems = "[]"
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let unsubscribeConsent: (() => void) | undefined

function validItem(value: unknown, now: number): RecentlyViewedItem | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string" ||
    !record.id ||
    typeof record.name !== "string" ||
    !record.name ||
    typeof record.image !== "string" ||
    (record.imageKey !== undefined && typeof record.imageKey !== "string") ||
    typeof record.pricePerDay !== "number" ||
    !Number.isSafeInteger(record.pricePerDay) ||
    record.pricePerDay < 0 ||
    typeof record.viewedAt !== "number" ||
    !Number.isSafeInteger(record.viewedAt) ||
    record.viewedAt > now ||
    record.viewedAt <= now - RETENTION_MS
  )
    return null

  return {
    id: record.id,
    name: record.name,
    image: record.image,
    ...(record.imageKey === undefined ? {} : { imageKey: record.imageKey }),
    pricePerDay: record.pricePerDay,
    viewedAt: record.viewedAt,
  }
}

function pruneItems(value: unknown, now = Date.now()): RecentlyViewedItem[] {
  if (!Array.isArray(value)) return EMPTY_ITEMS
  const seen = new Set<string>()
  return value
    .map((item) => validItem(item, now))
    .filter((item): item is RecentlyViewedItem => item !== null)
    .sort((a, b) => b.viewedAt - a.viewedAt)
    .filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    .slice(0, MAX_ITEMS)
}

function removeStoredHistory() {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // A denied preference still removes the in-memory history when storage is unavailable.
  }
}

function persistHistory(nextItems: RecentlyViewedItem[]) {
  if (!isFunctionalStorageAllowed()) {
    removeStoredHistory()
    return
  }
  try {
    if (nextItems.length === 0) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextItems))
  } catch {
    // Explicitly opted-in users can retain history in this document if storage is unavailable.
  }
}

function scheduleExpiry() {
  clearTimeout(expiryTimer)
  expiryTimer = undefined
  if (items.length === 0 || listeners.size === 0) return
  const nextExpiry = Math.min(...items.map((item) => item.viewedAt + RETENTION_MS))
  expiryTimer = setTimeout(
    refreshHistory,
    Math.min(MAX_TIMEOUT_MS, Math.max(1, nextExpiry - Date.now()))
  )
}

function publish(nextItems: RecentlyViewedItem[]) {
  const nextSerialized = JSON.stringify(nextItems)
  const changed = nextSerialized !== serializedItems
  if (nextItems.length === 0) items = EMPTY_ITEMS
  else if (changed) items = nextItems
  serializedItems = nextSerialized
  scheduleExpiry()
  if (changed) for (const listener of listeners) listener()
}

function refreshHistory() {
  if (!isFunctionalStorageAllowed()) {
    removeStoredHistory()
    publish(EMPTY_ITEMS)
    return
  }
  let raw: string | null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    // Prune the document's opted-in memory fallback without depending on broken storage.
    publish(pruneItems(items))
    return
  }
  let parsed: unknown
  try {
    parsed = raw ? JSON.parse(raw) : EMPTY_ITEMS
  } catch {
    removeStoredHistory()
    publish(EMPTY_ITEMS)
    return
  }
  const nextItems = pruneItems(parsed)
  if (raw && raw !== JSON.stringify(nextItems)) persistHistory(nextItems)
  publish(nextItems)
}

function onStorage(event: StorageEvent) {
  if (event.key === STORAGE_KEY || event.key === null) refreshHistory()
}

function subscribeHistory(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage)
    unsubscribeConsent = subscribeCookieConsent(refreshHistory)
    refreshHistory()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage)
      unsubscribeConsent?.()
      unsubscribeConsent = undefined
      clearTimeout(expiryTimer)
      expiryTimer = undefined
      // Remounts must re-read permitted storage rather than briefly showing old document state.
      items = EMPTY_ITEMS
      serializedItems = "[]"
    }
  }
}

function getHistorySnapshot() {
  return isFunctionalStorageAllowed() ? items : EMPTY_ITEMS
}

function getServerHistorySnapshot() {
  return EMPTY_ITEMS
}

function addItem(item: Omit<RecentlyViewedItem, "viewedAt">) {
  if (!isFunctionalStorageAllowed()) {
    refreshHistory()
    return
  }
  const nextItem = validItem({ ...item, viewedAt: Date.now() }, Date.now())
  if (!nextItem) return
  const nextItems = pruneItems([nextItem, ...items.filter((existing) => existing.id !== item.id)])
  persistHistory(nextItems)
  publish(nextItems)
}

function clearItems() {
  removeStoredHistory()
  publish(EMPTY_ITEMS)
}

export function useRecentlyViewed() {
  const currentItems = useSyncExternalStore(
    subscribeHistory,
    getHistorySnapshot,
    getServerHistorySnapshot
  )
  return { items: currentItems, addItem, clearItems }
}
