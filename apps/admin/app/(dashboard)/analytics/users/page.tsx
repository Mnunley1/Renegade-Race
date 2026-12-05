"use client"

import { api } from "@renegade/backend/convex/_generated/api"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { useQuery } from "convex/react"
import { format } from "date-fns"
import { Briefcase, UserCheck, UserPlus, Users } from "lucide-react"
import { useState } from "react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { ChartWrapper } from "@/components/chart-wrapper"
import { LoadingState } from "@/components/loading-state"
import { PageHeader } from "@/components/page-header"
import { StatCard } from "@/components/stat-card"

function getDateRange(range: "7d" | "30d" | "90d" | "ytd"): { startDate: string; endDate: string } {
  const now = new Date()
  const end = now.toISOString().split("T")[0]!
  let start: Date
  switch (range) {
    case "7d":
      start = new Date(now.getTime() - 7 * 86_400_000)
      break
    case "30d":
      start = new Date(now.getTime() - 30 * 86_400_000)
      break
    case "90d":
      start = new Date(now.getTime() - 90 * 86_400_000)
      break
    case "ytd":
      start = new Date(now.getFullYear(), 0, 1)
      break
  }
  return { startDate: start.toISOString().split("T")[0]!, endDate: end }
}

export default function UserAnalyticsPage() {
  const [granularity, setGranularity] = useState<"daily" | "weekly" | "monthly">("daily")
  const [dateRange, setDateRange] = useState<"7d" | "30d" | "90d" | "ytd">("30d")

  const stats = useQuery(api.admin.getPlatformStats)
  const dateParams = getDateRange(dateRange)
  const userGrowthData = useQuery(api.admin.getUserGrowthTimeSeries, {
    granularity,
    ...dateParams,
  })
  const topUsersData = useQuery(api.admin.getTopUsers, { limit: 10 })

  if (!(stats && userGrowthData && topUsersData)) {
    return <LoadingState message="Loading user analytics..." />
  }

  const topRenters = topUsersData.topRenters
  const topHosts = topUsersData.topHosts

  const chartData = userGrowthData.map(
    (d: { date: string; newUsers: number; cumulativeTotal: number; newHosts: number }) => ({
      date: format(new Date(d.date), "MMM dd"),
      "New Users": d.newUsers,
      "Total Users": d.cumulativeTotal,
      "New Hosts": d.newHosts,
    })
  )

  return (
    <div className="space-y-8">
      <PageHeader
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Analytics", href: "/analytics" },
          { label: "Users" },
        ]}
        description="Track user growth and engagement metrics"
        title="User Analytics"
      />

      <div className="grid gap-6 md:grid-cols-4">
        <StatCard
          icon={<Users className="h-4 w-4 text-muted-foreground" />}
          label="Total Users"
          value={stats.users.total.toString()}
        />
        <StatCard
          icon={<UserCheck className="h-4 w-4 text-muted-foreground" />}
          label="Active Users"
          value={stats.users.active.toString()}
        />
        <StatCard
          icon={<Briefcase className="h-4 w-4 text-muted-foreground" />}
          label="Total Hosts"
          value={stats.vehicles.total > 0 ? stats.vehicles.total.toString() : "0"}
        />
        <StatCard
          icon={<UserPlus className="h-4 w-4 text-muted-foreground" />}
          label="New This Month"
          value={stats.users.recent.toString()}
        />
      </div>

      <ChartWrapper
        dateRange={dateRange}
        granularity={granularity}
        onDateRangeChange={setDateRange}
        onGranularityChange={setGranularity}
        title="User Growth Over Time"
      >
        <ResponsiveContainer height={400} width="100%">
          <AreaChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" />
            <YAxis yAxisId="left" />
            <YAxis orientation="right" yAxisId="right" />
            <Tooltip />
            <Legend />
            <Area
              dataKey="Total Users"
              fill="#3b82f6"
              fillOpacity={0.3}
              stroke="#3b82f6"
              type="monotone"
              yAxisId="right"
            />
            <Area
              dataKey="New Users"
              fill="#10b981"
              fillOpacity={0.6}
              stroke="#10b981"
              type="monotone"
              yAxisId="left"
            />
            <Area
              dataKey="New Hosts"
              fill="#8b5cf6"
              fillOpacity={0.6}
              stroke="#8b5cf6"
              type="monotone"
              yAxisId="left"
            />
          </AreaChart>
        </ResponsiveContainer>
      </ChartWrapper>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Top Renters by Spend</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {topRenters.length === 0 ? (
                <p className="text-muted-foreground text-sm">No data available</p>
              ) : (
                <div className="space-y-3">
                  {topRenters.map((user, index) => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
                      key={user._id}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-sm">
                          {index + 1}
                        </span>
                        <div>
                          <p className="font-medium">{user.name || "Unknown"}</p>
                          <p className="text-muted-foreground text-sm">{user.email || ""}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">
                          $
                          {((user.totalSpent || 0) / 100).toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-muted-foreground text-sm">
                          {user.bookingCount || 0} bookings
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top Hosts by Earnings</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {topHosts.length === 0 ? (
                <p className="text-muted-foreground text-sm">No data available</p>
              ) : (
                <div className="space-y-3">
                  {topHosts.map((user, index) => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
                      key={user._id}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary text-sm">
                          {index + 1}
                        </span>
                        <div>
                          <p className="font-medium">{user.name || "Unknown"}</p>
                          <p className="text-muted-foreground text-sm">{user.email || ""}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">
                          $
                          {((user.totalEarnings || 0) / 100).toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                          })}
                        </p>
                        <p className="text-muted-foreground text-sm">
                          {user.vehicleCount || 0} vehicles
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
