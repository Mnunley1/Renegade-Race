"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import {
  getCookieConsentSnapshot,
  getServerCookieConsentSnapshot,
  saveCookiePreferences,
  subscribeCookieConsent,
} from "@/lib/cookie-consent"

export type CookieConsentStatus = "pending" | "accepted" | "rejected" | null

const acceptCookies = () => saveCookiePreferences({ diagnostics: true, functional: true })
const rejectCookies = () => saveCookiePreferences({ diagnostics: false, functional: false })

export function useCookieConsent() {
  const snapshot = useSyncExternalStore(
    subscribeCookieConsent,
    getCookieConsentSnapshot,
    getServerCookieConsentSnapshot
  )
  const [isLoading, setIsLoading] = useState(true)
  useEffect(() => setIsLoading(false), [])
  const hasConsented = snapshot.status === "saved" && snapshot.preferences.diagnostics
  const hasRejected =
    snapshot.status === "saved" &&
    !snapshot.preferences.diagnostics &&
    !snapshot.preferences.functional
  let consentStatus: CookieConsentStatus = "pending"
  if (snapshot.status === "saved") consentStatus = hasConsented ? "accepted" : "rejected"

  return {
    snapshot,
    preferences: snapshot.preferences,
    persisted: snapshot.persisted,
    consentStatus,
    isLoading,
    hasConsented,
    hasRejected,
    needsConsent: snapshot.status === "pending",
    savePreferences: saveCookiePreferences,
    acceptCookies,
    rejectCookies,
  }
}
