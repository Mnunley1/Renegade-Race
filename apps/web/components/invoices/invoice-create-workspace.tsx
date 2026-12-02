"use client"

import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardHeader } from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"
import { useConvex, useMutation, useQuery } from "convex/react"
import type { FunctionArgs, FunctionReturnType } from "convex/server"
import { Loader2, Plus, Send, Trash2 } from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { InvoiceSearchableSelector } from "@/components/invoices/searchable-selector"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { useDebounce } from "@/hooks/useDebounce"
import { api, type Id } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { handleErrorWithContext } from "@/lib/error-handler"
import { isBookingInvoicesEnabled } from "@/lib/invoice-rollout"
import { dollarsToCents } from "@/lib/rental-money"
import { formatVehicleTitle } from "@/lib/vehicle-year"

type BookingSelection = { type: "rental" | "coaching"; id: string; title: string }
export type InvoiceBookingContext = BookingSelection & {
  recipientId: string
  recipientName: string
  startDate: string
  endDate: string
  status: string
  paymentStatus?: string
  baseAmount: number
  canDraft: boolean
  canSendAdditional: boolean
  eligibilityReason?: string
  managementHref: string
  checkoutHref: string
  relatedInvoices: { _id: string; title: string; status: string; total: number }[]
}
type StoredInvoice = NonNullable<FunctionReturnType<typeof api.invoices.getById>>
type CreateArgs = FunctionArgs<typeof api.invoices.createDraft>
type UpdateArgs = FunctionArgs<typeof api.invoices.updateDraft>
type Attempt = { kind: "create"; payload: CreateArgs } | { kind: "update"; payload: UpdateArgs }
type LineItem = { description: string; quantity: number; unitAmountDollars: string }
function normalizeDraftLines(items: LineItem[]) {
  const result: { description: string; quantity: number; unitAmount: number; amount: number }[] = []
  if (!items.length) return null
  for (const item of items) {
    const description = item.description.trim()
    const quantity = Number(item.quantity)
    const unitAmount = dollarsToCents(item.unitAmountDollars)
    if (!(description && Number.isFinite(quantity)) || quantity <= 0 || unitAmount === null)
      return null
    const amount = Math.round(quantity * unitAmount)
    if (!Number.isSafeInteger(amount) || amount < 0) return null
    result.push({ description, quantity, unitAmount, amount })
  }
  return result
}
const currency = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)
const statusLabel = (status: string) => status.replace(/_/g, " ")
const ACTIVE_INVOICE_STATUSES = new Set([
  "draft",
  "sent",
  "viewed",
  "payment_pending",
  "processing",
  "overdue",
])

export function InvoiceCreateWorkspace({
  active,
  user,
  onSent,
  onBusyChange,
  draftToEdit,
  onDraftCleared,
}: {
  active: boolean
  user: { id: string }
  onSent: () => void
  onBusyChange: (busy: boolean) => void
  draftToEdit: string | null
  onDraftCleared: () => void
}) {
  const enabled = isBookingInvoicesEnabled()
  const convex = useConvex()
  const isCurrentAccount = useAccountActivity()
  const [mode, setMode] = useState<"booking" | "standalone">("booking")
  const [booking, setBooking] = useState<BookingSelection | null>(null)
  const [context, setContext] = useState<InvoiceBookingContext | null | undefined>(null)
  const [recipientSearch, setRecipientSearch] = useState("")
  const [recipientId, setRecipientId] = useState("")
  const [recipientName, setRecipientName] = useState("")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [depositVehicleId, setDepositVehicleId] = useState("none")
  const [allowCard, setAllowCard] = useState(true)
  const [allowAch, setAllowAch] = useState(true)
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { description: "", quantity: 1, unitAmountDollars: "" },
  ])
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [createdId, setCreatedId] = useState<Id<"invoices"> | null>(null)
  const [resolvedExisting, setResolvedExisting] = useState<{
    id: Id<"invoices">
    status: string
  } | null>(null)
  const createdRef = useRef<Id<"invoices"> | null>(null)
  const attemptRef = useRef<Attempt | null>(null)
  const keyRef = useRef<string | null>(null)
  const inFlight = useRef(false)
  const needsUpdate = useRef(false)
  const [sourceDraft, setSourceDraft] = useState<StoredInvoice | null>(null)
  const [resume, setResume] = useState<{ id: string; version: number } | null>(null)
  const [loadingDraft, setLoadingDraft] = useState(false)
  const recipientQuery = useDebounce(recipientSearch.trim(), 200)
  const recipients = useQuery(
    api.users.searchForInvoiceRecipients,
    active && mode === "standalone" && !sourceDraft && recipientQuery === recipientSearch.trim()
      ? { search: recipientQuery, limit: 25 }
      : "skip"
  )
  const vehicles = useQuery(
    api.vehicles.getByOwner,
    active && mode === "standalone" ? { ownerId: user.id } : "skip"
  )
  const createDraft = useMutation(api.invoices.createDraft)
  const updateDraft = useMutation(api.invoices.updateDraft)
  const sendInvoice = useMutation(api.invoices.send)

  const beginResume = (id: string) => {
    if (inFlight.current) return
    setResume((previous) => ({ id, version: (previous?.version ?? 0) + 1 }))
    setLoadingDraft(true)
    setFailure(null)
    setSourceDraft(null)
    setLocked(false)
    attemptRef.current = null
    keyRef.current = null
    createdRef.current = null
    setCreatedId(null)
    setResolvedExisting(null)
    setBooking(null)
    setContext(null)
    setRecipientId("")
    needsUpdate.current = true
  }
  useEffect(() => {
    if (draftToEdit) beginResume(draftToEdit)
  }, [draftToEdit])
  const resetForm = () => {
    setBooking(null)
    setContext(null)
    setRecipientId("")
    setRecipientName("")
    setRecipientSearch("")
    setTitle("")
    setDescription("")
    setDueDate("")
    setDepositVehicleId("none")
    setAllowCard(true)
    setAllowAch(true)
    setLineItems([{ description: "", quantity: 1, unitAmountDollars: "" }])
    setLocked(false)
    setFailure(null)
    setCreatedId(null)
    setResolvedExisting(null)
    createdRef.current = null
    attemptRef.current = null
    keyRef.current = null
    needsUpdate.current = false
    setSourceDraft(null)
    setResume(null)
    setLoadingDraft(false)
    onDraftCleared()
  }
  const loadDraft = (draft: StoredInvoice) => {
    setSourceDraft(draft)
    setLoadingDraft(false)
    setTitle(draft.title)
    setDescription(draft.description ?? "")
    setDueDate(draft.dueDate ?? "")
    setRecipientId(draft.recipientId)
    setRecipientName(draft.recipient?.name ?? "Invoice recipient")
    setDepositVehicleId(draft.depositVehicleId ?? "none")
    setAllowCard(draft.paymentMethods.includes("stripe_card"))
    setAllowAch(draft.paymentMethods.includes("stripe_ach"))
    setLineItems(
      draft.lineItems.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unitAmountDollars: String(item.unitAmount / 100),
      }))
    )
    createdRef.current = draft._id
    setCreatedId(draft._id)
    needsUpdate.current = true
    setLocked(false)
    attemptRef.current = null
    keyRef.current = null
    if (draft.bookingLink) {
      setMode("booking")
      setBooking({
        type: draft.bookingLink.type,
        id: draft.bookingLink.id,
        title: "Linked booking",
      })
      setContext(undefined)
    } else {
      setMode("standalone")
      setBooking(null)
      setContext(null)
    }
  }
  const existingInvoice = context?.relatedInvoices.find(
    (invoice) => ACTIVE_INVOICE_STATUSES.has(invoice.status) && invoice._id !== createdId
  )
  const contextMatches = Boolean(
    context && booking && context.id === booking.id && context.type === booking.type
  )
  const waitingForValidDraft = Boolean(resume && !sourceDraft)
  const bookingReady =
    !waitingForValidDraft &&
    (mode === "standalone" || Boolean(enabled && contextMatches && context?.canDraft))
  const canSend =
    mode === "standalone" ||
    Boolean(contextMatches && context?.canDraft && context.canSendAdditional)
  const legacyCreationUncertain =
    !enabled && locked && !createdId && Boolean(failure) && attemptRef.current?.kind === "create"
  const blocked =
    busy ||
    loadingDraft ||
    !bookingReady ||
    Boolean(existingInvoice) ||
    legacyCreationUncertain ||
    Boolean(resolvedExisting)
  const invoiceTotal =
    lineItems.reduce((total, item) => {
      const amount = Math.round(
        (dollarsToCents(item.unitAmountDollars) ?? 0) * Number(item.quantity || 0)
      )
      return total + (Number.isSafeInteger(amount) && amount >= 0 ? amount : 0)
    }, 0) +
    (sourceDraft?.taxAmount ?? 0) -
    (sourceDraft?.discountAmount ?? 0)
  const updateLineItem = (index: number, patch: Partial<LineItem>) =>
    setLineItems((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  async function verifySavedInvoice() {
    if (!(enabled && createdRef.current)) return true
    if (!isCurrentAccount()) return false
    const current = await convex.query(api.invoices.getById, { invoiceId: createdRef.current })
    if (!isCurrentAccount()) return false
    if (!current || current.senderId !== user.id) throw new Error("Invoice could not be verified")
    if (current.status !== "draft") {
      setResolvedExisting({ id: current._id, status: current.status })
      setFailure(null)
      return false
    }
    return true
  }
  async function submit(intent: "draft" | "send") {
    if (!(active && isCurrentAccount()) || inFlight.current || blocked) return
    if (
      mode === "booking" &&
      (!context?.canDraft || (intent === "send" && !context.canSendAdditional))
    )
      return
    const selectedRecipient = mode === "booking" ? context?.recipientId : recipientId
    if (!(selectedRecipient && title.trim())) {
      toast.error("Choose a recipient and add a title")
      return
    }
    const paymentMethods = [
      ...(allowCard ? (["stripe_card"] as const) : []),
      ...(allowAch ? (["stripe_ach"] as const) : []),
      ...(sourceDraft?.paymentMethods.includes("external") ? (["external"] as const) : []),
    ]
    if (!paymentMethods.length) {
      toast.error("Enable at least one payment method")
      return
    }
    const normalizedLineItems = normalizeDraftLines(lineItems)
    if (!normalizedLineItems) {
      setFailure("Add a description, positive quantity and valid dollar price for every line item.")
      return
    }
    const total =
      normalizedLineItems.reduce((sum, item) => sum + item.amount, 0) +
      (sourceDraft?.taxAmount ?? 0) -
      (sourceDraft?.discountAmount ?? 0)
    if (!Number.isSafeInteger(total) || total < 100 || total > 25_000_000) {
      setFailure("Invoice total must be between $1.00 and $250,000.00.")
      return
    }
    if (!attemptRef.current && (!createdRef.current || needsUpdate.current)) {
      const fields = {
        title,
        description: description || undefined,
        dueDate: dueDate || undefined,
        lineItems: normalizedLineItems,
        paymentMethods,
        ...(mode === "standalone"
          ? {
              depositVehicleId:
                depositVehicleId === "none" ? undefined : (depositVehicleId as Id<"vehicles">),
            }
          : {}),
      }
      if (enabled && !createdRef.current && !keyRef.current) keyRef.current = crypto.randomUUID()
      if (createdRef.current && needsUpdate.current) {
        attemptRef.current = {
          kind: "update",
          payload: {
            invoiceId: createdRef.current,
            ...fields,
            taxAmount: sourceDraft?.taxAmount,
            discountAmount: sourceDraft?.discountAmount,
            relatedEntity: sourceDraft?.relatedEntity,
            notes: sourceDraft?.notes,
          },
        }
      } else {
        attemptRef.current = {
          kind: "create",
          payload: {
            recipientId: selectedRecipient,
            ...fields,
            ...(enabled ? { clientRequestKey: keyRef.current! } : {}),
            ...(mode === "booking" && booking
              ? {
                  bookingLink: {
                    type: booking.type,
                    id: booking.id,
                    purpose: "additional" as const,
                  },
                }
              : {}),
          },
        }
      }
    }
    inFlight.current = true
    setBusy(true)
    onBusyChange(true)
    setLocked(true)
    setFailure(null)
    try {
      if (createdRef.current && !(await verifySavedInvoice())) return
      if (!createdRef.current || needsUpdate.current) {
        const attempt = attemptRef.current
        if (!attempt) throw new Error("Draft request unavailable")
        const invoiceId =
          attempt.kind === "create"
            ? await createDraft(attempt.payload)
            : await updateDraft(attempt.payload)
        createdRef.current = invoiceId
        needsUpdate.current = false
        if (!isCurrentAccount()) return
        setCreatedId(invoiceId)
        if (!(await verifySavedInvoice())) return
      }
      if (!(isCurrentAccount() && createdRef.current)) return
      if (intent === "send") {
        await sendInvoice({ invoiceId: createdRef.current })
        if (!isCurrentAccount()) return
        toast.success("Invoice sent")
        resetForm()
        onSent()
      } else {
        toast.success("Draft saved")
      }
    } catch (error) {
      if (!isCurrentAccount()) return
      setFailure(
        createdRef.current
          ? needsUpdate.current
            ? "We could not confirm your latest draft changes. Retry saving the same changes, or open the existing invoice."
            : "Your invoice is saved. Retry sending, or open the invoice below."
          : enabled
            ? "We could not save this draft. Retry the same request, or start a new draft to change it."
            : "We could not confirm whether your draft was saved. Check recent invoices before starting another draft."
      )
      handleErrorWithContext(error, {
        action: intent === "send" ? "send invoice" : "save invoice draft",
      })
    } finally {
      inFlight.current = false
      if (isCurrentAccount()) {
        setBusy(false)
        onBusyChange(false)
      }
    }
  }
  if (!active) return null
  return (
    <Card className="overflow-hidden rounded-xl" id="invoice-create">
      <CardHeader className="border-b pb-5">
        <h2 className="font-semibold text-xl tracking-tight">
          {sourceDraft ? "Edit invoice draft" : "Create invoice"}
        </h2>
        <CardDescription>
          Choose a booking for additional charges, or create a separate standalone invoice.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-5">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Invoice purpose</legend>
          {(
            [
              { value: "booking", label: "Booking charges" },
              { value: "standalone", label: "Standalone invoice" },
            ] as const
          ).map((option) => (
            <Button
              aria-pressed={mode === option.value}
              className="min-h-11"
              disabled={
                busy || locked || Boolean(sourceDraft) || Boolean(createdId) || loadingDraft
              }
              key={option.value}
              onClick={() => {
                if (mode === option.value) return
                resetForm()
                setMode(option.value)
              }}
              type="button"
              variant={mode === option.value ? "default" : "outline"}
            >
              {option.label}
            </Button>
          ))}
        </fieldset>
        {resume && (
          <DraftLoader
            id={resume.id}
            key={`${resume.id}:${resume.version}`}
            onError={() => {
              setLoadingDraft(false)
              setFailure("This draft is unavailable or can no longer be edited.")
            }}
            onLoad={loadDraft}
            userId={user.id}
          />
        )}
        {loadingDraft ? (
          <output className="block text-muted-foreground text-sm">Loading invoice draft…</output>
        ) : mode === "booking" ? (
          enabled ? (
            <>
              <BookingPicker
                disabled={busy || locked || Boolean(sourceDraft) || Boolean(createdId)}
                onChange={(value) => {
                  setBooking(value)
                  setContext(value ? undefined : null)
                }}
                onContext={setContext}
                selection={booking}
              />
              {booking && context === undefined && (
                <output className="block text-muted-foreground text-sm">
                  Loading booking terms…
                </output>
              )}
              {booking && context === null && (
                <p role="alert">This booking is unavailable. Choose another booking.</p>
              )}
              {context && (
                <section
                  aria-label="Booking terms"
                  className="space-y-4 rounded-lg border bg-muted/20 p-4"
                >
                  <h3 className="break-words font-semibold">{context.title}</h3>
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="text-muted-foreground text-xs">Booking reference</dt>
                      <dd className="mt-1 break-all font-medium">{context.id}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Recipient</dt>
                      <dd className="mt-1 break-words font-medium">{context.recipientName}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Original booking amount</dt>
                      <dd className="mt-1 font-medium">{currency(context.baseAmount)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Dates</dt>
                      <dd className="mt-1">
                        {formatDateForDisplay(context.startDate)} –{" "}
                        {formatDateForDisplay(context.endDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Booking / payment status</dt>
                      <dd className="mt-1 capitalize">
                        {statusLabel(context.status)} /{" "}
                        {statusLabel(context.paymentStatus ?? "unpaid")}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-muted-foreground text-sm">
                    Only additional charges belong on this invoice. The original booking balance and
                    deposit stay with the booking checkout.
                  </p>
                  {!context.canSendAdditional && (
                    <p className="text-sm" role="status">
                      {context.eligibilityReason ||
                        "You can save a draft now. Send additional charges after the original booking is paid and confirmed or completed."}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-4 text-sm">
                    <Link
                      className="min-h-11 py-3 text-primary hover:underline"
                      href={context.managementHref}
                    >
                      Manage booking
                    </Link>
                  </div>
                  {context.relatedInvoices.length > 0 && (
                    <section aria-label="Related invoices" className="space-y-2 border-t pt-3">
                      <h4 className="font-medium text-sm">Related invoices</h4>
                      {context.relatedInvoices.map((invoice) => (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 text-sm"
                          key={invoice._id}
                        >
                          <Link
                            className="break-words text-primary hover:underline"
                            href={`/deals/invoices/${invoice._id}`}
                          >
                            {invoice.title} · {statusLabel(invoice.status)} ·{" "}
                            {currency(invoice.total)}
                          </Link>
                          {invoice.status === "draft" && invoice._id !== createdId && (
                            <Button
                              disabled={busy}
                              onClick={() => beginResume(invoice._id)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Resume draft
                            </Button>
                          )}
                        </div>
                      ))}
                    </section>
                  )}
                </section>
              )}
            </>
          ) : (
            <div className="space-y-3 rounded-lg border p-4">
              <p className="font-medium">Booking-linked invoices are not available yet.</p>
              <p className="text-muted-foreground text-sm">
                Continue managing your bookings, or choose a standalone invoice for separate
                services.
              </p>
              <div className="flex flex-wrap gap-4 text-primary text-sm">
                <Link className="min-h-11 py-3 hover:underline" href="/host/reservations">
                  Rental reservations
                </Link>
                <Link className="min-h-11 py-3 hover:underline" href="/coach/dashboard">
                  Coaching bookings
                </Link>
              </div>
            </div>
          )
        ) : null}
        {existingInvoice && (
          <p className="text-sm" role="status">
            An invoice is already open for this booking.{" "}
            <Link
              className="text-primary underline"
              href={`/deals/invoices/${existingInvoice._id}`}
            >
              Open existing invoice
            </Link>
            {existingInvoice.status === "draft" && " or resume its draft above."}
          </p>
        )}
        {bookingReady && !loadingDraft && (
          <form
            aria-label="Create invoice"
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              void submit("send")
            }}
          >
            <fieldset className="space-y-5" disabled={busy || locked || Boolean(existingInvoice)}>
              {mode === "standalone" &&
                (sourceDraft || createdId ? (
                  <div>
                    <p className="text-muted-foreground text-xs">Recipient</p>
                    <p className="mt-1 break-words font-medium">{recipientName}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="recipientSearch">Recipient</Label>
                    <InvoiceSearchableSelector
                      disabled={busy || locked}
                      id="recipientSearch"
                      label="Recipient"
                      loading={
                        recipients === undefined || recipientQuery !== recipientSearch.trim()
                      }
                      onSearchChange={setRecipientSearch}
                      onSelect={(id) => {
                        setRecipientId(id)
                        if (id)
                          setRecipientName(
                            recipients?.find((person) => person.externalId === id)?.name ??
                              "Recipient"
                          )
                        else setRecipientName("")
                      }}
                      options={(recipients ?? []).map((person) => ({
                        value: person.externalId,
                        label: person.name,
                        description: person.email,
                      }))}
                      placeholder="Search name or email"
                      search={recipientSearch}
                      selectedLabel={recipientName}
                      value={recipientId}
                    />
                  </div>
                ))}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="title">Title</Label>
                  <Input
                    id="title"
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={mode === "booking" ? "Additional charges" : "Coaching package"}
                    value={title}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dueDate">Due date</Label>
                  <Input
                    id="dueDate"
                    onChange={(event) => setDueDate(event.target.value)}
                    type="date"
                    value={dueDate}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Optional notes for the recipient"
                  value={description}
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Line items</Label>
                  <Button
                    onClick={() =>
                      setLineItems((items) => [
                        ...items,
                        { description: "", quantity: 1, unitAmountDollars: "" },
                      ])
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Plus className="mr-2 size-4" />
                    Add item
                  </Button>
                </div>
                {lineItems.map((item, index) => (
                  <fieldset
                    className="grid min-w-0 grid-cols-2 gap-3 rounded-lg border p-4 lg:grid-cols-[minmax(0,1fr)_96px_140px_44px]"
                    key={index}
                  >
                    <legend className="px-1 font-medium text-sm">Line item {index + 1}</legend>
                    <div className="col-span-2 min-w-0 space-y-2 lg:col-span-1">
                      <Label htmlFor={`item-description-${index}`}>Description</Label>
                      <Input
                        id={`item-description-${index}`}
                        onChange={(event) =>
                          updateLineItem(index, { description: event.target.value })
                        }
                        placeholder="Description"
                        value={item.description}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`item-quantity-${index}`}>Quantity</Label>
                      <Input
                        id={`item-quantity-${index}`}
                        min="1"
                        onChange={(event) =>
                          updateLineItem(index, { quantity: Number(event.target.value) })
                        }
                        type="number"
                        value={item.quantity}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`item-amount-${index}`}>Unit price ($)</Label>
                      <Input
                        id={`item-amount-${index}`}
                        min="0"
                        onChange={(event) =>
                          updateLineItem(index, { unitAmountDollars: event.target.value })
                        }
                        placeholder="Amount"
                        step="0.01"
                        type="number"
                        value={item.unitAmountDollars}
                      />
                    </div>
                    <Button
                      aria-label={`Remove line item ${index + 1}`}
                      className="col-span-2 size-11 self-end justify-self-end lg:col-span-1"
                      disabled={lineItems.length === 1}
                      onClick={() =>
                        setLineItems((items) => items.filter((_, itemIndex) => itemIndex !== index))
                      }
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </fieldset>
                ))}
                <p className="border-t pt-4 text-right font-semibold text-lg">
                  Total: {currency(invoiceTotal)}
                </p>
              </div>

              <div className="space-y-3">
                <Label>Payment methods</Label>
                <div className="flex flex-wrap gap-4">
                  <div className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={allowCard}
                      id="allow-card"
                      onCheckedChange={(checked) => setAllowCard(checked === true)}
                    />
                    <Label htmlFor="allow-card">Card</Label>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={allowAch}
                      id="allow-ach"
                      onCheckedChange={(checked) => setAllowAch(checked === true)}
                    />
                    <Label htmlFor="allow-ach">ACH Direct Debit</Label>
                  </div>
                </div>
              </div>

              {mode === "standalone" && (
                <div className="space-y-2">
                  <Label htmlFor="deposit-vehicle">Vehicle deposit rule</Label>
                  <Select onValueChange={setDepositVehicleId} value={depositVehicleId}>
                    <SelectTrigger id="deposit-vehicle">
                      <SelectValue placeholder="No vehicle deposit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No damage deposit</SelectItem>
                      {(vehicles || []).map((vehicle) => (
                        <SelectItem key={vehicle._id} value={vehicle._id}>
                          {formatVehicleTitle(vehicle)}
                          {vehicle.damageDepositAmount
                            ? ` (${currency(vehicle.damageDepositAmount)} deposit)`
                            : " (no deposit set)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-muted-foreground text-xs">
                    Deposits are collected only when the recipient chooses ACH/debit.
                  </p>
                </div>
              )}
              {mode === "booking" && (
                <p className="text-muted-foreground text-sm">
                  This invoice does not collect another booking deposit.
                </p>
              )}
              {sourceDraft?.taxAmount ? (
                <p className="text-muted-foreground text-sm">
                  Existing tax: {currency(sourceDraft.taxAmount)}
                </p>
              ) : null}
              {sourceDraft?.discountAmount ? (
                <p className="text-muted-foreground text-sm">
                  Existing discount: {currency(sourceDraft.discountAmount)}
                </p>
              ) : null}
            </fieldset>
            {failure && (
              <p className="text-destructive text-sm" role="alert">
                {failure}
              </p>
            )}
            {legacyCreationUncertain && (
              <Link
                className="inline-flex min-h-11 items-center text-primary text-sm underline"
                href="#invoice-list-heading"
              >
                Review recent invoices
              </Link>
            )}
            {createdId && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <p className="text-sm">
                  {resolvedExisting
                    ? `This charge already has an invoice (${statusLabel(resolvedExisting.status)}).`
                    : "Your invoice is saved."}
                </p>
                <Link
                  className="text-primary text-sm underline"
                  href={`/deals/invoices/${createdId}`}
                >
                  {resolvedExisting ? "Open existing invoice" : "Open draft"}
                </Link>
                {locked && !resolvedExisting && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setLocked(false)
                      needsUpdate.current = true
                      attemptRef.current = null
                      keyRef.current = null
                      setFailure(null)
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Edit draft
                  </Button>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                className="min-h-11"
                disabled={blocked || (locked && Boolean(createdId) && !needsUpdate.current)}
                onClick={() => void submit("draft")}
                type="button"
                variant="outline"
              >
                {busy && <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin" />}Save
                draft
              </Button>
              <Button className="min-h-11" disabled={blocked || !canSend} type="submit">
                {busy ? (
                  <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin" />
                ) : (
                  <Send aria-hidden="true" className="mr-2 size-4" />
                )}
                {failure && createdId
                  ? needsUpdate.current
                    ? "Save changes and send"
                    : "Retry sending"
                  : "Send invoice"}
              </Button>
              {locked && (
                <Button
                  className="min-h-11"
                  disabled={busy}
                  onClick={resetForm}
                  type="button"
                  variant="ghost"
                >
                  Start new draft
                </Button>
              )}
            </div>
          </form>
        )}
        {failure && !bookingReady && (
          <div className="space-y-3">
            <p className="text-destructive text-sm" role="alert">
              {failure}
            </p>
            <Button onClick={resetForm} type="button" variant="outline">
              Start new draft
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function BookingPicker({
  selection,
  onChange,
  onContext,
  disabled,
}: {
  selection: BookingSelection | null
  onChange: (value: BookingSelection | null) => void
  onContext: (value: InvoiceBookingContext | null | undefined) => void
  disabled: boolean
}) {
  const [search, setSearch] = useState("")
  const debounced = useDebounce(search.trim(), 200)
  const options = useQuery(
    api.invoices.listBookingOptions,
    debounced === search.trim() ? { search: debounced, limit: 25 } : "skip"
  )
  const context = useQuery(
    api.invoices.getBookingContext,
    selection ? { type: selection.type, id: selection.id } : "skip"
  )
  useEffect(() => {
    onContext(
      selection
        ? context && (context.id !== selection.id || context.type !== selection.type)
          ? undefined
          : context
        : null
    )
  }, [context, onContext, selection?.id, selection?.type])
  return (
    <div className="space-y-2">
      <Label htmlFor="invoice-booking">Booking</Label>
      <InvoiceSearchableSelector
        disabled={disabled}
        emptyMessage="No matching bookings. Try a renter, vehicle or date."
        id="invoice-booking"
        label="Booking"
        loading={options === undefined || debounced !== search.trim()}
        onSearchChange={setSearch}
        onSelect={(value) => {
          const chosen = options?.find((option) => `${option.type}:${option.id}` === value)
          onChange(chosen ? { type: chosen.type, id: chosen.id, title: chosen.title } : null)
        }}
        options={(options ?? []).map((option) => ({
          value: `${option.type}:${option.id}`,
          label: option.title,
          description: `${option.recipientName} · ${formatDateForDisplay(option.startDate)}${option.endDate !== option.startDate ? ` – ${formatDateForDisplay(option.endDate)}` : ""} · ${statusLabel(option.status)} · Ref ${option.id.slice(-8)}`,
        }))}
        placeholder="Search bookings, renters, vehicles or dates"
        search={search}
        selectedLabel={context && context.id === selection?.id ? context.title : selection?.title}
        value={selection ? `${selection.type}:${selection.id}` : ""}
      />
    </div>
  )
}
function DraftLoader({
  id,
  userId,
  onLoad,
  onError,
}: {
  id: string
  userId: string
  onLoad: (invoice: StoredInvoice) => void
  onError: () => void
}) {
  const invoice = useQuery(api.invoices.getById, { invoiceId: id as Id<"invoices"> })
  const loaded = useRef(false)
  useEffect(() => {
    if (invoice === undefined || loaded.current) return
    loaded.current = true
    if (invoice && invoice.senderId === userId && invoice.status === "draft") onLoad(invoice)
    else onError()
  }, [invoice, onLoad, onError, userId])
  return null
}
