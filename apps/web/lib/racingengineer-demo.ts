export function racingEngineerDemoEnabled(env: {
  VERCEL_ENV?: string
  VERCEL_GIT_COMMIT_REF?: string
  NODE_ENV?: string
}) {
  if (env.VERCEL_ENV) {
    return env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === "codex/racingengineer-demo"
  }
  return env.NODE_ENV === "development"
}

export type DemoRace = {
  event: string
  date: string
  result: "finished" | "mechanical" | "incident" | "unknown"
  position: number | null
  field: number
  laps: number
  winnerLaps: number
  mechanicalIssue: boolean | null
}

export type DemoDataset = {
  id: string
  label: string
  description: string
  races: DemoRace[]
}

const events = [
  "Road Atlanta",
  "Sebring",
  "VIR",
  "Mid-Ohio",
  "Watkins Glen",
  "Sonoma",
  "COTA",
  "NJMP",
]
const dates = [
  "2026-02-07",
  "2026-03-14",
  "2026-04-18",
  "2026-06-06",
  "2026-07-11",
  "2026-08-22",
  "2026-10-17",
  "2026-11-14",
]

function race(index: number, overrides: Partial<DemoRace> = {}): DemoRace {
  return {
    event: events[index] ?? "Sample race",
    date: dates[index] ?? "2026-11-14",
    result: "finished",
    position: 2,
    field: 12,
    laps: 198,
    winnerLaps: 200,
    mechanicalIssue: false,
    ...overrides,
  }
}

export const demoDatasets: [DemoDataset, DemoDataset, DemoDataset] = [
  {
    id: "consistent",
    label: "Consistent contender",
    description: "Eight starts with strong finishes and one confirmed mechanical retirement.",
    races: [
      race(0, { position: 4, laps: 194 }),
      race(1),
      race(2, { result: "mechanical", position: null, laps: 82, mechanicalIssue: true }),
      race(3, { position: 3, laps: 196 }),
      race(4, { position: 5, laps: 188, mechanicalIssue: true }),
      race(5, { position: 3, laps: 196 }),
      race(6),
      race(7, { position: 1, laps: 200 }),
    ],
  },
  {
    id: "mixed",
    label: "Mixed race history",
    description: "A competitive car with mechanical, incident and unclassified retirements.",
    races: [
      race(0, { position: 1, laps: 200 }),
      race(1, { result: "incident", position: null, laps: 124 }),
      race(2, { result: "mechanical", position: null, laps: 82, mechanicalIssue: true }),
      race(3, { position: 4, laps: 190, mechanicalIssue: true }),
      race(4, { result: "unknown", position: null, laps: 96, mechanicalIssue: null }),
      race(5, { position: 6, laps: 184 }),
      race(6),
      race(7, { position: 1, laps: 200 }),
    ],
  },
  {
    id: "limited",
    label: "Limited history",
    description:
      "Two starts. Missing classifications stay unknown rather than becoming a reliability claim.",
    races: [
      race(6, { position: 4, field: 8, laps: 190, mechanicalIssue: null }),
      race(7, { result: "unknown", position: null, field: 9, laps: 100, mechanicalIssue: null }),
    ],
  },
]

export function summarizeRaces(races: DemoRace[]) {
  const finished = races.filter((row) => row.result === "finished")
  const podiums = finished.filter((row) => row.position !== null && row.position <= 3).length
  const averageFinish = finished.length
    ? finished.reduce((sum, row) => sum + (row.position ?? 0), 0) / finished.length
    : null
  const lapsVsWinner = finished.length
    ? (finished.reduce((sum, row) => sum + row.laps / row.winnerLaps, 0) / finished.length) * 100
    : null
  return {
    starts: races.length,
    finished: finished.length,
    finishRate: races.length ? (finished.length / races.length) * 100 : null,
    dnfs: races.length - finished.length,
    mechanicalDnfs: races.filter((row) => row.result === "mechanical").length,
    incidentDnfs: races.filter((row) => row.result === "incident").length,
    unknownDnfs: races.filter((row) => row.result === "unknown").length,
    mechanicalIssues: races.filter((row) => row.mechanicalIssue === true).length,
    unknownMechanical: races.filter((row) => row.mechanicalIssue === null).length,
    podiums,
    averageFinish,
    lapsVsWinner,
  }
}
