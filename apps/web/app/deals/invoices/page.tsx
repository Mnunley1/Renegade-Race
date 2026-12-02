"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { cn } from "@workspace/ui/lib/utils"
import { useQuery } from "convex/react"
import { ArrowUpRight, Loader2, Plus, Search, X } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { InvoiceCreateWorkspace } from "@/components/invoices/invoice-create-workspace"
import { PageHeader, PageShell } from "@/components/page-layout"
import { api } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"

type InvoiceDirection = "all" | "sent" | "received"

const formatCurrency = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)

const statusLabel = (status: string) => status.replace(/_/g, " ")

function InvoicesContent({ user }: { user: { id: string } }) {
  const [isCreating, setIsCreating] = useState(false)
  const [direction, setDirection] = useState<InvoiceDirection>("all")
  const [status, setStatus] = useState("all")
  const [search, setSearch] = useState("")
  const invoices = useQuery(api.invoices.getMine, {})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [draftToEdit, setDraftToEdit] = useState<string | null>(null)

  const listedInvoices = invoices?.filter((invoice) => {
    if (direction === "sent" && invoice.senderId !== user.id) return false
    if (direction === "received" && invoice.recipientId !== user.id) return false
    if (status !== "all" && invoice.status !== status) return false
    const query = search.trim().toLowerCase()
    return (
      !query ||
      [invoice.title, invoice.description, invoice.dueDate].some((value) =>
        value?.toLowerCase().includes(query)
      )
    )
  })
  const availableStatuses = [...new Set(invoices?.map((invoice) => invoice.status) ?? [])].sort()
  const sentCount = invoices?.filter((invoice) => invoice.senderId === user.id).length ?? 0
  const receivedCount = invoices?.filter((invoice) => invoice.recipientId === user.id).length ?? 0
  const paymentPendingCount =
    invoices?.filter((invoice) =>
      ["sent", "viewed", "payment_pending", "overdue"].includes(invoice.status)
    ).length ?? 0
  const paidCount = invoices?.filter((invoice) => invoice.status === "paid").length ?? 0
  const draftCount = invoices?.filter((invoice) => invoice.status === "draft").length ?? 0
  const resetFilters = () => {
    setDirection("all")
    setStatus("all")
    setSearch("")
  }

  return (
    <PageShell>
      <PageHeader
        actions={
          <Button
            aria-controls="invoice-create"
            aria-expanded={isCreating}
            className="min-h-11"
            disabled={isSubmitting}
            onClick={() => setIsCreating((open) => !open)}
            type="button"
          >
            <Plus className="mr-2 size-4" />
            {isCreating ? "Close form" : "Create invoice"}
          </Button>
        }
        description="Sent and received invoices, in one place."
        title="Invoices"
      />
      <div className="space-y-6">
        <InvoiceCreateWorkspace
          active={isCreating}
          draftToEdit={draftToEdit}
          onBusyChange={setIsSubmitting}
          onDraftCleared={() => setDraftToEdit(null)}
          onSent={() => setIsCreating(false)}
          user={user}
        />

        <section aria-labelledby="invoice-list-heading" className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-semibold text-xl tracking-tight" id="invoice-list-heading">
              Recent invoices
            </h2>
            {invoices !== undefined && (
              <p className="text-muted-foreground text-sm">
                {invoices.length} {invoices.length === 1 ? "invoice" : "invoices"}
              </p>
            )}
          </div>
          {invoices !== undefined && invoices.length > 0 && (
            <>
              <dl className="grid grid-cols-3 gap-4 border-b pb-5">
                <div>
                  <dt className="text-muted-foreground text-xs">Awaiting payment</dt>
                  <dd className="mt-1 font-semibold text-2xl">{paymentPendingCount}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Paid</dt>
                  <dd className="mt-1 font-semibold text-2xl">{paidCount}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Drafts</dt>
                  <dd className="mt-1 font-semibold text-2xl">{draftCount}</dd>
                </div>
              </dl>
              <div className="space-y-4">
                <fieldset className="flex gap-4 border-b sm:gap-6">
                  <legend className="sr-only">Invoice direction</legend>
                  {(
                    [
                      { value: "all", label: "All", count: invoices.length },
                      { value: "sent", label: "Sent", count: sentCount },
                      { value: "received", label: "Received", count: receivedCount },
                    ] as const
                  ).map((tab) => (
                    <button
                      aria-pressed={direction === tab.value}
                      className={cn(
                        "min-h-12 border-transparent border-b-2 px-1 font-medium text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        direction === tab.value
                          ? "border-primary text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      key={tab.value}
                      onClick={() => setDirection(tab.value)}
                      type="button"
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </fieldset>
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row">
                  <div className="relative min-w-0 flex-1">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      aria-label="Search invoices"
                      className="min-h-11 pr-11 pl-10"
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search invoices"
                      value={search}
                    />
                    {search && (
                      <Button
                        aria-label="Clear invoice search"
                        className="absolute top-1/2 right-0 size-11 -translate-y-1/2"
                        onClick={() => setSearch("")}
                        size="icon"
                        variant="ghost"
                      >
                        <X aria-hidden="true" className="size-4" />
                      </Button>
                    )}
                  </div>
                  <Select onValueChange={setStatus} value={status}>
                    <SelectTrigger aria-label="Invoice status" className="h-11 w-full sm:w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      {availableStatuses.map((value) => (
                        <SelectItem key={value} value={value}>
                          {statusLabel(value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </>
          )}
          {invoices === undefined ? (
            <div
              aria-label="Loading invoices"
              className="flex items-center justify-center gap-2 py-10"
              role="status"
            >
              <Loader2 aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
              <span>Loading invoices…</span>
            </div>
          ) : invoices.length === 0 ? (
            <div className="rounded-xl border border-dashed px-5 py-10">
              <p className="font-medium">No invoices yet.</p>
              <p className="mt-2 max-w-lg text-muted-foreground text-sm leading-relaxed">
                Invoices you send or receive will appear here.
              </p>
            </div>
          ) : listedInvoices?.length === 0 ? (
            <div className="rounded-xl border border-dashed px-5 py-8">
              <p className="font-medium">No matching invoices</p>
              <p className="mt-2 text-muted-foreground text-sm">
                Try another search or reset the filters.
              </p>
              <Button className="mt-4 min-h-11" onClick={resetFilters} size="sm" variant="outline">
                Reset filters
              </Button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border">
              {listedInvoices?.map((invoice) => {
                const directionLabel = invoice.senderId === user.id ? "Sent" : "Received"
                const amount = formatCurrency(invoice.amountDue ?? invoice.total)
                return (
                  <div className="border-b last:border-b-0" key={invoice._id}>
                    <Link
                      aria-describedby={invoice.dueDate ? `invoice-due-${invoice._id}` : undefined}
                      aria-label={`${invoice.title} ${directionLabel} ${statusLabel(invoice.status)} ${amount}`}
                      className="group block min-w-0 p-4 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:p-5"
                      href={`/deals/invoices/${invoice._id}`}
                      key={invoice._id}
                    >
                      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-semibold text-base">{invoice.title}</p>
                          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                            <span>{directionLabel}</span>
                            {invoice.dueDate && (
                              <span id={`invoice-due-${invoice._id}`}>
                                Due {formatDateForDisplay(invoice.dueDate)}
                              </span>
                            )}
                            <Badge
                              className="max-w-full whitespace-normal text-xs capitalize"
                              variant="outline"
                            >
                              {statusLabel(invoice.status)}
                            </Badge>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-end justify-between gap-4 sm:flex-col sm:items-end">
                          <div className="min-w-0">
                            <p
                              aria-hidden="true"
                              className="text-muted-foreground text-xs sm:text-right"
                            >
                              {invoice.status === "paid" ? "Recorded amount" : "Amount due"}
                            </p>
                            <p className="mt-1 font-semibold text-xl tracking-tight">{amount}</p>
                          </div>
                          <ArrowUpRight
                            aria-hidden="true"
                            className="size-4 text-muted-foreground transition-colors group-hover:text-primary"
                          />
                        </div>
                      </div>
                    </Link>
                    {invoice.status === "draft" && invoice.senderId === user.id && (
                      <div className="px-4 pb-4 sm:px-5">
                        <Button
                          disabled={isSubmitting}
                          onClick={() => {
                            setDraftToEdit(invoice._id)
                            setIsCreating(true)
                          }}
                          size="sm"
                          variant="outline"
                        >
                          Edit draft
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </PageShell>
  )
}

export default function InvoicesPage() {
  return (
    <AccountAuthBoundary
      loadingLabel="Connecting to your invoices..."
      signedOutDescription="You need to be signed in to view invoices."
    >
      {(user) => <InvoicesContent user={user} />}
    </AccountAuthBoundary>
  )
}
