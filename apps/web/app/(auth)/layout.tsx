import Image from "next/image"
import Link from "next/link"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
      <div className="relative w-full max-w-md">
        {/* Brand */}
        <div className="mb-7 flex justify-center">
          <Link className="flex items-center gap-2.5 transition-opacity hover:opacity-80" href="/">
            <Image
              alt="Renegade Rentals"
              className="rounded-full"
              height={44}
              src="/logo.png"
              width={44}
            />
            <span
              className="font-bold text-foreground text-xl tracking-tight"
              style={{ fontFamily: "var(--font-header), sans-serif" }}
            >
              Renegade
            </span>
          </Link>
        </div>

        {children}
      </div>
    </div>
  )
}
