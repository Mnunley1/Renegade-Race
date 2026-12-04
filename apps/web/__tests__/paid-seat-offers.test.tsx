import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PaidSeatOfferDetail, PaidSeatOffers } from "@/components/grid/paid-seat-offers"
import type { Id } from "@/lib/convex"

vi.mock("@/components/grid/paid-seat-checkout", () => ({
  PaidSeatCheckout: ({ offerId }: { offerId: string }) => (
    <section aria-label="Seat checkout" data-offer-id={offerId}>
      Checkout requires a verified payable agreement.
    </section>
  ),
}))
vi.mock("@/components/grid/paid-seat-refund-status", () => ({ PaidSeatRefundStatus: () => null }))
const FINANCIAL_ACTION = /pay|sign|accept|book/i
const NO_RESERVED_SEAT = /No seat is reserved/
const state = vi.hoisted(() => ({
  ready: true,
  key: "first",
  query: vi.fn(),
  mutate: vi.fn(),
  approve: vi.fn(),
  workspace: {} as Record<string, unknown>,
  detail: {} as Record<string, unknown>,
  catalog: [] as Record<string, unknown>[],
}))
vi.mock("@/hooks/useAccountAuth", () => ({
  useAccountAuth: () => ({
    isReady: state.ready,
    isSignedIn: true,
    isLoading: !state.ready,
    user: { id: "driver" },
    accountKey: state.key,
  }),
  useAccountActivity: () => () => true,
}))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(fn)
    state.query(name, args)
    if (args === "skip") return
    if (name === "grid:workspace") return { teams: [{ _id: "team", name: "Test team" }] }
    if (name === "paidSeatOffers:mine") return []
    if (name === "paidSeatOffers:catalog") return state.catalog
    if (name === "paidSeatOffers:workspace") return state.workspace
    if (name === "paidSeatOffers:get") return state.detail
    throw new Error(name)
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(fn) === "paidSeatInventory:approve" ? state.approve : state.mutate,
}))
const terms = {
  title: "Endurance seat",
  description: "A synthetic event seat",
  seatCount: 2,
  priceCents: 10000,
  minimumExperience: "advanced",
  eligibility: "Race license",
  entitlement: "One stint",
  inclusions: "Fuel and tires",
  exclusions: "Travel",
  mandatoryChargesResolved: true,
}
const context = {
  teamName: "Test team",
  eventName: "June race",
  venue: "Test track",
  carMake: "Test",
  carModel: "Car",
  checkInAt: Date.parse("2099-06-01T12:00:00Z"),
  timeZone: "America/New_York",
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED", "true")
  state.catalog = []
  state.ready = true
  state.key = "first"
  state.query.mockClear()
  state.mutate.mockReset().mockResolvedValue({ offerId: "offer" })
  state.approve.mockReset().mockResolvedValue({ status: "held" })
  state.workspace = {
    cars: [{ _id: "car", raceEventId: "race", make: "Test", model: "Car" }],
    teamEvents: [{ _id: "event", title: "June race", date: "2099-06-01" }],
    listings: [
      {
        _id: "listing",
        teamCarId: "car",
        teamEventId: "event",
        revision: 2,
        status: "published",
        version: { terms, context },
      },
    ],
    offers: [
      { _id: "offer", listingId: "listing", driverId: "driver", revision: 3, status: "proposed" },
    ],
    inquiries: [
      {
        conversationId: "inquiry",
        driverId: "driver",
        driverName: "Test driver",
        eventTitle: "June race",
      },
    ],
    applications: [],
    drivers: [
      { profileId: "profile", driverId: "driver", name: "Test driver", experience: "advanced" },
    ],
  }
  state.detail = {
    _id: "offer",
    revision: 2,
    status: "proposed",
    conversationIds: ["inquiry"],
    history: [
      {
        _id: "v1",
        revision: 1,
        current: false,
        legalSellerName: "Verified seller",
        driverAccountName: "Driver",
        terms,
        context,
        quote: { priceCents: 10000, cardFeeCents: 330, totalCents: 10330 },
      },
      {
        _id: "v2",
        revision: 2,
        current: true,
        legalSellerName: "Verified seller",
        driverAccountName: "Driver",
        terms: { ...terms, priceCents: 20000 },
        context,
        quote: { priceCents: 20000, cardFeeCents: 629, totalCents: 20629 },
      },
    ],
  }
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})
it("makes no backend calls while the separate offers flag is disabled", () => {
  vi.stubEnv("NEXT_PUBLIC_PAID_SEAT_OFFERS_ENABLED", "false")
  render(
    <>
      <PaidSeatOffers />
      <PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />
    </>
  )
  expect(state.query).not.toHaveBeenCalled()
  expect(
    screen.getAllByText("Versioned seat offers are not available in this environment yet.")
  ).toHaveLength(2)
})
it("waits for the account boundary before accessing private offers", () => {
  state.ready = false
  render(<PaidSeatOffers />)
  expect(state.query).not.toHaveBeenCalled()
  expect(state.mutate).not.toHaveBeenCalled()
})
it("displays immutable version totals and no payment, signing or acceptance actions", () => {
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getByText("$103.30")).toBeVisible()
  expect(screen.getByText("$206.29")).toBeVisible()
  expect(screen.getByText("Historical version — unavailable for new actions")).toBeVisible()
  expect(screen.getByText("Current proposal")).toBeVisible()
  expect(screen.getByRole("link", { name: "Open original inquiry" })).toHaveAttribute(
    "href",
    "/messages/inquiry"
  )
  expect(screen.queryByRole("button", { name: FINANCIAL_ACTION })).toBeNull()
  expect(screen.getByText(NO_RESERVED_SEAT)).toBeVisible()
})
it("issues explicitly from an inquiry with the current listing and canonical driver revision", async () => {
  render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Published listing"), { target: { value: "listing" } })
  fireEvent.change(screen.getByLabelText("Driver or inquiry"), {
    target: { value: "inquiry:inquiry" },
  })
  fireEvent.change(screen.getByLabelText("Team eligibility verification"), {
    target: { value: "License checked by team" },
  })
  expect(state.mutate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Issue proposal for review" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledWith({
      listingId: "listing",
      listingRevision: 2,
      expectedOfferRevision: 3,
      source: { kind: "inquiry", conversationId: "inquiry" },
      eligibilityEvidence: "License checked by team",
    })
  )
  expect(screen.getByRole("link", { name: "Review the issued offer →" })).toHaveAttribute(
    "href",
    "/motorsports/offers/offer"
  )
})
it("requires an explicit check-in offset before saving a dollar-denominated draft", async () => {
  render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Offer car"), { target: { value: "car" } })
  fireEvent.change(screen.getByLabelText("Offer calendar event"), { target: { value: "event" } })
  fireEvent.change(screen.getByLabelText("Full seat price (USD)"), { target: { value: "100.00" } })
  fireEvent.change(screen.getByLabelText("Check-in timestamp"), { target: { value: "2099-06-01" } })
  fireEvent.submit(screen.getByRole("form", { name: "Paid-seat listing" }))
  expect(screen.getByRole("alert")).toHaveTextContent("explicit check-in timestamp")
  expect(state.mutate).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText("Check-in timestamp"), {
    target: { value: "2099-06-01T08:00:00-04:00" },
  })
  fireEvent.change(screen.getByLabelText("Event timezone"), {
    target: { value: "America/New_York" },
  })
  fireEvent.submit(screen.getByRole("form", { name: "Paid-seat listing" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 0,
        checkInAt: Date.parse("2099-06-01T12:00:00Z"),
        terms: expect.objectContaining({ priceCents: 10000 }),
      })
    )
  )
})
it("clears team selection and draft state when account context changes", () => {
  const view = render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  fireEvent.change(screen.getByLabelText("Listing title"), { target: { value: "Private draft" } })
  state.key = "second"
  view.rerender(<PaidSeatOffers />)
  expect(screen.getByLabelText("Offer team")).toHaveValue("")
  expect(screen.queryByLabelText("Listing title")).toBeNull()
})

it("discloses the complete discovery quote and links to the existing inquiry flow", () => {
  state.catalog = [
    {
      _id: "listing",
      teamId: "team",
      terms,
      context,
      announcementId: "announcement",
      cardFeeCents: 330,
      totalCents: 10330,
    },
  ]
  render(<PaidSeatOffers />)
  expect(screen.getByText("$103.30")).toBeVisible()
  expect(screen.getByRole("link", { name: "View announcement and inquire" })).toHaveAttribute(
    "href",
    "/motorsports/seats/announcement"
  )
  expect(state.mutate).not.toHaveBeenCalled()
})
it("keeps the loaded edit revision when another manager changes the listing", async () => {
  const view = render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  fireEvent.click(screen.getByRole("button", { name: "Edit new revision" }))
  const data = state.workspace as { listings: { revision: number }[] }
  data.listings[0]!.revision = 3
  view.rerender(<PaidSeatOffers />)
  fireEvent.submit(screen.getByRole("form", { name: "Paid-seat listing" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 2 }))
  )
})

it("allows the named driver to withdraw an unpaid proposal using its current revision", async () => {
  state.detail.canWithdraw = true
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(state.mutate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Withdraw proposal" }))
  await waitFor(() =>
    expect(state.mutate).toHaveBeenCalledWith({ offerId: "offer", expectedRevision: 2 })
  )
  expect(
    screen.getByText(
      "Withdraws this unpaid proposal, releases its inventory hold and preserves its history. No refund or payment is initiated."
    )
  ).toBeVisible()
})
it("hides withdrawal when the server disallows action on a historical or withdrawn proposal", () => {
  state.detail.canWithdraw = false
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.queryByRole("button", { name: "Withdraw proposal" })).toBeNull()
})
it("shows seller allocation only when authorized by the backend", () => {
  const detail = state.detail as {
    canViewSellerQuote?: boolean
    history: { quote: Record<string, unknown> }[]
  }
  for (const version of detail.history)
    Object.assign(version.quote, { platformFeeCents: 500, sellerNetCents: 9500 })
  detail.canViewSellerQuote = false
  const view = render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.queryByText("Seller allocation")).toBeNull()
  detail.canViewSellerQuote = true
  view.rerender(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getAllByText("Seller allocation")).toHaveLength(2)
  expect(screen.getAllByText("$95.00")).toHaveLength(2)
})
it("labels cars with their explicit endurance event to distinguish matching models", () => {
  const data = state.workspace as { cars: Record<string, unknown>[] }
  Object.assign(data.cars[0]!, {
    eventName: "June race",
    startDate: "2099-06-01",
    endDate: "2099-06-02",
  })
  render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  expect(
    screen.getByRole("option", { name: "Test Car · June race · 2099-06-01–2099-06-02" })
  ).toBeVisible()
})

it("allows only server-authorized managers to explicitly approve inventory at the current revision", async () => {
  const view = render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.queryByRole("button", { name: "Approve seat / waitlist" })).toBeNull()
  state.detail.canApproveInventory = true
  view.rerender(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(state.approve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Approve seat / waitlist" }))
  await waitFor(() =>
    expect(state.approve).toHaveBeenCalledWith({ offerId: "offer", expectedRevision: 2 })
  )
  expect(screen.queryByRole("button", { name: FINANCIAL_ACTION })).toBeNull()
})
it("shows a held seat and its exact event-timezone deadline without promising checkout", () => {
  state.detail.inventory = {
    status: "held",
    holdsInventory: true,
    expiresAt: Date.parse("2099-05-31T12:00:00Z"),
  }
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getByRole("status")).toHaveTextContent("Seat held temporarily")
  expect(screen.getByRole("status")).toHaveTextContent("May 31, 2099, 8:00 AM (America/New_York)")
  expect(screen.getByRole("status")).toHaveTextContent("up to 48 hours, capped at event check-in")
  expect(screen.queryByText(NO_RESERVED_SEAT)).toBeNull()
  expect(screen.queryByRole("button", { name: FINANCIAL_ACTION })).toBeNull()
})
it.each([
  ["waitlisted", "Waitlisted. No seat is reserved"],
  ["ready", "fresh team approval is required"],
  ["released", "Inventory released"],
  ["expired", "Inventory window expired"],
])("discloses %s inventory without promising a reserved seat", (status, message) => {
  state.detail.inventory = { status, holdsInventory: false }
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getByRole("status")).toHaveTextContent(message)
  expect(screen.queryByRole("button", { name: "Approve seat / waitlist" })).toBeNull()
  expect(state.approve).not.toHaveBeenCalled()
})
it("treats an elapsed held deadline as expired without automatically mutating inventory", () => {
  state.detail.inventory = { status: "held", holdsInventory: true, expiresAt: 1 }
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getByRole("status")).toHaveTextContent("Inventory window expired")
  expect(screen.getByRole("status")).not.toHaveTextContent("Seat held temporarily")
  expect(state.approve).not.toHaveBeenCalled()
})
it.each([
  true,
  false,
])("preserves the distinction between held and released operator-review inventory (%s)", (holdsInventory) => {
  state.detail.inventory = { status: "review", holdsInventory }
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  expect(screen.getByRole("status")).toHaveTextContent(
    holdsInventory ? "Inventory remains held" : "No seat is reserved"
  )
  expect(screen.queryByRole("button", { name: FINANCIAL_ACTION })).toBeNull()
})
it("lets authorized team managers approve from the issued-offer workspace", async () => {
  const workspace = state.workspace as { offers: Record<string, unknown>[] }
  Object.assign(workspace.offers[0]!, {
    canApproveInventory: true,
    canWithdraw: true,
    inventory: { status: "ready", holdsInventory: false },
  })
  render(<PaidSeatOffers />)
  fireEvent.change(screen.getByLabelText("Offer team"), { target: { value: "team" } })
  expect(screen.getByRole("status")).toHaveTextContent("fresh team approval is required")
  fireEvent.click(screen.getByRole("button", { name: "Approve seat / waitlist" }))
  await waitFor(() =>
    expect(state.approve).toHaveBeenCalledWith({ offerId: "offer", expectedRevision: 3 })
  )
})
it("shows a recoverable inventory error when approval races a server-side change", async () => {
  state.detail.canApproveInventory = true
  state.approve.mockRejectedValueOnce(new Error("Revision changed"))
  render(<PaidSeatOfferDetail id={"offer" as Id<"paidSeatOffers">} />)
  fireEvent.click(screen.getByRole("button", { name: "Approve seat / waitlist" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Reload the current revision")
  expect(screen.getByRole("button", { name: "Approve seat / waitlist" })).toBeEnabled()
})
