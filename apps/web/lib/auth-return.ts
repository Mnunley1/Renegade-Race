/** URLSearchParams already decodes its value. Validate, but never decode it again for navigation. */
export function safeReturnPath(value: string | null): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//")) return "/"
  try {
    const decoded = decodeURIComponent(value)
    if (
      [...decoded].some(
        (character) =>
          character === "\\" || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
      ) ||
      decoded.startsWith("//")
    )
      return "/"
    const url = new URL(value, "https://return.invalid")
    if (url.origin !== "https://return.invalid") return "/"
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return "/"
  }
}

export type ClerkTicketContext = { ticket: string; status: string | null }

/** The ticket is opaque. Only Clerk can verify its identity and invitation. */
export function readClerkTicket(params: Pick<URLSearchParams, "get">): ClerkTicketContext | null {
  const ticket = params.get("__clerk_ticket")
  return ticket ? { ticket, status: params.get("__clerk_status") } : null
}

/** Keep the ticket in component memory while removing it from the address/history entry. */
export function stripClerkTicketFromAddress() {
  const url = new URL(window.location.href)
  url.searchParams.delete("__clerk_ticket")
  url.searchParams.delete("__clerk_status")
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
}

export function authReturnLink(
  path: string,
  returnPath: string,
  ticketContext?: ClerkTicketContext | null
): string {
  const safePath = safeReturnPath(returnPath)
  const query = new URLSearchParams()
  if (safePath !== "/") query.set("redirect_url", safePath)
  if (ticketContext) {
    query.set("__clerk_ticket", ticketContext.ticket)
    if (ticketContext.status) query.set("__clerk_status", ticketContext.status)
  }
  return query.size ? `${path}?${query}` : path
}
