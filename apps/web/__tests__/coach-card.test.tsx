import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { CoachCard } from "@/components/coach-card"

vi.mock("next/image", () => ({
  default: ({ fill: _fill, ...props }: ComponentProps<"img"> & { fill?: boolean }) => (
    <img {...props} alt={props.alt ?? ""} />
  ),
}))
afterEach(cleanup)
const base = {
  id: "coach-one",
  name: "Morgan Reyes",
  location: "Austin, TX",
  bio: "Patient coaching for your next track day",
  specialties: ["HPDE", "GT3", "Endurance", "Data analysis"],
}

it("uses one profile link with no nested button and an initials fallback", () => {
  const view = render(<CoachCard {...base} />)
  const link = screen.getByRole("link")
  expect(link).toHaveAttribute("href", "/coaches/coach-one")
  expect(screen.getAllByRole("link")).toHaveLength(1)
  expect(screen.queryByRole("button")).toBeNull()
  expect(link.querySelector("a,button,input")).toBeNull()
  expect(screen.getByText("MR")).toBeVisible()
  expect(screen.getByText("No reviews yet")).toBeVisible()
  expect(screen.getByText("HPDE")).toBeVisible()
  expect(screen.getByText("GT3")).toBeVisible()
  expect(screen.getByText("+2 more")).toBeVisible()
  expect(view.container.textContent).not.toContain("Verified coach")
})

it.each([
  { hourlyRate: 12345, halfDayRate: 55000, fullDayRate: 90000, amount: "$123.45", unit: "/ hour" },
  { hourlyRate: 0, halfDayRate: 55000, amount: "$0.00", unit: "/ hour" },
  { halfDayRate: 55025, fullDayRate: 90000, amount: "$550.25", unit: "/ half-day" },
  { fullDayRate: 90001, amount: "$900.01", unit: "/ full-day" },
])("preserves rate precedence and exact cents for $amount $unit", ({ amount, unit, ...rates }) => {
  render(<CoachCard {...base} {...rates} />)
  expect(screen.getByText(amount)).toBeVisible()
  expect(screen.getByText(unit)).toBeVisible()
  expect(screen.queryByText("Contact for rates")).toBeNull()
})

it("does not invent a price when all rates are absent", () => {
  render(<CoachCard {...base} />)
  expect(screen.getByText("Contact for rates")).toBeVisible()
  expect(screen.queryByText("From")).toBeNull()
})

it.each([
  "pending",
  "rejected",
  undefined,
] as const)("does not show a verification claim for %s", (verificationStatus) => {
  render(<CoachCard {...base} verificationStatus={verificationStatus} />)
  expect(screen.queryByText("Verified coach")).toBeNull()
})

it("retains verified status, category, experience, headline and actual review count", () => {
  render(
    <CoachCard
      {...base}
      headline="GT3 racecraft and data analysis"
      racingType="both"
      rating={4.8}
      reviewCount={7}
      verificationStatus="verified"
      yearsExperience={12}
    />
  )
  expect(screen.getByText("Verified coach")).toBeVisible()
  expect(screen.getByText("Real + Sim")).toBeVisible()
  expect(screen.getByText("12+ years of experience")).toBeVisible()
  expect(screen.getByText("GT3 racecraft and data analysis")).toBeVisible()
  expect(screen.getByText("4.8")).toBeVisible()
  expect(screen.getByText("(7 reviews)")).toBeVisible()
  expect(screen.queryByText("No reviews yet")).toBeNull()
})

it("retains supplied photos and uses initials if an image fails", () => {
  render(<CoachCard {...base} avatarUrl="https://public.example.test/coach.jpg" />)
  const photo = screen.getByRole("img", { name: base.name })
  expect(photo).toHaveAttribute("src", "https://public.example.test/coach.jpg")
  fireEvent.error(photo)
  expect(screen.getByText("MR")).toBeVisible()
})

it("retains long public names, headlines and locations without truncating facts", () => {
  const name = "AlexandertheGreatTrackInstructor LongPublicName"
  const headline = "Extensive racecraft instruction for sprint and endurance drivers at every stage"
  const location = "A very long public location, North Carolina"
  render(
    <CoachCard
      {...base}
      headline={headline}
      location={location}
      name={name}
      specialties={["A very long specialty name for endurance racecraft"]}
      yearsExperience={0}
    />
  )
  expect(screen.getByRole("heading", { name })).toHaveTextContent(name)
  expect(screen.getByText(location)).toHaveTextContent(location)
  expect(screen.getByText(headline)).toHaveTextContent(headline)
  expect(screen.getByText("0+ years of experience")).toBeVisible()
  expect(screen.queryByText("+2 more")).toBeNull()
})
