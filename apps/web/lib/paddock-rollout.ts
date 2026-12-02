/** Enable only after the selected Convex deployment has the attachment queries. */
export function paddockConnectionsEnabled() {
  return process.env.NEXT_PUBLIC_PADDOCK_CONNECTIONS_ENABLED === "true"
}
