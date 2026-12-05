"use client"

import { useUser } from "@clerk/nextjs"
import { useUploadFile } from "@convex-dev/r2/react"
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
import { Textarea } from "@workspace/ui/components/textarea"
import { useAction, useMutation, useQuery } from "convex/react"
import { ArrowLeft, Check, Loader2, Plus, Upload, X } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
  TeamOrganizationSignup,
  teamOrganizationsEnabled,
} from "@/components/grid/team-organization"
import Image from "@/components/public-image"
import { useAccountActivity, useAccountAuth } from "@/hooks/useAccountAuth"
import {
  MAX_FILE_SIZE_BYTES,
  RACING_TYPES,
  REAL_WORLD_CATEGORIES,
  SIM_RACING_CATEGORIES,
  SIM_RACING_PLATFORMS,
} from "@/lib/constants"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import {
  ALLOWED_IMAGE_FORMATS_LABEL,
  IMAGE_ACCEPT_ATTR,
  isAllowedImageFile,
} from "@/lib/image-validation"
import { r2Url } from "@/lib/r2-url"

// Combine real-world and sim-racing categories for team specialties
const COMMON_SPECIALTIES = [...REAL_WORLD_CATEGORIES, "Cup Series", ...SIM_RACING_CATEGORIES]

export default function CreateTeamProfilePage() {
  return (
    <Suspense fallback={<p>Loading team profile…</p>}>
      <TeamProfileRoute />
    </Suspense>
  )
}

function TeamProfileRoute() {
  const params = useSearchParams()
  return <TeamProfileForm key={params.get("edit") || "new"} />
}

function TeamProfileForm() {
  const router = useRouter()
  const pathname = usePathname()
  const { user, isSignedIn, isLoaded: userLoaded } = useUser()
  const { isReady } = useAccountAuth()
  const active = useAccountActivity()
  const searchParams = useSearchParams()
  const editId = searchParams.get("edit") as import("@/lib/convex").Id<"teams"> | null
  const existing = useQuery(api.teams.getById, editId ? { teamId: editId } : "skip")
  const organizations = teamOrganizationsEnabled()
  const capabilities = useQuery(
    api.teamOrganizations.capabilities,
    organizations && isSignedIn && editId ? { teamId: editId } : "skip"
  )
  const [linkOrganization, setLinkOrganization] = useState(false)
  const verifyOrganization = useAction(api.teamOrganizations.verifyActiveOrganization)
  const updateTeam = useMutation(api.teams.update)
  const uploadFile = useUploadFile(api.r2)
  const [logoR2Key, setLogoR2Key] = useState<string>("")
  const [isUploadingLogo, setIsUploadingLogo] = useState(false)
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    location: "",
    racingType: "",
    simRacingPlatforms: [] as string[],
    specialties: [] as string[],
    availableSeats: 1,
    requirements: [] as string[],
    contactInfo: {
      phone: "",
      email: "",
      website: "",
    },
    socialLinks: {
      instagram: "",
      twitter: "",
      facebook: "",
      linkedin: "",
    },
  })

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [newRequirement, setNewRequirement] = useState("")

  const createTeam = useMutation(api.teams.create)

  const initializedTeam = useRef<string | null>(null)
  useEffect(() => {
    if (!(editId && existing) || initializedTeam.current === editId) return
    initializedTeam.current = editId
    setLogoR2Key(existing.logoR2Key || "")
    setFormData({
      name: existing.name,
      description: existing.description,
      location: existing.location,
      racingType: existing.racingType || "",
      simRacingPlatforms: existing.simRacingPlatforms || [],
      specialties: existing.specialties,
      availableSeats: existing.availableSeats,
      requirements: existing.requirements,
      contactInfo: {
        phone: existing.contactInfo.phone || "",
        email: existing.contactInfo.email || "",
        website: existing.contactInfo.website || "",
      },
      socialLinks: {
        instagram: existing.socialLinks?.instagram || "",
        twitter: existing.socialLinks?.twitter || "",
        facebook: existing.socialLinks?.facebook || "",
        linkedin: existing.socialLinks?.linkedin || "",
      },
    })
  }, [editId, existing])

  // Redirect to sign-in if not authenticated
  useEffect(() => {
    if (userLoaded && !isSignedIn) {
      router.push(
        `/sign-in?redirect_url=${encodeURIComponent(pathname || "/motorsports/profile/team")}`
      )
    }
  }, [isSignedIn, userLoaded, router, pathname])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isReady || isSubmitting || isUploadingLogo) return
    setIsSubmitting(true)

    try {
      const payload = {
        name: formData.name,
        description: formData.description,
        logoR2Key: logoR2Key || undefined,
        location: formData.location,
        racingType: formData.racingType
          ? (formData.racingType as "real-world" | "sim-racing" | "both")
          : undefined,
        simRacingPlatforms:
          formData.simRacingPlatforms.length > 0 ? formData.simRacingPlatforms : undefined,
        specialties: formData.specialties,
        availableSeats: formData.availableSeats,
        requirements: formData.requirements,
        contactInfo: {
          phone: formData.contactInfo.phone || undefined,
          email: formData.contactInfo.email || undefined,
          website: formData.contactInfo.website || undefined,
        },
        socialLinks: {
          instagram: formData.socialLinks.instagram || undefined,
          twitter: formData.socialLinks.twitter || undefined,
          facebook: formData.socialLinks.facebook || undefined,
          linkedin: formData.socialLinks.linkedin || undefined,
        },
      }
      let teamId = editId
      if (editId) {
        await updateTeam({ ...payload, teamId: editId })
      } else {
        if (organizations && linkOrganization) {
          await verifyOrganization({})
          if (!active()) return
        }
        teamId = await createTeam({
          ...payload,
          ...(organizations && linkOrganization ? { linkOrganization: true } : {}),
        })
      }
      if (active()) router.push(`/motorsports/teams/${teamId}`)
    } catch (error) {
      if (!active()) return
      handleErrorWithContext(error, {
        action: "create team profile",
        entity: "team profile",
        customMessages: {
          generic: "Failed to create team profile. Please try again.",
        },
      })
    } finally {
      if (active()) setIsSubmitting(false)
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    if (name.startsWith("contactInfo.")) {
      const field = name.split(".")[1]
      setFormData({
        ...formData,
        contactInfo: { ...formData.contactInfo, [field as string]: value },
      })
    } else if (name.startsWith("socialLinks.")) {
      const field = name.split(".")[1]
      setFormData({
        ...formData,
        socialLinks: { ...formData.socialLinks, [field as string]: value },
      })
    } else if (name === "availableSeats") {
      setFormData({ ...formData, [name]: Number.parseInt(value, 10) || 0 })
    } else {
      setFormData({ ...formData, [name]: value })
    }
  }

  const toggleSpecialty = (specialty: string) => {
    if (formData.specialties.includes(specialty)) {
      setFormData({
        ...formData,
        specialties: formData.specialties.filter((s) => s !== specialty),
      })
    } else {
      setFormData({
        ...formData,
        specialties: [...formData.specialties, specialty],
      })
    }
  }

  const addRequirement = () => {
    if (newRequirement.trim() && !formData.requirements.includes(newRequirement.trim())) {
      setFormData({
        ...formData,
        requirements: [...formData.requirements, newRequirement.trim()],
      })
      setNewRequirement("")
    }
  }

  const removeRequirement = (requirement: string) => {
    setFormData({
      ...formData,
      requirements: formData.requirements.filter((r) => r !== requirement),
    })
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!(file && isReady) || isUploadingLogo) return
    if (!isAllowedImageFile(file)) {
      toast.error(`Please choose ${ALLOWED_IMAGE_FORMATS_LABEL}`)
      return
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      toast.error(`Image is too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024}MB.`)
      return
    }
    setIsUploadingLogo(true)
    try {
      const key = await uploadFile(file)
      if (active()) setLogoR2Key(key)
    } catch (error) {
      if (!active()) return
      handleErrorWithContext(error, {
        action: "upload team logo",
        customMessages: {
          file_upload: "Failed to upload logo. Please try again.",
          generic: "Failed to upload logo. Please try again.",
        },
      })
    } finally {
      if (active()) setIsUploadingLogo(false)
    }
  }

  const handleSimPlatformToggle = (platform: string) => {
    if (formData.simRacingPlatforms.includes(platform)) {
      setFormData({
        ...formData,
        simRacingPlatforms: formData.simRacingPlatforms.filter((p) => p !== platform),
      })
    } else {
      setFormData({
        ...formData,
        simRacingPlatforms: [...formData.simRacingPlatforms, platform],
      })
    }
  }

  // Show loading state while checking authentication
  if (!userLoaded) {
    return (
      <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-center">
            <Loader2 className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
            <p className="text-muted-foreground">Loading...</p>
          </div>
        </div>
      </div>
    )
  }

  // Don't render form if not authenticated (will redirect)
  if (!isSignedIn) {
    return null
  }

  // Mount controlled selectors with their saved values, rather than mounting an
  // empty selector while the profile initialization effect is still pending.
  if (
    editId &&
    (existing === undefined ||
      (existing && initializedTeam.current !== editId) ||
      (organizations && capabilities === undefined))
  )
    return <p className="p-8">Loading team profile…</p>
  if (
    editId &&
    (!existing || (organizations ? !capabilities?.canManage : existing.ownerId !== user?.id))
  ) {
    return (
      <p className="p-8" role="alert">
        You do not have access to edit this team. Select the correct team workspace and try again.
      </p>
    )
  }

  return (
    <div className="container mx-auto w-full min-w-0 max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <Link href="/motorsports/teams">
        <Button className="mb-6" variant="outline">
          <ArrowLeft className="mr-2 size-4" />
          Back to Teams
        </Button>
      </Link>

      <div className="mb-8">
        <h1 className="mb-2 font-bold text-3xl">
          {editId ? "Edit Team Profile" : "Create Team Profile"}
        </h1>
        <p className="text-muted-foreground">Create your racing team profile to find drivers</p>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="space-y-6">
          {organizations && !editId && (
            <TeamOrganizationSignup checked={linkOrganization} onChange={setLinkOrganization} />
          )}
          {/* Basic Information */}
          <Card>
            <CardHeader>
              <CardTitle>Basic Information</CardTitle>
              <CardDescription>Tell drivers about your team</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="name">Team Name *</Label>
                <Input
                  id="name"
                  name="name"
                  onChange={handleChange}
                  placeholder="Precision Racing Team"
                  required
                  value={formData.name}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="description">Description *</Label>
                <Textarea
                  className="min-h-32 resize-none"
                  id="description"
                  name="description"
                  onChange={handleChange}
                  placeholder="Describe your team, racing history, achievements, and what makes your team unique..."
                  required
                  value={formData.description}
                />
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="location">Location *</Label>
                  <Input
                    id="location"
                    name="location"
                    onChange={handleChange}
                    placeholder="City, State or Country"
                    required
                    value={formData.location}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="logo">Team Logo (Optional)</Label>
                  {logoR2Key ? (
                    <div className="flex items-center gap-3">
                      <div className="relative size-20 overflow-hidden rounded-md border bg-muted">
                        <Image
                          alt="Team logo preview"
                          className="object-cover"
                          fill
                          sizes="80px"
                          src={r2Url(logoR2Key)}
                        />
                      </div>
                      <Button
                        onClick={() => setLogoR2Key("")}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <X className="mr-1 size-4" />
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <label
                      className="flex h-20 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed text-muted-foreground text-sm transition-colors hover:bg-accent"
                      htmlFor="logo"
                    >
                      {isUploadingLogo ? (
                        <>
                          <Loader2 className="size-4 animate-spin" />
                          Uploading...
                        </>
                      ) : (
                        <>
                          <Upload className="size-4" />
                          Upload logo
                        </>
                      )}
                      <input
                        accept={IMAGE_ACCEPT_ATTR}
                        className="hidden"
                        disabled={!isReady || isUploadingLogo}
                        id="logo"
                        onChange={handleLogoUpload}
                        type="file"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="availableSeats">Available Seats *</Label>
                <Input
                  id="availableSeats"
                  max={100}
                  min={1}
                  name="availableSeats"
                  onChange={handleChange}
                  required
                  type="number"
                  value={formData.availableSeats}
                />
                <p className="text-muted-foreground text-xs">
                  Number of driver positions you're looking to fill
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Racing Type */}
          <Card>
            <CardHeader>
              <CardTitle>Racing Type</CardTitle>
              <CardDescription>
                Select whether your team participates in real-world racing, sim racing, or both
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="racingType">Racing Type *</Label>
                <Select
                  onValueChange={(value) => setFormData({ ...formData, racingType: value })}
                  required
                  value={formData.racingType}
                >
                  <SelectTrigger id="racingType">
                    <SelectValue placeholder="Select racing type" />
                  </SelectTrigger>
                  <SelectContent>
                    {RACING_TYPES.map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {(formData.racingType === "sim-racing" || formData.racingType === "both") && (
                <>
                  <Separator />
                  <div className="space-y-3">
                    <Label>Sim Racing Platforms</Label>
                    <div className="flex flex-wrap gap-2">
                      {SIM_RACING_PLATFORMS.map((platform) => (
                        <button
                          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors hover:bg-accent"
                          key={platform}
                          onClick={(e) => {
                            e.preventDefault()
                            handleSimPlatformToggle(platform)
                          }}
                          type="button"
                        >
                          {formData.simRacingPlatforms.includes(platform) && (
                            <Check className="size-3 text-primary" />
                          )}
                          {platform}
                        </button>
                      ))}
                    </div>
                    {formData.simRacingPlatforms.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {formData.simRacingPlatforms.map((platform) => (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-primary text-xs"
                            key={platform}
                          >
                            {platform}
                            <button
                              className="hover:text-primary/80"
                              onClick={(e) => {
                                e.preventDefault()
                                handleSimPlatformToggle(platform)
                              }}
                              type="button"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Racing Details */}
          <Card>
            <CardHeader>
              <CardTitle>Racing Details</CardTitle>
              <CardDescription>
                Specify your team's specialties and requirements for drivers
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-3">
                <Label>Specialties *</Label>
                <div className="flex flex-wrap gap-2">
                  {COMMON_SPECIALTIES.map((specialty) => (
                    <button
                      className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors hover:bg-accent"
                      key={specialty}
                      onClick={(e) => {
                        e.preventDefault()
                        toggleSpecialty(specialty)
                      }}
                      type="button"
                    >
                      {formData.specialties.includes(specialty) && (
                        <Check className="size-3 text-primary" />
                      )}
                      {specialty}
                    </button>
                  ))}
                </div>
                {formData.specialties.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {formData.specialties.map((specialty) => (
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-primary text-xs"
                        key={specialty}
                      >
                        {specialty}
                        <button
                          className="hover:text-primary/80"
                          onClick={(e) => {
                            e.preventDefault()
                            toggleSpecialty(specialty)
                          }}
                          type="button"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <Separator />

              <div className="space-y-3">
                <Label>Requirements for Drivers *</Label>
                <p className="text-muted-foreground text-xs">
                  List the qualifications and requirements drivers must meet
                </p>
                <div className="flex gap-2">
                  <Input
                    onChange={(e) => setNewRequirement(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addRequirement()
                      }
                    }}
                    placeholder="e.g., FIA License, 5+ years experience"
                    value={newRequirement}
                  />
                  <Button onClick={addRequirement} type="button" variant="outline">
                    <Plus className="size-4" />
                  </Button>
                </div>
                {formData.requirements.length > 0 && (
                  <div className="space-y-2">
                    {formData.requirements.map((requirement) => (
                      <div
                        className="flex items-center justify-between rounded-md border bg-muted/30 p-3"
                        key={requirement}
                      >
                        <span className="text-sm">{requirement}</span>
                        <Button
                          onClick={() => removeRequirement(requirement)}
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
              </div>
            </CardContent>
          </Card>

          {/* Contact Information */}
          <Card>
            <CardHeader>
              <CardTitle>Contact Information</CardTitle>
              <CardDescription>
                How drivers can reach out to you (optional, but recommended)
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="contactInfo.phone">Phone</Label>
                  <Input
                    id="contactInfo.phone"
                    name="contactInfo.phone"
                    onChange={handleChange}
                    placeholder="+1 (555) 123-4567"
                    type="tel"
                    value={formData.contactInfo.phone}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="contactInfo.email">Email</Label>
                  <Input
                    id="contactInfo.email"
                    name="contactInfo.email"
                    onChange={handleChange}
                    placeholder="contact@team.com"
                    type="email"
                    value={formData.contactInfo.email}
                  />
                </div>

                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="contactInfo.website">Website</Label>
                  <Input
                    id="contactInfo.website"
                    name="contactInfo.website"
                    onChange={handleChange}
                    placeholder="https://www.teamwebsite.com"
                    type="url"
                    value={formData.contactInfo.website}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Social Links */}
          <Card>
            <CardHeader>
              <CardTitle>Social Links (Optional)</CardTitle>
              <CardDescription>Connect your team's social media</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="socialLinks.instagram">Instagram</Label>
                  <Input
                    id="socialLinks.instagram"
                    name="socialLinks.instagram"
                    onChange={handleChange}
                    placeholder="@teamname"
                    value={formData.socialLinks.instagram}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="socialLinks.twitter">Twitter/X</Label>
                  <Input
                    id="socialLinks.twitter"
                    name="socialLinks.twitter"
                    onChange={handleChange}
                    placeholder="@teamname"
                    value={formData.socialLinks.twitter}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="socialLinks.facebook">Facebook</Label>
                  <Input
                    id="socialLinks.facebook"
                    name="socialLinks.facebook"
                    onChange={handleChange}
                    placeholder="facebook.com/teamname"
                    value={formData.socialLinks.facebook}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="socialLinks.linkedin">LinkedIn</Label>
                  <Input
                    id="socialLinks.linkedin"
                    name="socialLinks.linkedin"
                    onChange={handleChange}
                    placeholder="linkedin.com/company/teamname"
                    value={formData.socialLinks.linkedin}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Submit */}
          <div className="flex justify-end gap-4">
            <Link href="/motorsports/teams">
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </Link>
            <Button disabled={!isReady || isSubmitting || isUploadingLogo} size="lg" type="submit">
              {isSubmitting ? "Saving Team…" : editId ? "Save Team Profile" : "Create Team Profile"}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}
