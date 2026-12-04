import type { WebhookEvent } from "@clerk/backend"
import type { StripeEventHandlers } from "@convex-dev/stripe"
import { httpRouter } from "convex/server"
import type Stripe from "stripe"
import { Webhook } from "svix"
import { internal } from "./_generated/api"
import { type ActionCtx, httpAction } from "./_generated/server"
import { resendComponent } from "./emails"
import { logError } from "./logger"
import { rateLimiter } from "./rateLimiter"
import { readReturnPhoto, returnPhotoOptions, uploadReturnPhoto } from "./returnEvidence"
import { isSeatPaymentMetadata } from "./seatPayments"
import { isFullSeatMetadata } from "./paidSeatPaymentRules"
import { registerStripeRevocationWebhook } from "./stripeRevocationRouting"
import { registerScopedStripeWebhook } from "./stripeWebhookRouting"

function stripeObjectId(value: string | { id: string } | null): string | undefined {
  return typeof value === "string" ? value : value?.id
}

// Rental checkout creates destination charges on our platform account. Connected
// accounts can set arbitrary metadata on their own charges.
function rentalMetadata(metadata: Stripe.Metadata | null, account?: string) {
  if (
    account ||
    !metadata ||
    metadata.type ||
    !metadata.reservationId ||
    !metadata.renterId ||
    !metadata.ownerId
  ) {
    return null
  }
  return {
    reservationId: metadata.reservationId,
    renterId: metadata.renterId,
    ownerId: metadata.ownerId,
  }
}

async function syncRefundEvent(
  ctx: Pick<ActionCtx, "runAction">,
  event: Stripe.RefundCreatedEvent | Stripe.RefundUpdatedEvent | Stripe.RefundFailedEvent
) {
  if (event.account) return
  const refund = event.data.object
  const fullIntentId = stripeObjectId(refund.payment_intent)
  if (
    fullIntentId &&
    (
      await ctx.runAction(internal.paidSeatFullRefundProvider.syncRefundEvent, {
        eventId: event.id,
        paymentIntentId: fullIntentId,
        expectedChargeId: stripeObjectId(refund.charge),
        requestedRefundId: refund.id,
        eventLivemode: event.livemode,
      })
    ).routed
  )
    return
  if (refund.metadata?.type === "invoice_damage_deposit_refund") {
    const chargeId = stripeObjectId(refund.charge)
    if (chargeId && refund.metadata.invoiceId) {
      await ctx.runAction(internal.invoices.syncDepositRefund, {
        invoiceId: refund.metadata.invoiceId,
        chargeId,
      })
    }
    return
  }
  const seatIntentId = stripeObjectId(refund.payment_intent)
  if (
    seatIntentId &&
    (
      await ctx.runAction(internal.seatRefundProvider.syncSeatRefunds, {
        paymentIntentId: seatIntentId,
        expectedChargeId: stripeObjectId(refund.charge),
        requestedRefundId: refund.id,
        eventLivemode: event.livemode,
      })
    ).routed
  )
    return
  if (event.type === "refund.created") return
  const intentId = stripeObjectId(refund.payment_intent)
  if (intentId) {
    await ctx.runAction(internal.stripe.syncChargeRefunds, {
      stripePaymentIntentId: intentId,
      chargeId: stripeObjectId(refund.charge),
    })
  }
}

async function reconcileInvoiceWebhook(
  ctx: Pick<ActionCtx, "runAction">,
  event:
    | Stripe.InvoicePaidEvent
    | Stripe.InvoicePaymentFailedEvent
    | Stripe.InvoiceVoidedEvent
    | Stripe.InvoiceMarkedUncollectibleEvent
) {
  if (event.account) return
  await ctx.runAction(internal.invoices.reconcilePaymentEvent, {
    eventId: event.id,
    eventType: event.type,
    stripeInvoiceId: event.data.object.id as string,
  })
}

const http = httpRouter()
http.route({ path: "/return-photo", method: "GET", handler: readReturnPhoto })
http.route({ path: "/return-photo", method: "POST", handler: uploadReturnPhoto })
http.route({ path: "/return-photo", method: "OPTIONS", handler: returnPhotoOptions })

// Distinct full-payment metadata never enters legacy deposit/balance handlers.
async function routeFullSeat(
  ctx: Pick<ActionCtx, "runQuery" | "runAction">,
  event: {
    id: string
    account?: string
    type: string
    data: { object: { id: string; metadata?: Record<string, string> | null } }
  }
) {
  if (!isFullSeatMetadata(event.data.object.metadata)) return false
  if (event.account) return true
  if (
    !(await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    }))
  )
    await ctx.runAction(internal.paidSeatCheckout.ingest, {
      eventId: event.id,
      objectId: event.data.object.id,
      kind: event.type.startsWith("checkout.session.") ? "session" : "intent",
    })
  return true
}

// Ingress validates signature, scope, mode and version before these handlers.
const stripeEventHandlers: StripeEventHandlers = {
  // Custom handler for payment_intent.succeeded
  "payment_intent.succeeded": async (ctx, event: Stripe.PaymentIntentSucceededEvent) => {
    if (await routeFullSeat(ctx, event)) return

    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      // Already processed, skip silently
      return
    }

    const paymentIntent = event.data.object

    if (isSeatPaymentMetadata(paymentIntent.metadata)) {
      // Seat destination charges belong to the platform, never a connected account.
      if (event.account) return
      await ctx.runMutation(internal.seatPayments.ingestPaymentIntentEvent, {
        eventId: event.id,
        eventType: "payment_intent.succeeded",
        paymentIntentId: paymentIntent.id,
        metadata: paymentIntent.metadata ?? {},
      })
      return
    }

    const rental = rentalMetadata(paymentIntent.metadata, event.account)
    if (rental) {
      await ctx.runMutation(internal.stripe.ingestRentalPaymentEvent, {
        eventId: event.id,
        eventType: event.type,
        stripePaymentIntentId: paymentIntent.id,
        currency: paymentIntent.currency,
        amount: paymentIntent.amount_received,
        stripeChargeId: stripeObjectId(paymentIntent.latest_charge),
        ...rental,
      })
      return
    }
    if (!event.account && paymentIntent.metadata?.type === "damage_invoice") {
      // Handle damage invoice payment
      const damageInvoiceId = paymentIntent.metadata.damageInvoiceId
      if (damageInvoiceId) {
        await ctx.runMutation(internal.damageInvoices.handlePaymentSuccess, {
          damageInvoiceId: damageInvoiceId as any,
          stripeChargeId: (paymentIntent.latest_charge as string) || "",
          stripePaymentIntentId: paymentIntent.id,
        })
      }
    } else if (
      !event.account &&
      (paymentIntent.metadata?.type === "custom_invoice" || !paymentIntent.metadata?.type)
    ) {
      if (
        await ctx.runAction(internal.invoices.reconcilePaymentEvent, {
          eventId: event.id,
          eventType: event.type,
          stripePaymentIntentId: paymentIntent.id,
          localInvoiceId:
            paymentIntent.metadata?.type === "custom_invoice"
              ? paymentIntent.metadata.invoiceId
              : undefined,
        })
      )
        return
    } else if (!event.account && paymentIntent.metadata?.type === "coaching_booking") {
      // Handle coaching booking payment
      const bookingId = paymentIntent.metadata.coachingBookingId
      if (bookingId) {
        await ctx.runMutation(internal.coachingPayments.handlePaymentSuccess, {
          bookingId: bookingId as any,
          stripePaymentIntentId: paymentIntent.id,
        })
      }
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // Custom handler for payment_intent.payment_failed
  "payment_intent.payment_failed": async (ctx, event: Stripe.PaymentIntentPaymentFailedEvent) => {
    if (await routeFullSeat(ctx, event)) return

    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const paymentIntent = event.data.object

    if (isSeatPaymentMetadata(paymentIntent.metadata)) {
      // Seat destination charges belong to the platform, never a connected account.
      if (event.account) return
      await ctx.runMutation(internal.seatPayments.ingestPaymentIntentEvent, {
        eventId: event.id,
        eventType: "payment_intent.payment_failed",
        paymentIntentId: paymentIntent.id,
        metadata: paymentIntent.metadata ?? {},
        failureReason: paymentIntent.last_payment_error?.message,
      })
      return
    }

    const rental = rentalMetadata(paymentIntent.metadata, event.account)
    if (rental) {
      await ctx.runMutation(internal.stripe.ingestRentalPaymentEvent, {
        eventId: event.id,
        eventType: event.type,
        stripePaymentIntentId: paymentIntent.id,
        currency: paymentIntent.currency,
        amount: paymentIntent.amount,
        failureReason: paymentIntent.last_payment_error?.message,
        ...rental,
      })
      return
    }
    if (!event.account && paymentIntent.metadata?.type === "coaching_booking") {
      const bookingId = paymentIntent.metadata.coachingBookingId
      if (bookingId) {
        await ctx.runMutation(internal.coachingPayments.handlePaymentFailure, {
          bookingId: bookingId as any,
          failureReason: paymentIntent.last_payment_error?.message,
        })
      }
    } else if (
      !event.account &&
      (await ctx.runAction(internal.invoices.reconcilePaymentEvent, {
        eventId: event.id,
        eventType: event.type,
        stripePaymentIntentId: paymentIntent.id,
        localInvoiceId:
          paymentIntent.metadata?.type === "custom_invoice"
            ? paymentIntent.metadata.invoiceId
            : undefined,
      }))
    ) {
      return
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // ACH Direct Debit can enter processing before final success or late failure.
  "payment_intent.processing": async (ctx, event: Stripe.PaymentIntentProcessingEvent) => {
    if (await routeFullSeat(ctx, event)) return

    if (event.account) return
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const paymentIntent = event.data.object
    if (
      await ctx.runAction(internal.invoices.reconcilePaymentEvent, {
        eventId: event.id,
        eventType: event.type,
        stripePaymentIntentId: paymentIntent.id,
        localInvoiceId:
          paymentIntent.metadata?.type === "custom_invoice"
            ? paymentIntent.metadata.invoiceId
            : undefined,
      })
    )
      return

    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // Handle charge.dispute.created
  "charge.dispute.created": async (ctx, event: Stripe.ChargeDisputeCreatedEvent) => {
    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const dispute = event.data.object
    const paymentIntentId = dispute.payment_intent as string

    if (paymentIntentId) {
      await ctx.runMutation(internal.stripe.handleDisputeCreated, {
        stripePaymentIntentId: paymentIntentId,
        disputeId: dispute.id,
        disputeReason: dispute.reason || undefined,
        disputeAmount: dispute.amount,
      })
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // Handle charge.refunded
  "charge.refunded": async (ctx, event: Stripe.ChargeRefundedEvent) => {
    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    if (event.account) return
    const charge = event.data.object
    const paymentIntentId = stripeObjectId(charge.payment_intent)
    if (
      paymentIntentId &&
      (
        await ctx.runAction(internal.paidSeatFullRefundProvider.syncRefundEvent, {
          eventId: event.id,
          paymentIntentId,
          expectedChargeId: charge.id,
          eventLivemode: event.livemode,
        })
      ).routed
    )
      return
    const rental = rentalMetadata(charge.metadata)
    if (
      paymentIntentId &&
      (
        await ctx.runAction(internal.seatRefundProvider.syncSeatRefunds, {
          paymentIntentId,
          expectedChargeId: charge.id,
          eventLivemode: event.livemode,
        })
      ).routed
    )
      return
    if (paymentIntentId && charge.amount_refunded > 0) {
      await ctx.runAction(internal.stripe.syncChargeRefunds, {
        stripePaymentIntentId: paymentIntentId,
        chargeId: charge.id,
        reservationId: rental?.reservationId,
        requireMatchingPayment: Boolean(rental),
      })
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  "refund.created": syncRefundEvent,
  "refund.updated": syncRefundEvent,
  "refund.failed": syncRefundEvent,

  // Handle payout.failed
  "payout.failed": async (ctx, event: Stripe.PayoutFailedEvent) => {
    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const payout = event.data.object

    if (!event.account) throw new Error("Missing Connect account")
    await ctx.runAction(internal.stripe.reconcilePayoutFailure, {
      eventId: event.id,
      stripeAccountId: event.account,
      payoutId: payout.id,
      failureReason: payout.failure_message || undefined,
    })

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // Handle payment_intent.canceled
  "payment_intent.canceled": async (ctx, event: Stripe.PaymentIntentCanceledEvent) => {
    if (await routeFullSeat(ctx, event)) return

    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const paymentIntent = event.data.object

    if (isSeatPaymentMetadata(paymentIntent.metadata)) {
      // Seat destination charges belong to the platform, never a connected account.
      if (event.account) return
      await ctx.runMutation(internal.seatPayments.ingestPaymentIntentEvent, {
        eventId: event.id,
        eventType: "payment_intent.canceled",
        paymentIntentId: paymentIntent.id,
        metadata: paymentIntent.metadata ?? {},
        failureReason: "Payment was canceled",
      })
      return
    }

    const rental = rentalMetadata(paymentIntent.metadata, event.account)
    if (rental) {
      await ctx.runMutation(internal.stripe.ingestRentalPaymentEvent, {
        eventId: event.id,
        eventType: event.type,
        stripePaymentIntentId: paymentIntent.id,
        currency: paymentIntent.currency,
        amount: paymentIntent.amount,
        ...rental,
      })
      return
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  "checkout.session.expired": async (ctx, event: Stripe.CheckoutSessionExpiredEvent) => {
    if (await routeFullSeat(ctx, event)) return

    const session = event.data.object
    const rental = rentalMetadata(session.metadata, event.account)
    if (!rental) return
    if (session.amount_total == null || !session.currency) {
      throw new Error("Missing rental checkout total")
    }
    await ctx.runMutation(internal.stripe.ingestRentalCheckoutExpired, {
      ...rental,
      eventId: event.id,
      stripeCheckoutSessionId: session.id,
      amount: session.amount_total,
      currency: session.currency,
      mode: session.mode,
      status: session.status ?? "",
      paymentStatus: session.payment_status,
    })
  },

  // Handle checkout.session.completed
  "checkout.session.completed": async (ctx, event: Stripe.CheckoutSessionCompletedEvent) => {
    if (await routeFullSeat(ctx, event)) return

    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    const session = event.data.object
    const intentId = stripeObjectId(session.payment_intent)
    const rental = rentalMetadata(session.metadata, event.account)
    if (session.mode === "payment" && intentId && rental) {
      if (session.amount_total == null || !session.currency) {
        throw new Error("Missing rental checkout total")
      }
      await ctx.runMutation(internal.stripe.bindRentalCheckoutIntent, {
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: intentId,
        amount: session.amount_total,
        currency: session.currency,
        ...rental,
      })
    }

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  // Handle account.updated - updates Stripe Connect account status
  "account.updated": async (ctx, event: Stripe.AccountUpdatedEvent) => {
    // Check idempotency
    const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
      eventId: event.id,
      source: "stripe",
    })

    if (alreadyProcessed) {
      return
    }

    if (!event.account) throw new Error("Missing Connect account")
    await ctx.runAction(internal.stripe.reconcileConnectedAccount, {
      stripeAccountId: event.account,
    })

    // Record successful processing
    await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
      eventId: event.id,
      source: "stripe",
      eventType: event.type,
    })
  },

  "invoice.paid": reconcileInvoiceWebhook,
  "invoice.payment_failed": reconcileInvoiceWebhook,
  "invoice.voided": reconcileInvoiceWebhook,
  "invoice.marked_uncollectible": reconcileInvoiceWebhook,
}
registerScopedStripeWebhook(http, "platform", stripeEventHandlers)
registerScopedStripeWebhook(http, "legacyConnect", stripeEventHandlers)
registerScopedStripeWebhook(http, "connect", stripeEventHandlers)
registerStripeRevocationWebhook(http)

// Add this route to your http router (after the Stripe route)
http.route({
  path: "/clerk-users-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // Rate limit webhook endpoints: 100 requests per minute per IP
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "unknown"

    const rateLimitStatus = await rateLimiter.limit(ctx, "webhookEndpoint", {
      key: ip,
    })

    if (!rateLimitStatus.ok) {
      return new Response("Too many requests", {
        status: 429,
        headers: {
          "Retry-After": Math.ceil((rateLimitStatus.retryAfter - Date.now()) / 1000).toString(),
        },
      })
    }

    const event = await validateRequest(request)
    if (!event) {
      return new Response("Error occured", { status: 400 })
    }

    // Check idempotency using svix-id header
    const svixId = request.headers.get("svix-id")
    if (svixId) {
      const alreadyProcessed = await ctx.runQuery(internal.webhookIdempotency.checkWebhookEvent, {
        eventId: svixId,
        source: "clerk",
      })

      if (alreadyProcessed && event.type !== "user.deleted") {
        // Deletion replays may retry previously deferred local cleanup; the
        // durable tombstone makes completed cleanup idempotent.
        return new Response(null, { status: 200 })
      }
    }

    switch (event.type) {
      case "organization.created":
      case "organization.updated":
        await ctx.runMutation(internal.teamOrganizations.recordOrganization, {
          organizationId: event.data.id,
          deleted: false,
          providerUpdatedAt: event.data.updated_at,
        })
        break
      case "organization.deleted":
        if (!event.data.id) return new Response("Missing organization ID", { status: 400 })
        await ctx.runMutation(internal.teamOrganizations.recordOrganization, {
          organizationId: event.data.id,
          deleted: true,
          providerUpdatedAt: 0,
        })
        break
      case "organizationMembership.created":
      case "organizationMembership.updated":
      case "organizationMembership.deleted":
        await ctx.runMutation(internal.teamOrganizations.recordOrganization, {
          organizationId: event.data.organization.id,
          deleted: false,
          providerUpdatedAt: event.data.organization.updated_at,
        })
        await ctx.runMutation(internal.teamOrganizations.recordMembership, {
          organizationId: event.data.organization.id,
          userId: event.data.public_user_data.user_id,
          membershipId: event.data.id,
          role: event.data.role,
          active: event.type !== "organizationMembership.deleted",
          providerUpdatedAt: event.data.updated_at,
        })
        break
      case "user.created": // intentional fallthrough
      case "user.updated":
        await ctx.runMutation(internal.users.upsertFromClerk, {
          data: event.data,
        })
        break

      case "user.deleted": {
        const clerkUserId = event.data.id
        if (!clerkUserId) return new Response("Missing deleted Clerk user ID", { status: 400 })
        await ctx.runMutation(internal.users.confirmProviderDeletion, { subject: clerkUserId })
        try {
          await ctx.runAction(internal.users.performUserDeletionWithChecks, { clerkUserId })
        } catch {
          // The signed provider fact is durable even when local financial cleanup
          // is held. Acknowledge it; bounded reconciliation preserves all blockers.
          await ctx.scheduler.runAfter(2 * 60_000, internal.users.reconcileAccountDeletion, {
            subject: clerkUserId,
            attempt: 0,
          })
        }
        break
      }
      default:
        // Ignored Clerk webhook event - still record to prevent reprocessing
        break
    }

    // Record successful processing
    if (svixId) {
      await ctx.runMutation(internal.webhookIdempotency.recordWebhookEvent, {
        eventId: svixId,
        source: "clerk",
        eventType: event.type,
      })
    }

    return new Response(null, { status: 200 })
  }),
})

async function validateRequest(req: Request): Promise<WebhookEvent | null> {
  const payloadString = await req.text()
  const id = req.headers.get("svix-id")
  const timestamp = req.headers.get("svix-timestamp")
  const signature = req.headers.get("svix-signature")
  if (!(id && timestamp && signature)) return null
  const secret = process.env.CLERK_WEBHOOK_SECRET
  if (!secret) throw new Error("Clerk webhook secret is not configured")
  try {
    return new Webhook(secret).verify(payloadString, {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": signature,
    }) as unknown as WebhookEvent
  } catch (error) {
    logError(error, "Error verifying webhook event")
    return null
  }
}

// Resend webhook for email status tracking
http.route({
  path: "/resend-webhook",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    // Rate limit webhook endpoints: 100 requests per minute per IP
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown"

    const rateLimitStatus = await rateLimiter.limit(ctx, "webhookEndpoint", {
      key: ip,
    })

    if (!rateLimitStatus.ok) {
      return new Response("Too many requests", {
        status: 429,
        headers: {
          "Retry-After": Math.ceil((rateLimitStatus.retryAfter - Date.now()) / 1000).toString(),
        },
      })
    }

    return await resendComponent.handleResendEventWebhook(ctx, req)
  }),
})

export default http
