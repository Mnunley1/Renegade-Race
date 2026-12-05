"use client"

import { useSignUp, useUser } from "@clerk/nextjs"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardFooter } from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useLayoutEffect, useRef, useState } from "react"
import {
  authReturnLink,
  readClerkTicket,
  safeReturnPath,
  stripClerkTicketFromAddress,
} from "@/lib/auth-return"
import { handleError } from "@/lib/error-handler"

type ClerkError = {
  errors?: Array<{ message: string }>
}

function SignUpPageContent() {
  const { signUp, isLoaded, setActive } = useSignUp()
  const { isSignedIn } = useUser()
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [termsAccepted, setTermsAccepted] = useState(false)
  const router = useRouter()
  const searchParams = useSearchParams()
  const [ticketContext] = useState(() => readClerkTicket(searchParams))
  const redirectUrl = safeReturnPath(
    searchParams.get("redirect_url") || (ticketContext ? "/motorsports/organization" : null)
  )
  const invitedSignup = ticketContext?.status === "sign_up"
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isLoaded || isLoading || (ticketContext && (!invitedSignup || isSignedIn))) {
      return
    }

    if (!termsAccepted) {
      setError("You must accept the Terms of Service and Privacy Policy to create an account.")
      return
    }

    setIsLoading(true)
    setError("")

    try {
      // Create the sign-up
      const result = await signUp.create({
        firstName,
        lastName,
        password,
        ...(invitedSignup
          ? { strategy: "ticket" as const, ticket: ticketContext.ticket }
          : { emailAddress: email }),
      })

      if (invitedSignup && (!mounted.current || signedIn.current)) return

      // Check if email verification is needed
      if (result.status === "missing_requirements") {
        // Check if email verification is actually needed
        const needsEmailVerification =
          signUp.unverifiedFields?.includes("email_address") ||
          signUp.status === "missing_requirements"

        if (needsEmailVerification) {
          // Send email verification
          try {
            await signUp.prepareEmailAddressVerification({
              strategy: "email_code",
            })
            if (invitedSignup && (!mounted.current || signedIn.current)) return
            // Redirect to verification page
            router.push(authReturnLink("/verify-email", redirectUrl))
          } catch (verifyErr: unknown) {
            if (invitedSignup && (!mounted.current || signedIn.current)) return
            const verifyError = verifyErr as ClerkError
            handleError(verifyError, { showToast: false })
            setError(
              verifyError?.errors?.[0]?.message ||
                "Account created but failed to send verification email. Please try resending from the verification page."
            )
            setIsLoading(false)
            // Still redirect to verification page so user can resend
            setTimeout(() => {
              if (invitedSignup && (!mounted.current || signedIn.current)) return
              router.push(authReturnLink("/verify-email", redirectUrl))
            }, 2000)
          }
        } else {
          // If sign-up is complete, redirect to home
          router.push(redirectUrl)
        }
      } else if (result.status === "complete") {
        // Sign-up is complete, set active session
        if (result.createdSessionId && setActive) {
          await setActive({ session: result.createdSessionId })
        }
        if (!invitedSignup || mounted.current) router.push(redirectUrl)
      } else {
        // Unknown status, redirect to verification page as fallback
        router.push(authReturnLink("/verify-email", redirectUrl))
      }
    } catch (err: unknown) {
      if (invitedSignup && (!mounted.current || signedIn.current)) return
      const clerkError = err as ClerkError
      handleError(clerkError, { showToast: false })
      setError(clerkError?.errors?.[0]?.message || "Failed to create account")
      setIsLoading(false)
    }
  }

  if (ticketContext && (!invitedSignup || isSignedIn)) {
    return (
      <Card>
        <CardContent className="space-y-4 p-6">
          <h1 className="font-bold text-2xl">Join your team</h1>
          <p>
            {isSignedIn
              ? "Review invitations for your current account in the team workspace."
              : "Sign in with your invitation to continue."}
          </p>
          <Button asChild>
            <Link
              href={
                isSignedIn ? redirectUrl : authReturnLink("/sign-in", redirectUrl, ticketContext)
              }
            >
              Continue
            </Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="text-center">
        <h1 className="mb-1 break-words font-bold text-2xl sm:mb-2 sm:text-3xl">
          Create your account
        </h1>
        <p className="text-muted-foreground text-xs sm:text-sm">
          Join Renegade and start renting high-performance track cars
        </p>
      </div>

      <Card className="border bg-card shadow-sm">
        <CardContent className="p-6">
          <form className="space-y-4 sm:space-y-6" onSubmit={handleSubmit}>
            {error && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-2 text-destructive text-xs sm:p-3 sm:text-sm">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:gap-4 min-[360px]:grid-cols-2">
              <div className="space-y-1.5 sm:space-y-2">
                <Label className="text-sm" htmlFor="firstName">
                  First Name
                </Label>
                <div className="relative">
                  <User className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-10"
                    disabled={isLoading}
                    id="firstName"
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="John"
                    required
                    type="text"
                    value={firstName}
                  />
                </div>
              </div>
              <div className="space-y-1.5 sm:space-y-2">
                <Label className="text-sm" htmlFor="lastName">
                  Last Name
                </Label>
                <Input
                  disabled={isLoading}
                  id="lastName"
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Doe"
                  required
                  type="text"
                  value={lastName}
                />
              </div>
            </div>

            {invitedSignup ? (
              <p>Your invitation verifies the email address for your new account.</p>
            ) : (
              <div className="space-y-1.5 sm:space-y-2">
                <Label className="text-sm" htmlFor="email">
                  Email
                </Label>
                <div className="relative">
                  <Mail className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-10"
                    disabled={isLoading}
                    id="email"
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                    type="email"
                    value={email}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5 sm:space-y-2">
              <Label className="text-sm" htmlFor="password">
                Password
              </Label>
              <div className="relative">
                <Lock className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pr-10 pl-10"
                  disabled={isLoading}
                  id="password"
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  required
                  type={showPassword ? "text" : "password"}
                  value={password}
                />
                <button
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
              <p className="text-muted-foreground text-xs sm:text-sm">
                Must be at least 8 characters with a mix of letters and numbers
              </p>
            </div>

            {/* Clerk CAPTCHA widget */}
            <div data-cl-theme="auto" id="clerk-captcha" />

            <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
              <div className="flex items-start gap-3">
                <Checkbox
                  checked={termsAccepted}
                  id="terms"
                  onCheckedChange={(checked) => setTermsAccepted(checked === true)}
                  required
                />
                <Label className="cursor-pointer text-xs sm:text-sm" htmlFor="terms">
                  I have read and agree to the{" "}
                  <Link
                    className="text-primary underline hover:text-primary/80"
                    href="/terms"
                    rel="noopener"
                    target="_blank"
                  >
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link
                    className="text-primary underline hover:text-primary/80"
                    href="/privacy"
                    rel="noopener"
                    target="_blank"
                  >
                    Privacy Policy
                  </Link>
                </Label>
              </div>
            </div>

            <Button
              className="w-full"
              disabled={isLoading || !termsAccepted}
              size="lg"
              type="submit"
            >
              {isLoading ? "Creating account..." : "Create account"}
              <ArrowRight className="ml-2 size-4" />
            </Button>
          </form>
        </CardContent>

        <CardFooter className="flex flex-col space-y-3 sm:space-y-4">
          <div className="relative w-full text-center text-xs sm:text-sm">
            <Separator className="absolute top-1/2 right-0 left-0" />
            <span className="relative z-10 bg-card px-2 text-muted-foreground">
              Or sign up with
            </span>
          </div>

          <div className="flex w-full flex-col gap-2 sm:gap-3">
            <Button
              className="w-full"
              disabled={isLoading || !isLoaded || invitedSignup}
              onClick={() => {
                if (signUp) {
                  signUp.authenticateWithRedirect({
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

          <div className="space-y-3 text-center">
            <div className="text-xs sm:text-sm">
              <span className="text-muted-foreground">Already have an account? </span>
              <Link
                className="font-medium text-primary transition-colors hover:text-primary/80"
                href={authReturnLink("/sign-in", redirectUrl, ticketContext)}
              >
                Sign in
              </Link>
            </div>
            <div className="text-muted-foreground text-xs">
              By creating an account, you agree to our{" "}
              <Link
                className="text-primary underline hover:text-primary/80"
                href="/terms"
                rel="noopener noreferrer"
                target="_blank"
              >
                Terms of Service
              </Link>{" "}
              and{" "}
              <Link
                className="text-primary underline hover:text-primary/80"
                href="/privacy"
                rel="noopener noreferrer"
                target="_blank"
              >
                Privacy Policy
              </Link>
            </div>
          </div>
        </CardFooter>
      </Card>
    </div>
  )
}

export default function SignUpPage() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <SignUpPageContent />
    </Suspense>
  )
}
