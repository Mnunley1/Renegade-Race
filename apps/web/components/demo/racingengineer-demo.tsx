"use client"

import { ArrowDown, ArrowUpRight, Flag, Gauge, MapPin, Trophy } from "lucide-react"
import Image from "next/image"
import { useState } from "react"
import { demoDatasets, summarizeRaces } from "@/lib/racingengineer-demo"

const resultLabels = {
  finished: "Finished",
  mechanical: "Mechanical DNF",
  incident: "Incident DNF",
  unknown: "DNF · cause unknown",
}

function mechanicalLabel(value: boolean | null) {
  if (value === null) return "Unknown"
  return value ? "Yes" : "No"
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 border-border border-t py-5">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="my-2 font-semibold text-3xl tabular-nums tracking-tight sm:text-4xl">{value}</p>
      <p className="text-muted-foreground text-xs leading-relaxed">{note}</p>
    </div>
  )
}

export function RacingEngineerDemo() {
  const [selected, setSelected] = useState("consistent")
  const dataset = demoDatasets.find((item) => item.id === selected) ?? demoDatasets[0]
  const stats = summarizeRaces(dataset.races)

  return (
    <div className="min-w-0 bg-background text-foreground">
      <div className="border-amber-200 border-y bg-amber-50 px-4 py-3 text-center text-amber-950 text-sm">
        <strong>Demo — fictional team and sample results.</strong> No real seats, results or
        partnership implied.
      </div>
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 sm:py-10 lg:px-8">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-5 border-border border-b pb-6">
          <div>
            <p className="mb-2 font-semibold text-primary text-xs uppercase tracking-[0.2em]">
              The Grid / Partner concept
            </p>
            <p className="text-muted-foreground text-sm">
              A closer look at the team behind your next stint.
            </p>
          </div>
          <div className="w-full sm:w-auto">
            <label className="mb-2 block font-semibold text-xs" htmlFor="sample-scenario">
              Explore sample history
            </label>
            <select
              className="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-primary sm:w-64"
              id="sample-scenario"
              onChange={(event) => setSelected(event.target.value)}
              value={selected}
            >
              {demoDatasets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_310px] lg:gap-10">
          <div className="min-w-0">
            <div className="relative isolate overflow-hidden rounded-xl bg-neutral-950 text-white">
              <Image
                alt="Illustrative red Porsche in a pit garage, not a photo of the fictional team"
                className="object-cover opacity-75"
                fill
                priority
                sizes="(max-width: 1023px) 100vw, 850px"
                src="/images/clement-delacre-JuEQI7nssh0-unsplash.jpg"
              />
              <div className="absolute inset-0 bg-linear-to-t from-black via-black/30 to-transparent" />
              <div className="relative flex min-h-80 flex-col justify-between p-5 sm:min-h-105 sm:p-8">
                <span className="w-fit rounded border border-white/40 bg-black/50 px-2 py-1 text-[11px] uppercase tracking-widest">
                  Illustrative photo
                </span>
                <div>
                  <p className="mb-3 font-semibold text-red-300 text-xs uppercase tracking-[0.2em]">
                    Arrive & drive / Endurance
                  </p>
                  <h1 className="max-w-xl font-semibold text-4xl leading-none tracking-tight sm:text-6xl">
                    Apex Union Racing
                  </h1>
                  <p className="mt-4 text-sm text-white/85">
                    Fictional team · #00 Porsche Cayman · Sample GT class
                  </p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-6 text-muted-foreground text-sm">
              <span className="inline-flex items-center gap-2">
                <MapPin aria-hidden="true" size={16} />
                North Carolina
              </span>
              <span className="inline-flex items-center gap-2">
                <Flag aria-hidden="true" size={16} />
                Endurance racing
              </span>
              <span className="inline-flex items-center gap-2">
                <Gauge aria-hidden="true" size={16} />
                Owner-prepared car
              </span>
            </div>
            <p className="mb-10 max-w-2xl text-muted-foreground leading-relaxed">
              Meet a sample team built around long stints, shared ambition and a well-run pit lane.
              This concept shows how race history could help a driver assess a team before starting
              a conversation.
            </p>

            <section aria-labelledby="track-record" className="min-w-0" key={dataset.id}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="mb-2 font-semibold text-primary text-xs uppercase tracking-[0.2em]">
                    Beyond the listing
                  </p>
                  <h2 className="font-semibold text-3xl tracking-tight" id="track-record">
                    Team track record
                  </h2>
                </div>
                <div className="rounded-md border border-border px-3 py-2 text-xs">
                  <span className="block text-muted-foreground">Proposed data partner</span>
                  <span className="font-semibold">RacingEngineer</span>
                </div>
              </div>
              <p className="mt-3 text-muted-foreground text-sm">
                2026 season · {stats.starts} sample starts · #00 car only, not the entire team
              </p>
              <p aria-live="polite" className="mt-2 text-muted-foreground text-sm">
                {dataset.description}
              </p>

              <div className="mt-6 grid grid-cols-2 gap-x-5 sm:grid-cols-4">
                <Stat
                  label="Races finished"
                  note={`${stats.finishRate?.toFixed(0) ?? "—"}% of sample starts`}
                  value={`${stats.finished}/${stats.starts}`}
                />
                <Stat
                  label="DNFs"
                  note={`${stats.mechanicalDnfs} mechanical · ${stats.incidentDnfs} incident · ${stats.unknownDnfs} unknown`}
                  value={String(stats.dnfs)}
                />
                <Stat
                  label="Class podiums"
                  note="Top 3 among classified finishes"
                  value={String(stats.podiums)}
                />
                <Stat
                  label="Average class finish"
                  note="Finished races only; field sizes vary"
                  value={stats.averageFinish === null ? "—" : `P${stats.averageFinish.toFixed(1)}`}
                />
              </div>

              <details className="group mt-3 border-border border-y" open>
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-4 font-semibold focus-visible:outline-2 focus-visible:outline-primary">
                  Race-by-race breakdown
                  <ArrowDown
                    aria-hidden="true"
                    className="transition-transform group-open:rotate-180"
                    size={16}
                  />
                </summary>
                <div className="pb-6">
                  <div className="grid gap-6 sm:grid-cols-2">
                    <figure className="rounded-lg bg-muted/40 p-4">
                      <figcaption className="mb-1 font-semibold text-sm">
                        Class-finish trend
                      </figcaption>
                      <p className="mb-4 text-muted-foreground text-xs">
                        Taller bars = better finish within that race&apos;s field.
                      </p>
                      <ol aria-label="Class finish by event" className="flex h-36 items-end gap-2">
                        {dataset.races.map((row) => (
                          <li
                            className="flex min-w-0 flex-1 flex-col items-center justify-end gap-2"
                            key={row.event}
                          >
                            <span className="text-[11px] tabular-nums">
                              {row.position ? `P${row.position}` : "DNF"}
                            </span>
                            <div
                              aria-label={`${row.event}: ${row.position ? `${row.position} of ${row.field}` : resultLabels[row.result]}`}
                              className={
                                row.position
                                  ? "w-full max-w-8 rounded-t-sm bg-primary"
                                  : "w-full max-w-8 rounded-t-sm border border-muted-foreground border-dashed"
                              }
                              role="img"
                              style={{
                                height: row.position
                                  ? `${24 + 70 * (1 - (row.position - 1) / row.field)}px`
                                  : "12px",
                              }}
                            />
                            <span className="text-[10px] text-muted-foreground">
                              {row.date.slice(5, 7)}/{row.date.slice(8)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </figure>
                    <div className="rounded-lg bg-muted/40 p-4">
                      <h3 className="font-semibold text-sm">Distance & mechanical history</h3>
                      <p className="mt-4 font-semibold text-3xl tabular-nums">
                        {stats.lapsVsWinner === null ? "—" : `${stats.lapsVsWinner.toFixed(1)}%`}
                      </p>
                      <p className="mt-1 text-muted-foreground text-xs">
                        Average laps vs class winner · finished races only
                      </p>
                      <p className="mt-4 text-sm">
                        <strong>{stats.mechanicalIssues}</strong> races with a confirmed mechanical
                        issue
                      </p>
                      <p className="mt-1 text-muted-foreground text-xs">
                        {stats.unknownMechanical} with unknown mechanical history. This includes
                        repairs as well as mechanical DNFs.
                      </p>
                    </div>
                  </div>
                  <section
                    aria-label="Sample race results table"
                    className="mt-6 overflow-x-auto rounded-md border border-border"
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must scroll this overflow region
                    tabIndex={0}
                  >
                    <table className="w-full min-w-140 text-left text-sm">
                      <caption className="sr-only">
                        Fictional 2026 race results for Apex Union Racing car #00
                      </caption>
                      <thead className="bg-muted/40 text-muted-foreground text-xs">
                        <tr>
                          <th className="p-3" scope="col">
                            Race / date
                          </th>
                          <th className="p-3" scope="col">
                            Result
                          </th>
                          <th className="p-3" scope="col">
                            Class
                          </th>
                          <th className="p-3" scope="col">
                            Laps / winner
                          </th>
                          <th className="p-3" scope="col">
                            Mechanical issue
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {dataset.races.map((row) => (
                          <tr className="border-border border-t" key={row.event}>
                            <th className="p-3 font-normal" scope="row">
                              <span className="block font-semibold">{row.event}</span>
                              <span className="text-muted-foreground text-xs">{row.date}</span>
                            </th>
                            <td className="p-3">{resultLabels[row.result]}</td>
                            <td className="p-3 tabular-nums">
                              {row.position
                                ? `P${row.position} / ${row.field}`
                                : `— / ${row.field}`}
                            </td>
                            <td className="p-3 tabular-nums">
                              {row.laps} / {row.winnerLaps}
                            </td>
                            <td className="p-3">{mechanicalLabel(row.mechanicalIssue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                </div>
              </details>

              <details className="border-border border-b">
                <summary className="min-h-14 cursor-pointer py-4 font-semibold text-sm focus-visible:outline-2 focus-visible:outline-primary">
                  How to read these numbers
                </summary>
                <div className="space-y-3 pb-5 text-muted-foreground text-sm leading-relaxed">
                  <p>
                    Finish rate uses all sample starts. Class podiums count finished races at P1–P3.
                    Average finish and average laps percentage exclude DNFs; read them alongside the
                    finish rate. Each race has equal weight.
                  </p>
                  <p>
                    Mechanical history is separate from DNF cause: a car can finish after repairs.
                    Missing causes and repair records stay unknown. These labels are fictional, not
                    conclusions inferred from timing.
                  </p>
                  <p>
                    Green-flag pace and cross-series comparisons are unavailable in this demo. A
                    real pilot needs agreed definitions, source coverage, car/team matching and
                    correction procedures.
                  </p>
                  <p>
                    Past results do not guarantee future reliability, safety or seat time. All
                    numbers are generated from local sample fixtures, not supplied by
                    RacingEngineer.
                  </p>
                </div>
              </details>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                <p className="max-w-sm text-muted-foreground">
                  Concept attribution only. A real listing would link to the matched car/team
                  history.
                </p>
                <a
                  className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                  href="https://racingengineer.com"
                  rel="noreferrer"
                  target="_blank"
                >
                  Visit RacingEngineer <ArrowUpRight aria-hidden="true" size={15} />
                </a>
              </div>
            </section>
          </div>

          <aside aria-label="Illustrative seat listing" className="min-w-0">
            <div className="rounded-xl border border-border bg-card p-6 lg:sticky lg:top-24">
              <span className="font-semibold text-primary text-xs uppercase tracking-[0.2em]">
                Sample event
              </span>
              <h2 className="mt-3 font-semibold text-2xl leading-tight">
                Road Atlanta
                <br />
                14-hour endurance
              </h2>
              <p className="mt-3 text-muted-foreground text-sm">
                February 5–6, 2027
                <br />
                Michelin Raceway Road Atlanta
              </p>
              <div className="my-6 border-border border-y py-5">
                <span className="font-semibold text-4xl tabular-nums">$2,500</span>
                <span className="ml-2 text-muted-foreground text-sm">/ sample seat</span>
                <p className="mt-2 text-muted-foreground text-xs">
                  Illustrative price only. Not a payable quote.
                </p>
              </div>
              <dl className="space-y-4 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Stints</dt>
                  <dd className="font-semibold">2 × ~90 min</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Sample availability</dt>
                  <dd className="font-semibold">2 of 3 seats</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Class</dt>
                  <dd className="font-semibold">Sample GT</dd>
                </div>
              </dl>
              <button
                className="mt-7 min-h-12 w-full cursor-not-allowed rounded-md bg-muted px-4 py-3 font-semibold text-muted-foreground text-sm"
                disabled
                type="button"
              >
                Booking unavailable in demo
              </button>
              <p className="mt-3 text-muted-foreground text-xs leading-relaxed">
                No inquiries, agreements or payments can be submitted from this sample listing.
              </p>
              <div className="mt-7 border-border border-t pt-5">
                <Trophy aria-hidden="true" className="mb-3 text-primary" size={22} />
                <h3 className="font-semibold text-sm">Know the team. Know the history.</h3>
                <p className="mt-2 text-muted-foreground text-sm leading-relaxed">
                  A track record adds context to the conversation. Results belong to this sample
                  car, not a verified team endorsement.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
