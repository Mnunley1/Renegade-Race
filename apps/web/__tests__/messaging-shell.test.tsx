import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { LayoutWrapper } from "@/components/layout-wrapper"

const route = vi.hoisted(() => ({ pathname: "/messages" }))
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }))
vi.mock("@/components/navigation", () => ({
  Navigation: () => <nav aria-label="Primary">Navigation</nav>,
}))
vi.mock("@/components/footer", () => ({ Footer: () => <footer>Site footer</footer> }))
afterEach(cleanup)
it.each([
  "/messages",
  "/messages/conversation",
])("uses the contained messaging shell only at %s", (pathname) => {
  route.pathname = pathname
  const view = render(
    <LayoutWrapper>
      <p>Message content</p>
    </LayoutWrapper>
  )
  expect(screen.getByRole("navigation")).toBeVisible()
  expect(screen.getByRole("main")).toHaveClass("min-h-0", "flex")
  expect(screen.queryByRole("contentinfo")).toBeNull()
  expect(view.container.firstElementChild).toHaveClass("h-dvh", "overflow-hidden")
})
it.each([
  "/r/host",
  "/vehicles",
  "/messages-settings",
])("retains the site shell at %s", (pathname) => {
  route.pathname = pathname
  const view = render(
    <LayoutWrapper>
      <p>Page content</p>
    </LayoutWrapper>
  )
  expect(screen.getByRole("navigation")).toBeVisible()
  expect(screen.getByRole("contentinfo")).toBeVisible()
  expect(view.container.firstElementChild).not.toHaveClass("overflow-hidden")
})
