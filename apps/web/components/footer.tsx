import { Facebook, Instagram } from "lucide-react"
import Image from "next/image"
import Link from "next/link"

const EXPLORE_LINKS = [
  { href: "/vehicles", label: "Browse Vehicles" },
  { href: "/how-it-works", label: "How It Works" },
]

const SUPPORT_LINKS = [
  { href: "/safety", label: "Safety" },
  { href: "/help", label: "Help Center" },
  { href: "/contact", label: "Contact Us" },
  { href: "/cancellation-policy", label: "Cancellation Policy" },
]

const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/cookie-preferences", label: "Cookie Preferences" },
]

const footerLinkClass =
  "inline-flex min-h-11 items-center rounded-md text-muted-foreground text-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"

export function Footer() {
  return (
    <footer className="border-t bg-muted/25">
      <div className="mx-auto w-full min-w-0 max-w-7xl px-4 pt-7 pb-4 sm:px-6 sm:pt-10">
        <div className="grid min-w-0 gap-7 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-8">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
              <Link
                className="inline-flex min-h-11 items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                href="/"
              >
                <Image
                  alt="Renegade"
                  className="rounded-full"
                  height={32}
                  src="/logo.png"
                  width={32}
                />
                <span className="font-display font-semibold text-foreground text-xl tracking-tight">
                  Renegade
                </span>
              </Link>
            </div>
            <p className="mt-3 max-w-sm text-muted-foreground text-sm leading-relaxed">
              Rent high-performance track cars from verified hosts. Book your dream car today and
              feel the adrenaline rush on the world's best tracks.
            </p>
            <div className="mt-3 flex items-center">
              <SocialLinks />
            </div>
          </div>
          <nav
            aria-label="Footer navigation"
            className="grid min-w-0 grid-cols-2 gap-x-5 sm:col-span-2 sm:gap-x-8"
          >
            <div className="min-w-0">
              <h2 className="mb-2 font-semibold text-foreground text-xs uppercase tracking-wider">
                Explore
              </h2>
              <ul>
                {EXPLORE_LINKS.map(({ href, label }) => (
                  <li key={href}>
                    <Link className={footerLinkClass} href={href}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="min-w-0">
              <h2 className="mb-2 font-semibold text-foreground text-xs uppercase tracking-wider">
                Support
              </h2>
              <ul>
                {SUPPORT_LINKS.map(({ href, label }) => (
                  <li key={href}>
                    <Link className={footerLinkClass} href={href}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        </div>
        <div className="mt-6 flex min-w-0 flex-col gap-2 border-t pt-3 sm:mt-8 lg:flex-row lg:items-center lg:justify-between">
          <nav
            aria-label="Legal navigation"
            className="flex min-w-0 flex-wrap gap-x-5 gap-y-0 lg:order-2"
          >
            {LEGAL_LINKS.map(({ href, label }) => (
              <Link className={`${footerLinkClass} text-xs`} href={href} key={href}>
                {label}
              </Link>
            ))}
          </nav>
          <p className="py-2 text-muted-foreground text-xs">
            © {new Date().getFullYear()} Renegade. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  )
}

function SocialLinks() {
  return (
    <>
      {[
        { href: "https://instagram.com", label: "Instagram", Icon: Instagram },
        { href: "https://facebook.com", label: "Facebook", Icon: Facebook },
      ].map(({ href, label, Icon }) => (
        <Link
          aria-label={label}
          className="flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          href={href}
          key={href}
          rel="noopener noreferrer"
          target="_blank"
        >
          <Icon aria-hidden="true" className="size-4" />
        </Link>
      ))}
    </>
  )
}
