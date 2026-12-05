"use client"

import { Check } from "lucide-react"

const SIMPLE_STEPS = [
  { id: "vehicle", label: "Vehicle & Location" },
  { id: "photos", label: "Photos" },
  { id: "addons", label: "Add-ons" },
  { id: "availability", label: "Availability" },
  { id: "safety", label: "Safety & Terms" },
]

type SimpleOnboardingProgressProps = {
  currentStep?: number
}

export function SimpleOnboardingProgress({ currentStep = 1 }: SimpleOnboardingProgressProps) {
  const currentStepIndex = Math.max(0, Math.min(currentStep - 1, SIMPLE_STEPS.length - 1))

  return (
    <nav aria-label="Vehicle onboarding progress" className="mb-2 w-full min-w-0">
      <ol className="grid grid-cols-5 gap-2">
        {SIMPLE_STEPS.map((step, index) => {
          const isComplete = index < currentStepIndex
          const isCurrent = index === currentStepIndex
          return (
            <li aria-current={isCurrent ? "step" : undefined} className="min-w-0" key={step.id}>
              <div
                className={`mb-2 h-1 rounded-full ${
                  isCurrent || isComplete ? "bg-primary" : "bg-muted"
                }`}
              />
              <div className="flex min-h-8 items-center gap-1.5">
                <span
                  className={`flex size-6 shrink-0 items-center justify-center rounded-md text-xs ${
                    isCurrent || isComplete
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {isComplete ? <Check aria-label="Completed" className="size-3.5" /> : index + 1}
                </span>
                <span
                  className={`hidden break-words text-xs leading-snug sm:block ${
                    isCurrent ? "font-semibold text-foreground" : "text-muted-foreground"
                  }`}
                >
                  {step.label}
                </span>
              </div>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 text-sm sm:hidden">
        Step {currentStepIndex + 1} of {SIMPLE_STEPS.length}:{" "}
        {SIMPLE_STEPS[currentStepIndex]?.label}
      </p>
    </nav>
  )
}
