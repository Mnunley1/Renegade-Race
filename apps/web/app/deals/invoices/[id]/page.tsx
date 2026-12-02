"use client"

import { estimateStripeCardProcessingFee } from "@renegade/backend/convex/pricing"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardHeader } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import { useAction, useMutation, useQuery } from "convex/react"
import { Banknote, CreditCard, ExternalLink, Loader2, RotateCcw } from "lucide-react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { PageHeader, PageShell } from "@/components/page-layout"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import type { Id } from "@/lib/convex"
import { api } from "@/lib/convex"
import { formatDateForDisplay } from "@/lib/date-utils"
import { handleErrorWithContext } from "@/lib/error-handler"

const formatCurrency = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)

function isCentAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

const statusLabel = (status: string) => status.replace(/_/g, " ")

function InvoiceDetailContent({
  invoiceId,
  user,
}: {
  invoiceId: Id<"invoices">
  user: { id: string }
}) {
  const isCurrentAccount = useAccountActivity()
  const invoice = useQuery(api.invoices.getById, { invoiceId })
  const markViewed = useMutation(api.invoices.markViewed)
  const sendInvoice = useMutation(api.invoices.send)
  const sendInFlight = useRef(false)
  const [isSending, setIsSending] = useState(false)
  const choosePaymentMethod = useAction(api.invoices.choosePaymentMethod)
  const openHostedInvoice = useAction(api.invoices.openHostedInvoice)
  const [isOpening, setIsOpening] = useState(false)
  const refundDeposit = useAction(api.invoices.refundDeposit)
  const [isChoosing, setIsChoosing] = useState<"stripe_card" | "stripe_ach" | null>(null)
  const [refundAmount, setRefundAmount] = useState("")
  const [isRefunding, setIsRefunding] = useState(false)

  useEffect(() => {
    if (invoice?._id && invoice.recipientId === user?.id) {
      markViewed({ invoiceId }).catch(() => undefined)
    }
  }, [invoice?._id, invoice?.recipientId, invoiceId, markViewed, user?.id])

  if (invoice === undefined) {
    return (
      <PageShell>
        <PageHeader backLink={{ href: "/deals/invoices", label: "Invoices" }} title="Invoice" />
        <div
          aria-label="Loading invoice"
          className="flex items-center justify-center gap-2 py-12"
          role="status"
        >
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
          <span>Loading invoice…</span>
        </div>
      </PageShell>
    )
  }

  if (!invoice) {
    return (
      <PageShell>
        <PageHeader
          backLink={{ href: "/deals/invoices", label: "Invoices" }}
          description="This invoice is unavailable or you do not have access to it."
          title="Invoice not found"
        />
      </PageShell>
    )
  }

  const isRecipient = invoice.recipientId === user?.id
  const isSender = invoice.senderId === user?.id
  const historical = ["paid", "refunded", "cancelled"].includes(invoice.status)
  const frozenTerms = Boolean(invoice.selectedPaymentMethod) || historical
  const validInvoiceTotal = isCentAmount(invoice.total)
  // Once a method is selected its recorded terms survive later policy/listing changes.
  const configuredDeposit = frozenTerms
    ? invoice.damageDepositAmount
    : (invoice.depositVehicle?.damageDepositAmount ?? 0)
  const achDeposit = isCentAmount(configuredDeposit) ? configuredDeposit : null
  const achTotal =
    invoice.selectedPaymentMethod === "stripe_ach"
      ? isCentAmount(invoice.amountDue)
        ? invoice.amountDue
        : null
      : validInvoiceTotal && achDeposit !== null && Number.isSafeInteger(invoice.total + achDeposit)
        ? invoice.total + achDeposit
        : null
  let cardProcessingFee: number | null = null
  if (invoice.selectedPaymentMethod === "stripe_card") {
    cardProcessingFee = isCentAmount(invoice.processingFee) ? invoice.processingFee : null
  } else if (!frozenTerms && validInvoiceTotal) {
    const supplied = invoice.estimatedCardProcessingFee
    const estimate =
      supplied === undefined || supplied === null || (supplied === 0 && invoice.total > 0)
        ? estimateStripeCardProcessingFee(invoice.total)
        : supplied
    cardProcessingFee = isCentAmount(estimate) ? estimate : null
  }
  const cardTotal =
    invoice.selectedPaymentMethod === "stripe_card"
      ? isCentAmount(invoice.amountDue)
        ? invoice.amountDue
        : null
      : validInvoiceTotal &&
          cardProcessingFee !== null &&
          Number.isSafeInteger(invoice.total + cardProcessingFee)
        ? invoice.total + cardProcessingFee
        : null
  const cardQuoteReady =
    validInvoiceTotal &&
    cardProcessingFee !== null &&
    cardTotal !== null &&
    invoice.total + cardProcessingFee === cardTotal
  const achQuoteReady =
    validInvoiceTotal &&
    achDeposit !== null &&
    achTotal !== null &&
    invoice.total + achDeposit === achTotal
  const canPay =
    isRecipient &&
    ["sent", "viewed", "payment_pending"].includes(invoice.status) &&
    !invoice.bookingEligibilityError &&
    (!invoice.bookingLink || invoice.bookingContext?.canSendAdditional === true)
  const canRefundDeposit =
    isSender &&
    invoice.status === "paid" &&
    (invoice.damageDepositAmount || 0) > 0 &&
    invoice.depositStatus !== "refunded" &&
    (invoice.damageDepositAmount || 0) >
      (invoice.depositRefundAmount || 0) + (invoice.depositRefundPendingAmount || 0)
  const remainingDeposit =
    (invoice.damageDepositAmount || 0) -
    (invoice.depositRefundAmount || 0) -
    (invoice.depositRefundPendingAmount || 0)

  const canSendDraft =
    isSender &&
    invoice.status === "draft" &&
    !invoice.bookingEligibilityError &&
    (!invoice.bookingLink || invoice.bookingContext?.canSendAdditional === true)
  const canOpenHostedInvoice =
    ["paid", "refunded", "cancelled"].includes(invoice.status) ||
    (!invoice.bookingEligibilityError &&
      (!invoice.bookingLink || invoice.bookingContext?.canSendAdditional === true))
  const handleSendDraft = async () => {
    if (!canSendDraft || sendInFlight.current) return
    sendInFlight.current = true
    setIsSending(true)
    try {
      await sendInvoice({ invoiceId })
      if (isCurrentAccount()) toast.success("Invoice sent")
    } catch (error) {
      if (isCurrentAccount()) handleErrorWithContext(error, { action: "send invoice" })
    } finally {
      sendInFlight.current = false
      if (isCurrentAccount()) setIsSending(false)
    }
  }

  const handleChoosePayment = async (paymentMethod: "stripe_card" | "stripe_ach") => {
    if (
      !canPay ||
      isChoosing !== null ||
      (paymentMethod === "stripe_card" &&
        (!cardQuoteReady || invoice.selectedPaymentMethod === "stripe_ach")) ||
      (paymentMethod === "stripe_ach" &&
        (!achQuoteReady || invoice.selectedPaymentMethod === "stripe_card"))
    )
      return
    setIsChoosing(paymentMethod)
    try {
      const result = await choosePaymentMethod({ invoiceId, paymentMethod })
      if (!isCurrentAccount()) return
      if (result.url) {
        window.location.href = result.url
      } else {
        toast.success("Payment link created")
      }
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, { action: "create invoice payment link" })
    } finally {
      if (isCurrentAccount()) setIsChoosing(null)
    }
  }

  const handleOpenInvoice = async () => {
    setIsOpening(true)
    try {
      const url = await openHostedInvoice({ invoiceId })
      if (!isCurrentAccount()) return
      if (url) window.location.href = url
      else toast.error("Stripe has not provided an invoice link yet.")
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, { action: "open Stripe invoice" })
    } finally {
      if (isCurrentAccount()) setIsOpening(false)
    }
  }

  const handleRefundDeposit = async () => {
    setIsRefunding(true)
    try {
      const amount = refundAmount ? Math.round(Number(refundAmount) * 100) : undefined
      const key = `deposit-refund:${invoiceId}:${amount ?? "remaining"}`
      const requestId = sessionStorage.getItem(key) || crypto.randomUUID()
      sessionStorage.setItem(key, requestId)
      const result = await refundDeposit({ invoiceId, amount, requestId })
      if (!isCurrentAccount()) return
      sessionStorage.removeItem(key)
      if (result.status === "failed" || result.status === "canceled") {
        toast.error("Stripe declined this refund. You can try again.")
        return
      }
      toast.success(result.status === "succeeded" ? "Deposit refunded" : "Deposit refund pending")
      setRefundAmount("")
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, { action: "refund deposit" })
    } finally {
      if (isCurrentAccount()) setIsRefunding(false)
    }
  }

  return (
    <PageShell>
      <PageHeader
        actions={
          <Badge className="whitespace-normal capitalize" variant="outline">
            {statusLabel(invoice.status)}
          </Badge>
        }
        backLink={{ href: "/deals/invoices", label: "Invoices" }}
        description={isSender ? "Sent invoice" : "Received invoice"}
        title={invoice.title}
      />

      {isSender && invoice.status === "draft" && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <p className="text-muted-foreground text-sm">
            {invoice.bookingLink && !canSendDraft
              ? "This draft can be sent after the original booking is paid and eligible for additional charges."
              : "This draft has not been sent to the recipient."}
          </p>
          <Button
            className="min-h-11"
            disabled={!canSendDraft || isSending}
            onClick={handleSendDraft}
          >
            {isSending ? "Sending…" : "Send invoice"}
          </Button>
        </div>
      )}

      {!invoice.bookingLink &&
        invoice.bookingEligibilityError &&
        !["paid", "refunded", "cancelled"].includes(invoice.status) && (
          <p
            className="mb-6 rounded-xl border border-destructive/30 p-4 text-destructive text-sm"
            role="alert"
          >
            {invoice.bookingEligibilityError}
          </p>
        )}

      {invoice.bookingLink && (
        <section aria-label="Linked booking" className="mb-6 space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-muted-foreground text-xs">Additional booking charges</p>
              <h2 className="mt-1 break-words font-semibold">
                {invoice.bookingContext?.title || "Linked booking"}
              </h2>
              <p className="mt-1 break-all text-muted-foreground text-xs">
                {invoice.bookingLink.type === "rental" ? "Rental" : "Coaching"} reference:{" "}
                {invoice.bookingLink.id}
              </p>
            </div>
            {invoice.bookingContext && (
              <Button asChild className="min-h-11" variant="outline">
                <Link href={isSender ? invoice.bookingContext.managementHref : "/trips"}>
                  View booking
                </Link>
              </Button>
            )}
          </div>
          {invoice.bookingContext && (
            <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground text-xs">Dates</dt>
                <dd className="mt-1">
                  {formatDateForDisplay(invoice.bookingContext.startDate)} –{" "}
                  {formatDateForDisplay(invoice.bookingContext.endDate)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Original booking total</dt>
                <dd className="mt-1">{formatCurrency(invoice.bookingContext.baseAmount)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Booking payment</dt>
                <dd className="mt-1 capitalize">
                  {statusLabel(invoice.bookingContext.paymentStatus || "unpaid")}
                </dd>
              </div>
            </dl>
          )}
          <p className="text-muted-foreground text-sm">
            This invoice covers additional charges only. The original rental or coaching price is
            paid through the booking checkout and is not included here.
          </p>
          {invoice.bookingEligibilityError &&
            !["paid", "refunded", "cancelled"].includes(invoice.status) && (
              <p className="text-destructive text-sm" role="alert">
                {invoice.bookingEligibilityError}
              </p>
            )}
        </section>
      )}

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="min-w-0 overflow-hidden rounded-xl">
          <CardHeader className="border-b pb-5">
            <h2 className="font-semibold text-xl">Invoice details</h2>
            {invoice.description && (
              <CardDescription className="whitespace-pre-line break-words">
                {invoice.description}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-6 pt-5">
            <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-muted-foreground text-xs">From</dt>
                <dd className="mt-1 break-words font-medium">
                  {invoice.sender?.name || "Provider"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground text-xs">To</dt>
                <dd className="mt-1 break-words font-medium">
                  {invoice.recipient?.name || "Recipient"}
                </dd>
              </div>
              {invoice.dueDate && (
                <div className="min-w-0">
                  <dt className="text-muted-foreground text-xs">Due date</dt>
                  <dd className="mt-1 font-medium">{formatDateForDisplay(invoice.dueDate)}</dd>
                </div>
              )}
            </dl>
            <Separator />
            <div className="space-y-4">
              <h3 className="font-semibold text-sm">Line items</h3>
              {invoice.lineItems.map((item, index) => (
                <div
                  className="flex min-w-0 items-start justify-between gap-4 border-b pb-4 last:border-b-0 last:pb-0"
                  key={index}
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">{item.description}</p>
                    <p className="text-muted-foreground text-sm">
                      {item.quantity} × {formatCurrency(item.unitAmount)}
                    </p>
                  </div>
                  <p className="shrink-0 font-semibold text-sm">{formatCurrency(item.amount)}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <aside aria-label="Invoice payment details" className="min-w-0 space-y-5">
          <Card className="overflow-hidden rounded-xl">
            <CardHeader className="border-b pb-4">
              <h2 className="font-semibold text-xl">Payment summary</h2>
            </CardHeader>
            <CardContent className="space-y-5 pt-5">
              <div className="space-y-3 [&>div>span:last-child]:shrink-0 [&>div]:gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{formatCurrency(invoice.subtotal)}</span>
                </div>
                {invoice.taxAmount ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Tax</span>
                    <span>{formatCurrency(invoice.taxAmount)}</span>
                  </div>
                ) : null}
                {invoice.discountAmount ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Discount</span>
                    <span>-{formatCurrency(invoice.discountAmount)}</span>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
                  <span>Invoice total</span>
                  <span>{formatCurrency(invoice.total)}</span>
                </div>
                {invoice.selectedPaymentMethod === "stripe_card" &&
                isCentAmount(invoice.processingFee) ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Card processing fee</span>
                    <span>{formatCurrency(invoice.processingFee || 0)}</span>
                  </div>
                ) : null}
                {invoice.amountDue !== undefined && invoice.amountDue !== null ? (
                  <div className="flex flex-wrap justify-between gap-3 border-t pt-4 font-semibold text-xl">
                    <span>
                      {frozenTerms
                        ? invoice.status === "paid"
                          ? "Amount paid"
                          : "Amount due"
                        : "Invoice balance before payment fees"}
                    </span>
                    <span>{formatCurrency(invoice.amountDue)}</span>
                  </div>
                ) : null}
                {invoice.status === "paid" && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
                    <span>Remaining balance</span>
                    <span>{formatCurrency(0)}</span>
                  </div>
                )}
              </div>

              {invoice.hasHostedInvoice && (
                <Button
                  className="min-h-11 w-full whitespace-normal"
                  disabled={isOpening || !canOpenHostedInvoice}
                  onClick={handleOpenInvoice}
                  variant="outline"
                >
                  <ExternalLink className="mr-2 size-4 shrink-0" />
                  Open Stripe invoice
                </Button>
              )}
            </CardContent>
          </Card>
          {canPay && (
            <Card className="overflow-hidden rounded-xl">
              <CardHeader>
                <h2 className="font-semibold text-xl">Choose payment method</h2>
                <CardDescription>
                  Card payments include Stripe&apos;s standard US card processing fee. ACH Direct
                  Debit does not add that fee, but can take several business days to settle.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 [&>div>span:last-child]:shrink-0 [&>div]:gap-4">
                {invoice.paymentMethods.includes("stripe_card") &&
                  invoice.selectedPaymentMethod !== "stripe_ach" && (
                    <section
                      aria-label="Card payment breakdown"
                      className="space-y-3 rounded-lg border bg-muted/30 p-4"
                    >
                      <h3 className="font-semibold text-sm">Total when paying by card</h3>
                      {cardQuoteReady ? (
                        <dl className="space-y-3 text-sm">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <dt className="text-muted-foreground">Invoice amount</dt>
                            <dd>{formatCurrency(invoice.total)}</dd>
                          </div>
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <dt className="text-muted-foreground">Card processing fee</dt>
                            <dd>{formatCurrency(cardProcessingFee ?? 0)}</dd>
                          </div>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3 font-semibold text-lg">
                            <dt>Total by card</dt>
                            <dd>{formatCurrency(cardTotal ?? 0)}</dd>
                          </div>
                        </dl>
                      ) : (
                        <p className="text-destructive text-sm" role="alert">
                          Card payment totals are unavailable. Refresh this invoice or contact
                          support before paying by card.
                        </p>
                      )}
                    </section>
                  )}
                {invoice.paymentMethods.includes("stripe_card") && (
                  <Button
                    className="h-auto w-full justify-start whitespace-normal p-4"
                    disabled={
                      isChoosing !== null ||
                      !cardQuoteReady ||
                      invoice.selectedPaymentMethod === "stripe_ach"
                    }
                    onClick={() => handleChoosePayment("stripe_card")}
                    variant="outline"
                  >
                    {isChoosing === "stripe_card" ? (
                      <Loader2 className="mr-3 size-5 shrink-0 animate-spin" />
                    ) : (
                      <CreditCard className="mr-3 size-5 shrink-0" />
                    )}
                    <span className="min-w-0 break-words text-left">
                      <span className="block font-semibold">Pay by card</span>
                      <span className="text-muted-foreground text-sm">
                        {cardQuoteReady && cardTotal !== null
                          ? formatCurrency(cardTotal)
                          : "Total unavailable"}
                        {cardQuoteReady && cardProcessingFee !== null && cardProcessingFee > 0
                          ? ` includes ${formatCurrency(cardProcessingFee)} card processing fee`
                          : ""}
                      </span>
                    </span>
                  </Button>
                )}

                {invoice.paymentMethods.includes("stripe_ach") && (
                  <Button
                    className="h-auto w-full justify-start whitespace-normal p-4"
                    disabled={
                      isChoosing !== null ||
                      !achQuoteReady ||
                      invoice.selectedPaymentMethod === "stripe_card"
                    }
                    onClick={() => handleChoosePayment("stripe_ach")}
                    variant="outline"
                  >
                    {isChoosing === "stripe_ach" ? (
                      <Loader2 className="mr-3 size-5 shrink-0 animate-spin" />
                    ) : (
                      <Banknote className="mr-3 size-5 shrink-0" />
                    )}
                    <span className="min-w-0 break-words text-left">
                      <span className="block font-semibold">Pay by ACH Direct Debit</span>
                      <span className="text-muted-foreground text-sm">
                        {achQuoteReady && achTotal !== null
                          ? formatCurrency(achTotal)
                          : "Total unavailable"}
                        {achQuoteReady && achDeposit !== null
                          ? achDeposit > 0
                            ? ` includes ${formatCurrency(achDeposit)} refundable deposit`
                            : " no deposit required"
                          : ""}
                      </span>
                    </span>
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {(invoice.damageDepositAmount ||
            (achDeposit !== null && achDeposit > 0) ||
            invoice.depositStatus ||
            invoice.depositRefundAmount ||
            invoice.depositRefundPendingAmount) && (
            <Card className="overflow-hidden rounded-xl">
              <CardHeader>
                <h2 className="font-semibold text-xl">Damage deposit</h2>
                <CardDescription>
                  Deposits are collected only for ACH/debit invoice payments.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 [&>div>span:last-child]:shrink-0 [&>div]:gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Configured deposit</span>
                  <span>{achDeposit !== null ? formatCurrency(achDeposit) : "Not recorded"}</span>
                </div>
                {invoice.depositStatus && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Status</span>
                    <span>{statusLabel(invoice.depositStatus)}</span>
                  </div>
                )}
                {invoice.depositRefundAmount ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Refunded</span>
                    <span>{formatCurrency(invoice.depositRefundAmount)}</span>
                  </div>
                ) : null}

                {["failed", "canceled"].includes(invoice.depositLatestRefundStatus || "") && (
                  <p className="text-muted-foreground text-sm">The latest deposit refund failed.</p>
                )}
                {!!invoice.depositRefundPendingAmount && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Refund pending</span>
                    <span>{formatCurrency(invoice.depositRefundPendingAmount)}</span>
                  </div>
                )}
                {canRefundDeposit && (
                  <div className="space-y-2 pt-2">
                    <Label htmlFor="refundAmount">Refund amount</Label>
                    <Input
                      id="refundAmount"
                      max={remainingDeposit / 100}
                      min="0"
                      onChange={(event) => setRefundAmount(event.target.value)}
                      placeholder={`${formatCurrency(remainingDeposit)} remaining`}
                      type="number"
                      value={refundAmount}
                    />
                    <Button
                      className="min-h-11 w-full whitespace-normal"
                      disabled={isRefunding}
                      onClick={handleRefundDeposit}
                      variant="outline"
                    >
                      {isRefunding ? (
                        <Loader2 className="mr-2 size-4 animate-spin" />
                      ) : (
                        <RotateCcw className="mr-2 size-4 shrink-0" />
                      )}
                      Refund deposit
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </PageShell>
  )
}

export default function InvoiceDetailPage() {
  const params = useParams()
  const invoiceId = params.id as Id<"invoices">
  return (
    <AccountAuthBoundary
      loadingLabel="Connecting to your invoice..."
      signedOutDescription="You need to be signed in to view this invoice."
    >
      {(user) => <InvoiceDetailContent invoiceId={invoiceId} key={invoiceId} user={user} />}
    </AccountAuthBoundary>
  )
}
