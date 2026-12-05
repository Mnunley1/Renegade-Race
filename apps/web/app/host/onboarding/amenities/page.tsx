"use client"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Separator } from "@workspace/ui/components/separator"
import { useMutation, useQuery } from "convex/react"
import { ArrowRight, CheckCircle2, Loader2, Plus, X } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { COMMON_AMENITIES } from "@/lib/constants"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import { formatRentalUsd } from "@/lib/rental-checkout"
import { dollarsToCents } from "@/lib/rental-money"

export default function AmenitiesPage() {
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)

  const draft = useQuery(api.users.getOnboardingDraft, {})
  const saveDraft = useMutation(api.users.saveOnboardingDraft)

  const [amenities, setAmenities] = useState<string[]>(draft?.vehicleData?.amenities || [])
  const [addOns, setAddOns] = useState<
    Array<{
      name: string
      price: number
      description?: string
      isRequired?: boolean
      priceType?: "daily" | "one-time"
    }>
  >(
    (draft?.vehicleData?.addOns as Array<{
      name: string
      price: number
      description?: string
      isRequired?: boolean
      priceType?: "daily" | "one-time"
    }>) || []
  )

  const hydrated = useRef(false)
  useEffect(() => {
    if (draft !== undefined && !hydrated.current) {
      hydrated.current = true
      setAmenities(draft?.vehicleData?.amenities ?? [])
      setAddOns(draft?.vehicleData?.addOns ?? [])
    }
  }, [draft])

  const [newAddOn, setNewAddOn] = useState({
    name: "",
    price: "",
    description: "",
    isRequired: false,
    priceType: "daily" as "daily" | "one-time",
  })

  const toggleAmenity = (amenity: string) => {
    setAmenities((prev) =>
      prev.includes(amenity) ? prev.filter((a) => a !== amenity) : [...prev, amenity]
    )
  }

  const addAddOn = () => {
    const price = dollarsToCents(newAddOn.price)
    if (!newAddOn.name || price === null) {
      toast.error("Enter an add-on name and a valid nonnegative dollar price")
      return
    }
    if (newAddOn.name) {
      setAddOns((prev) => [
        ...prev,
        {
          name: newAddOn.name,
          price,
          description: newAddOn.description,
          isRequired: newAddOn.isRequired,
          priceType: newAddOn.priceType,
        },
      ])
      setNewAddOn({ name: "", price: "", description: "", isRequired: false, priceType: "daily" })
    }
  }

  const removeAddOn = (index: number) => {
    setAddOns((prev) => prev.filter((_, i) => i !== index))
  }

  const handleContinue = async () => {
    if (!(draft?.vehicleData && draft?.address)) {
      toast.error("Missing vehicle data. Please go back and complete previous steps.")
      return
    }

    setIsSubmitting(true)
    try {
      // Update draft with amenities and add-ons
      await saveDraft({
        vehicleData: {
          ...draft.vehicleData,
          amenities,
          addOns,
        },
        currentStep: 4, // Save next step (availability)
      })

      router.push("/host/onboarding/availability")
    } catch (error) {
      handleErrorWithContext(error, {
        action: "save amenities",
        customMessages: {
          generic: "Failed to save amenities. Please try again.",
        },
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="container mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-4 md:mb-8">
        <h1 className="mb-2 break-words font-bold text-3xl">Amenities & Extras</h1>
        <p className="text-muted-foreground">
          Add amenities included with your vehicle and optional extras renters can purchase.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Amenities</CardTitle>
          <CardDescription>
            Select all amenities that come standard with your vehicle
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
            {COMMON_AMENITIES.map((amenity) => (
              <Button
                className="justify-start"
                key={amenity}
                onClick={(e) => {
                  e.preventDefault()
                  toggleAmenity(amenity)
                }}
                type="button"
                variant={amenities.includes(amenity) ? "default" : "outline"}
              >
                {amenities.includes(amenity) && <CheckCircle2 className="mr-2 size-4" />}
                {amenity}
              </Button>
            ))}
          </div>

          <Separator />

          <div className="space-y-4">
            <div>
              <Label>Add-ons (Optional)</Label>
              <p className="text-muted-foreground text-xs">
                Additional services or items renters can purchase
              </p>
            </div>

            {addOns.length > 0 && (
              <div className="space-y-2">
                {addOns.map((addOn, index) => (
                  <div
                    className="flex items-center justify-between rounded-lg border p-3"
                    key={index}
                  >
                    <div className="flex-1">
                      <p className="font-medium">{addOn.name}</p>
                      {addOn.description && (
                        <p className="text-muted-foreground text-sm">{addOn.description}</p>
                      )}
                      <p className="font-semibold text-primary">
                        {formatRentalUsd(addOn.price)}
                        {addOn.priceType === "daily" ? "/day" : " one-time"}
                      </p>
                    </div>
                    <Button
                      onClick={() => removeAddOn(index)}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 rounded-lg border p-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="addOnName">Add-on Name</Label>
                  <Input
                    id="addOnName"
                    onChange={(e) => setNewAddOn({ ...newAddOn, name: e.target.value })}
                    placeholder="e.g., Professional Driving Instructor"
                    value={newAddOn.name}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="addOnPrice">Price ($)</Label>
                  <Input
                    id="addOnPrice"
                    min="0"
                    onChange={(e) => setNewAddOn({ ...newAddOn, price: e.target.value })}
                    placeholder="150"
                    step="any"
                    type="number"
                    value={newAddOn.price}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="addOnPriceType">Price Type</Label>
                  <Select
                    onValueChange={(value: "daily" | "one-time") =>
                      setNewAddOn({ ...newAddOn, priceType: value })
                    }
                    value={newAddOn.priceType}
                  >
                    <SelectTrigger id="addOnPriceType">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Per Day</SelectItem>
                      <SelectItem value="one-time">One-Time</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="addOnDescription">Description (Optional)</Label>
                <Input
                  id="addOnDescription"
                  onChange={(e) => setNewAddOn({ ...newAddOn, description: e.target.value })}
                  placeholder="Brief description of the add-on"
                  value={newAddOn.description}
                />
              </div>
              <Button onClick={addAddOn} type="button" variant="outline">
                <Plus className="mr-2 size-4" />
                Add Add-on
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-3 pt-4 [&>button]:min-w-0 [&>button]:flex-1 sm:[&>button]:flex-none">
            <Button disabled={isSubmitting} onClick={handleContinue}>
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  Continue to Availability
                  <ArrowRight className="ml-2 size-4" />
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
