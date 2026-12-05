"use client"

import { useSignIn, useUser } from "@clerk/nextjs"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardFooter } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  authReturnLink,
  readClerkTicket,
  safeReturnPath,
  stripClerkTicketFromAddress,
} from "@/lib/auth-return"

type ClerkError = {
  errors?: Array<{ message: string }>
}

function SignInPageContent() {
  const { signIn, setActive, isLoaded } = useSignIn()
  const { isSignedIn, isLoaded: userLoaded } = useUser()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [useEmailCode, setUseEmailCode] = useState(false)
  const [emailAddressId, setEmailAddressId] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [resendPending, setResendPending] = useState(false)
  const router = useRouter()
  const codeInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (emailAddressId) codeInput.current?.focus()
  }, [emailAddressId])

  useEffect(() => {
    if (!resendPending) return
    const timeout = window.setTimeout(() => setResendPending(false), 30_000)
    return () => window.clearTimeout(timeout)
  }, [resendPending])
  const searchParams = useSearchParams()
  const [ticketContext] = useState(() => readClerkTicket(searchParams))
  const attemptedTicket = useRef(false)
  const [ticketRetry, setTicketRetry] = useState(0)
  const mounted = useRef(true)
  const signedIn = useRef(isSignedIn)

  useLayoutEffect(() => {
    signedIn.current = isSignedIn
  }, [isSignedIn])

  useLayoutEffect(() => {
    mounted.current = true
    if (ticketContext) stripClerkTicketFromAddress()
    return () => {
      mounted.current = false
    }
  }, [ticketContext])

  // Memoize redirect URL to avoid recalculating
  const redirectUrl = useMemo(
    () =>
      safeReturnPath(
        searchParams.get("redirect_url") || (ticketContext ? "/motorsports/organization" : null)
      ),
    [searchParams, ticketContext]
  )

  useEffect(() => {
    if (!(ticketContext && isLoaded && userLoaded) || isSignedIn || attemptedTicket.current) return
    if (ticketContext.status === "sign_up" || ticketContext.status === "complete") return
    attemptedTicket.current = true
    if (ticketContext.status && ticketContext.status !== "sign_in") {
      setError("This invitation link is not valid. Ask your team admin for a new invitation.")
      return
    }
    setIsLoading(true)
    setError("")
    void (async () => {
      try {
        const result = await signIn.create({ strategy: "ticket", ticket: ticketContext.ticket })
        if (result.status !== "complete" || !result.createdSessionId) {
          throw new Error(
            "Additional sign-in verification is required. Open the original invitation again to continue."
          )
        }
        if (!mounted.current) return
        // A different sign-in may complete while this ticket is being verified.
        if (signedIn.current) {
          setIsLoading(false)
          return
        }
        await setActive({ session: result.createdSessionId })
        if (mounted.current) window.location.href = redirectUrl
      } catch {
        if (mounted.current) {
          setError(
            "Unable to use this sign-in link. It may have expired or already been used. Try again or ask your team admin for a new invitation."
          )
          setIsLoading(false)
        }
      }
    })()
  }, [ticketContext, isLoaded, userLoaded, isSignedIn, signIn, setActive, redirectUrl, ticketRetry])

  // Redirect if already authenticated
  useEffect(() => {
    if (userLoaded && isSignedIn && !ticketContext) {
      router.push(redirectUrl)
    }
  }, [isSignedIn, userLoaded, redirectUrl, ticketContext, router])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!(isLoaded && signIn) || isLoading) {
      return
    }

    setIsLoading(true)
    setError("")

    try {
      if (useEmailCode && !emailAddressId) {
        const attempt = await signIn.create({ identifier: email })
        const factor = attempt.supportedFirstFactors?.find(
          (factor) => factor.strategy === "email_code"
        )
        if (attempt.status !== "needs_first_factor" || factor?.strategy !== "email_code") {
          setError(
            "Email-code sign-in is not available for this account. Use another sign-in method."
          )
          return
        }
        await signIn.prepareFirstFactor({
          strategy: "email_code",
          emailAddressId: factor.emailAddressId,
        })
        setEmailAddressId(factor.emailAddressId)
        setResendPending(true)
        return
      }

      const result = useEmailCode
        ? await signIn.attemptFirstFactor({ strategy: "email_code", code })
        : await signIn.create({ identifier: email, password })

      if (result.status === "complete" && result.createdSessionId) {
        await setActive({ session: result.createdSessionId })
        router.push(redirectUrl)
      } else {
        setError(
          "Additional verification is required. Use another sign-in method or contact support."
        )
      }
    } catch (err: unknown) {
      const clerkError = err as ClerkError
      setError(clerkError?.errors?.[0]?.message || "Failed to sign in")
    } finally {
      setIsLoading(false)
    }
  }

  const resendCode = async () => {
    if (!(isLoaded && signIn && emailAddressId) || resendPending || isLoading) return
    setIsLoading(true)
    setError("")
    try {
      await signIn.prepareFirstFactor({ strategy: "email_code", emailAddressId })
      setCode("")
      setResendPending(true)
    } catch (err: unknown) {
      setError((err as ClerkError)?.errors?.[0]?.message || "Unable to resend the code. Try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const resetMethod = (emailCode: boolean) => {
    setUseEmailCode(emailCode)
    setEmailAddressId(null)
    setCode("")
    setPassword("")
    setError("")
    setResendPending(false)
  }

  let submitLabel = "Sign in"
  if (useEmailCode) submitLabel = emailAddressId ? "Verify and sign in" : "Send sign-in code"
  if (isLoading) submitLabel = "Please wait..."

  if (ticketContext) {
    return (
      <TicketSignInPanel
        context={ticketContext}
        error={error}
        isSignedIn={!!isSignedIn}
        loading={isLoading || !isLoaded || !userLoaded}
        onRetry={() => {
          attemptedTicket.current = false
          setTicketRetry((value) => value + 1)
        }}
        redirectUrl={redirectUrl}
      />
    )
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="text-center">
        <h1 className="mb-1 break-words font-bold text-2xl sm:mb-2 sm:text-3xl">Welcome Back</h1>
        <p className="text-muted-foreground text-xs sm:text-sm">
          Sign in to access your account and continue your track car rental experience
        </p>
      </div>

      <Card className="border bg-card shadow-sm">
        <CardContent className="p-6">
          <form className="space-y-4 sm:space-y-6" onSubmit={handleSubmit}>
            {error && (
              <div
                className="rounded-lg border border-destructive/50 bg-destructive/10 p-2 text-destructive text-xs sm:p-3 sm:text-sm"
                role="alert"
              >
                {error}
              </div>
            )}

            <div className="space-y-1.5 sm:space-y-2">
              <Label className="text-sm" htmlFor="email">
                Email
              </Label>
              <div className="relative">
                <Mail className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoComplete="email"
                  className="pl-10"
                  disabled={isLoading || Boolean(emailAddressId)}
                  id="email"
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  type="email"
                  value={email}
                />
              </div>
            </div>

            {!useEmailCode && (
              <div className="space-y-1.5 sm:space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-sm" htmlFor="password">
                    Password
                  </Label>
                  <Link
                    className="font-medium text-primary text-xs transition-colors hover:text-primary/80 sm:text-sm"
                    href="/reset-password"
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative">
                  <Lock className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    autoComplete="current-password"
                    className="pr-10 pl-10"
                    disabled={isLoading}
                    id="password"
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    required
                    type={showPassword ? "text" : "password"}
                    value={password}
                  />
                  <button
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                    onClick={(e) => {
                      e.preventDefault()
                      setShowPassword(!showPassword)
                    }}
                    type="button"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>
            )}
            {useEmailCode && emailAddressId && (
              <div className="space-y-2">
                <Label htmlFor="verification-code">Verification code</Label>
                <p aria-live="polite" className="text-muted-foreground text-sm">
                  Enter the code sent to your email.
                </p>
                <Input
                  autoComplete="one-time-code"
                  disabled={isLoading}
                  id="verification-code"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  pattern="[0-9]{6}"
                  ref={codeInput}
                  required
                  value={code}
                />
              </div>
            )}
            <Button
              className="w-full"
              disabled={isLoading || !isLoaded || (Boolean(emailAddressId) && code.length !== 6)}
              size="lg"
              type="submit"
            >
              {submitLabel}
              <ArrowRight className="ml-2 size-4" />
            </Button>
          </form>
          {useEmailCode && emailAddressId && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                disabled={isLoading || resendPending}
                onClick={resendCode}
                type="button"
                variant="outline"
              >
                Resend code
              </Button>
              <Button
                disabled={isLoading}
                onClick={() => resetMethod(true)}
                type="button"
                variant="ghost"
              >
                Change email
              </Button>
              {resendPending && (
                <p aria-live="polite" className="w-full text-muted-foreground text-xs">
                  You can request another code after 30 seconds.
                </p>
              )}
            </div>
          )}
          <Button
            className="mt-4 w-full"
            disabled={isLoading}
            onClick={() => resetMethod(!useEmailCode)}
            type="button"
            variant="ghost"
          >
            {useEmailCode ? "Use a password instead" : "Use an email code instead"}
          </Button>
        </CardContent>

        <CardFooter className="flex flex-col space-y-3 sm:space-y-4">
          <div className="relative w-full text-center text-xs sm:text-sm">
            <Separator className="absolute top-1/2 right-0 left-0" />
            <span className="relative z-10 bg-card px-2 text-muted-foreground">Or</span>
          </div>

          <div className="flex w-full flex-col gap-2 sm:gap-3">
            <Button
              className="w-full"
              disabled={isLoading || !isLoaded}
              onClick={() => {
                if (signIn) {
                  signIn.authenticateWithRedirect({
                    strategy: "oauth_google",
                    redirectUrl: authReturnLink("/sso-callback", redirectUrl),
                    redirectUrlComplete: redirectUrl,
                  })
                }
              }}
              type="button"
              variant="outline"
            >
              <svg className="mr-2 size-4" viewBox="0 0 24 24">
                <title>Google logo</title>
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  fill="currentColor"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="currentColor"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="currentColor"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="currentColor"
                />
              </svg>
              <span className="hidden sm:inline">Continue with Google</span>
              <span className="sm:hidden">Google</span>
            </Button>
          </div>

          <div className="text-center text-xs sm:text-sm">
            <span className="text-muted-foreground">Don't have an account? </span>
            <Link
              className="font-medium text-primary transition-colors hover:text-primary/80"
              href={authReturnLink("/sign-up", redirectUrl)}
            >
              Sign up
            </Link>
          </div>
        </CardFooter>
      </Card>
    </div>
  )
}

function TicketSignInPanel({
  context,
  error,
  isSignedIn,
  loading,
  onRetry,
  redirectUrl,
}: {
  context: { ticket: string; status: string | null }
  error: string
  isSignedIn: boolean
  loading: boolean
  onRetry: () => void
  redirectUrl: string
}) {
  let content: React.ReactNode
  if (loading) {
    content = <output>Verifying your sign-in link…</output>
  } else if (isSignedIn || context.status === "complete") {
    content = (
      <>
        <p>Review team invitations in the organization switcher using your own account.</p>
        <Button asChild>
          <a href={isSignedIn ? redirectUrl : authReturnLink("/sign-in", redirectUrl)}>
            Continue to team workspace
          </a>
        </Button>
      </>
    )
  } else if (context.status === "sign_up") {
    content = (
      <>
        <p>Create your personal account to accept this team invitation.</p>
        <Button asChild>
          <Link href={authReturnLink("/sign-up", redirectUrl, context)}>Create account</Link>
        </Button>
      </>
    )
  } else {
    content = (
      <>
        <p>Your sign-in link could not be completed.</p>
        {error && (!context.status || context.status === "sign_in") ? (
          <Button onClick={onRetry} type="button">
            Try again
          </Button>
        ) : null}
      </>
    )
  }
  return (
    <Card className="border bg-card shadow-sm">
      <CardContent className="space-y-4 p-6">
        <h1 className="font-bold text-2xl">Join your team</h1>
        {error ? <p role="alert">{error}</p> : null}
        {content}
        <a href={authReturnLink("/sign-in", redirectUrl)}>Use another sign-in method</a>
      </CardContent>
    </Card>
  )
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3 sm:space-y-4">
          <div className="text-center">
            <h1 className="mb-1 break-words font-bold text-2xl sm:mb-2 sm:text-3xl">
              Welcome Back
            </h1>
            <p className="text-muted-foreground text-xs sm:text-sm">
              Sign in to access your account and continue your track car rental experience
            </p>
          </div>
          <div className="text-center">
            <p className="text-muted-foreground">Loading...</p>
          </div>
        </div>
      }
    >
      <SignInPageContent />
    </Suspense>
  )
}
