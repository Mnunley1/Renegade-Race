import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RacingEngineerDemo } from "@/components/demo/racingengineer-demo"
import { demoDatasets, racingEngineerDemoEnabled, summarizeRaces } from "@/lib/racingengineer-demo"

vi.mock("next/image", () => ({ default: () => <span>Illustrative car photograph</span> }))
afterEach(cleanup)

describe("demo environment boundary", () => {
  it("only enables local development or the exact demo preview branch", () => {
    expect(racingEngineerDemoEnabled({ NODE_ENV: "development" })).toBe(true)
    expect(
      racingEngineerDemoEnabled({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "codex/racingengineer-demo",
      })
    ).toBe(true)
    for (const VERCEL_ENV of ["production", "development", "preview"]) {
      expect(
        racingEngineerDemoEnabled({
          VERCEL_ENV,
          VERCEL_GIT_COMMIT_REF: "main",
          NODE_ENV: "development",
        })
      ).toBe(false)
    }
    expect(
      racingEngineerDemoEnabled({
        VERCEL_ENV: "production",
        VERCEL_GIT_COMMIT_REF: "codex/racingengineer-demo",
        NODE_ENV: "development",
      })
    ).toBe(false)
    expect(racingEngineerDemoEnabled({ NODE_ENV: "production" })).toBe(false)
    expect(racingEngineerDemoEnabled({})).toBe(false)
  })
})

describe("sample statistics", () => {
  it("calculates summaries from the underlying race rows, excluding DNFs only where disclosed", () => {
    const summary = summarizeRaces(demoDatasets[0].races)
    expect(summary).toMatchObject({
      starts: 8,
      finished: 7,
      finishRate: 87.5,
      dnfs: 1,
      mechanicalDnfs: 1,
      mechanicalIssues: 2,
      podiums: 5,
    })
    expect(summary.averageFinish).toBeCloseTo(20 / 7)
    expect(summary.lapsVsWinner).toBeCloseTo(1370 / 14)
  })

  it("preserves unknown cause and mechanical history instead of treating them as a clean record", () => {
    expect(summarizeRaces(demoDatasets[1].races)).toMatchObject({
      dnfs: 3,
      mechanicalDnfs: 1,
      incidentDnfs: 1,
      unknownDnfs: 1,
      unknownMechanical: 1,
    })
    expect(summarizeRaces(demoDatasets[2].races)).toMatchObject({
      starts: 2,
      finishRate: 50,
      unknownMechanical: 2,
    })
    expect(summarizeRaces([])).toMatchObject({
      finishRate: null,
      averageFinish: null,
      lapsVsWinner: null,
    })
  })

  it("keeps fixture race data internally coherent", () => {
    for (const dataset of demoDatasets) {
      for (const row of dataset.races) {
        expect(row.winnerLaps).toBeGreaterThan(0)
        expect(row.laps).toBeLessThanOrEqual(row.winnerLaps)
        expect(row.result === "finished").toBe(row.position !== null)
        if (row.position !== null) expect(row.position).toBeLessThanOrEqual(row.field)
      }
    }
  })
})

it("switches sample scenarios and keeps transactional actions unavailable", () => {
  render(<RacingEngineerDemo />)
  expect(screen.getByText("7/8")).toBeInTheDocument()
  expect(screen.getByText("Demo — fictional team and sample results.")).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText("Explore sample history"), {
    target: { value: "limited" },
  })
  expect(screen.getByText("1/2")).toBeInTheDocument()
  expect(screen.queryByText("7/8")).not.toBeInTheDocument()
  expect(screen.getByRole("table")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Booking unavailable in demo" })).toBeDisabled()
  expect(screen.getAllByText("DNF · cause unknown")).toHaveLength(1)
})
