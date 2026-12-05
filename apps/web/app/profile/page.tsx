"use client"

import { useUser } from "@clerk/nextjs"
import { Avatar, AvatarFallback, AvatarImage } from "@workspace/ui/components/avatar"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Textarea } from "@workspace/ui/components/textarea"
import { useMutation, useQuery } from "convex/react"
import { Camera, Loader2, MapPin, Pencil, Star, Trophy, X } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { AccountAuthBoundary } from "@/components/account-auth-boundary"
import { useAccountActivity } from "@/hooks/useAccountAuth"
import { api } from "@/lib/convex"
import { handleErrorWithContext } from "@/lib/error-handler"
import {
  ALLOWED_IMAGE_FORMATS_LABEL,
  IMAGE_ACCEPT_ATTR,
  isAllowedImageFile,
} from "@/lib/image-validation"
import { r2Url } from "@/lib/r2-url"

const MAX_IMAGE_SIZE_MB = 5
const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024

// --- Helper Components ---

function StarRating({ rating, size = 16 }: { rating: number; size?: number }) {
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => {
        const fill = Math.min(1, Math.max(0, rating - (star - 1)))
        return (
          <div className="relative" key={star} style={{ width: size, height: size }}>
            <Star className="absolute text-muted-foreground/25" size={size} />
            <div className="absolute overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <Star className="fill-amber-400 text-amber-400" size={size} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function CategoryBar({ label, value }: { label: string; value: number }) {
  const percentage = (value / 5) * 100
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{value > 0 ? value.toFixed(1) : "--"}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all duration-500"
          style={{ width: value > 0 ? `${percentage}%` : "0%" }}
        />
      </div>
    </div>
  )
}

function ProfileSkeleton() {
  return (
    <div
      aria-label="Loading your profile"
      className="mx-auto w-full min-w-0 max-w-6xl space-y-8 px-4 py-8 sm:px-6"
      role="status"
    >
      <div className="flex items-center gap-5 border-b pb-8">
        <Skeleton className="size-20 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-3">
          <Skeleton className="h-7 w-full max-w-60" />
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-4">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-32 w-full" />
        </div>
        <Skeleton className="h-40 w-full" />
      </div>
    </div>
  )
}

// --- Main Component ---

function ProfileContent() {
  const { user } = useUser()
  const isCurrentAccount = useAccountActivity()
  const [isSaving, setIsSaving] = useState(false)
  const saving = useRef(false)
  const [isEditing, setIsEditing] = useState(false)
  const [bio, setBio] = useState("")
  const [location, setLocation] = useState("")
  const [experience, setExperience] = useState("")
  const [interests, setInterests] = useState<string[]>([])
  const [interestInput, setInterestInput] = useState("")
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Fetch user data, review stats, reservations, and favorites from Convex
  const convexUser = useQuery(api.users.current, {})
  const reviewStats = useQuery(api.reviews.getUserStats, user?.id ? { userId: user.id } : "skip")
  const reservations = useQuery(
    api.reservations.getByUser,
    user?.id ? { userId: user.id, role: "renter" as const } : "skip"
  )
  const favorites = useQuery(api.favorites.getUserFavorites, user?.id ? {} : "skip")

  // Mutations
  const updateProfile = useMutation(api.users.updateProfile)
  const updateProfileImage = useMutation(api.users.updateProfileImage)
  const generateProfileImageUploadUrl = useMutation(api.r2.generateProfileImageUploadUrl)

  // Calculate stats
  const stats = useMemo(() => {
    const tripsCount = reservations?.filter((res) => res.status === "completed").length || 0
    const averageRating = reviewStats?.averageRating || 0
    const totalReviews = reviewStats?.totalReviews || 0
    const favoritesCount = favorites?.length || 0

    return { tripsCount, averageRating, totalReviews, favoritesCount }
  }, [reservations, reviewStats, favorites])

  // Profile completion
  const profileCompletion = useMemo(() => {
    if (!(convexUser || user)) {
      return { percentage: 0, missing: [] }
    }
    const checks = [
      {
        key: "avatar",
        label: "Profile photo",
        done: !!(convexUser?.profileImageR2Key || convexUser?.profileImage),
      },
      { key: "bio", label: "Bio", done: !!convexUser?.bio },
      { key: "location", label: "Location", done: !!convexUser?.location },
      {
        key: "experience",
        label: "Experience level",
        done: !!convexUser?.experience,
      },
      {
        key: "interests",
        label: "Interests",
        done: !!(convexUser?.interests && convexUser.interests.length > 0),
      },
    ]
    const done = checks.filter((c) => c.done).length
    const missing = checks.filter((c) => !c.done).map((c) => c.label)
    return { percentage: Math.round((done / checks.length) * 100), missing }
  }, [convexUser, user])

  // Initialize form data from user profile
  useEffect(() => {
    if (convexUser) {
      setBio(convexUser.bio || "")
      setLocation(convexUser.location || "")
      setExperience(convexUser.experience || "Advanced")
      setInterests(convexUser.interests || [])
    }
  }, [convexUser])

  const handleEdit = () => {
    setIsEditing(true)
  }

  const handleSave = async () => {
    if (saving.current) return
    saving.current = true
    setIsSaving(true)
    try {
      await updateProfile({
        name: user?.fullName || "",
        email: user?.emailAddresses?.[0]?.emailAddress || undefined,
        bio: bio || undefined,
        location: location || undefined,
        experience: experience || undefined,
        interests: interests.length > 0 ? interests : undefined,
      })
      if (!isCurrentAccount()) return
      setIsEditing(false)
      setInterestInput("")
      toast.success("Profile updated successfully")
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, {
        action: "update profile",
        customMessages: {
          generic: "Failed to update profile. Please try again.",
        },
      })
    } finally {
      saving.current = false
      if (isCurrentAccount()) setIsSaving(false)
    }
  }

  const handleCancel = () => {
    setInterestInput("")
    setIsEditing(false)
    setBio(convexUser?.bio || "")
    setLocation(convexUser?.location || "")
    setExperience(convexUser ? convexUser.experience || "Advanced" : "")
    setInterests(convexUser?.interests || [])
  }

  const handleEditProfilePicture = () => {
    fileInputRef.current?.click()
  }

  const handleProfilePictureChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) {
      return
    }

    if (!isAllowedImageFile(file)) {
      toast.error(`Please select ${ALLOWED_IMAGE_FORMATS_LABEL}`)
      return
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      toast.error(`Image size must be less than ${MAX_IMAGE_SIZE_MB}MB`)
      return
    }

    setIsUploadingImage(true)
    try {
      const result = await generateProfileImageUploadUrl({})
      if (!result || typeof result !== "object" || !result.url || !result.key) {
        throw new Error(`Failed to generate upload URL: ${JSON.stringify(result)}`)
      }

      if (!isCurrentAccount()) return
      const { url: uploadUrl, key } = result

      const uploadResponse = await fetch(uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      })

      if (!uploadResponse.ok) {
        const errorText = await uploadResponse.text()
        throw new Error(`Upload failed: ${uploadResponse.status} ${errorText}`)
      }

      if (!isCurrentAccount()) return
      await updateProfileImage({ r2Key: key })
      if (!isCurrentAccount()) return
      toast.success("Profile picture updated successfully")
    } catch (error) {
      if (!isCurrentAccount()) return
      handleErrorWithContext(error, {
        action: "upload profile picture",
        customMessages: {
          file_upload: "Image is too large. Please use an image smaller than 5MB.",
          generic: "Failed to upload profile picture. Please try again.",
        },
      })
    } finally {
      if (isCurrentAccount()) {
        setIsUploadingImage(false)
        if (fileInputRef.current) fileInputRef.current.value = ""
      }
    }
  }

  const addInterest = useCallback(() => {
    const trimmed = interestInput.trim()
    if (trimmed && !interests.includes(trimmed)) {
      setInterests((prev) => [...prev, trimmed])
    }
    setInterestInput("")
  }, [interestInput, interests])

  const removeInterest = (interest: string) => {
    setInterests((prev) => prev.filter((i) => i !== interest))
  }

  const handleInterestKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault()
      addInterest()
    }
  }

  const profileImageUrl = useMemo(() => {
    const uploaded = r2Url(convexUser?.profileImageR2Key)
    if (uploaded) return uploaded
    if (convexUser?.profileImage) {
      return convexUser.profileImage
    }
    return user?.imageUrl
  }, [convexUser?.profileImageR2Key, convexUser?.profileImage, user?.imageUrl])

  const userInitials = user?.firstName?.[0] || user?.emailAddresses?.[0]?.emailAddress?.[0] || "U"
  const memberSince = user?.createdAt ? new Date(user.createdAt).getFullYear() : null

  const hasEmail = convexUser ? !!convexUser.email : !!user?.emailAddresses?.[0]?.emailAddress
  const hasPhone = convexUser ? !!convexUser.phone : false

  // Loading state with skeleton
  if (
    convexUser === undefined ||
    reviewStats === undefined ||
    reservations === undefined ||
    favorites === undefined
  ) {
    return <ProfileSkeleton />
  }

  const hasReviewCategories =
    reviewStats && reviewStats.totalReviews > 0 && reviewStats.categoryAverages

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="border-b pb-6 sm:pb-8">
        <p className="mb-5 font-medium text-primary text-xs uppercase tracking-[0.15em]">
          Your profile
        </p>
        <div className="flex flex-wrap items-start gap-5 sm:items-center sm:gap-6">
          <div className="relative shrink-0">
            <Avatar className="size-20 sm:size-24">
              <AvatarImage alt={user?.fullName || "Your profile"} src={profileImageUrl} />
              <AvatarFallback className="bg-primary/10 font-semibold text-2xl text-primary">
                {userInitials.toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <button
              aria-label="Edit profile picture"
              className="absolute -right-2 -bottom-2 flex size-11 items-center justify-center rounded-full border-4 border-background bg-primary text-primary-foreground disabled:opacity-60"
              disabled={isUploadingImage}
              onClick={handleEditProfilePicture}
              type="button"
            >
              {isUploadingImage ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Camera aria-hidden="true" className="size-4" />
              )}
            </button>
            <input
              accept={IMAGE_ACCEPT_ATTR}
              aria-label="Profile photo"
              className="hidden"
              onChange={handleProfilePictureChange}
              ref={fileInputRef}
              type="file"
            />
          </div>
          <div className="min-w-0 flex-1 basis-40 space-y-2">
            <h1 className="break-words font-bold text-2xl tracking-tight sm:text-4xl">
              {user?.fullName || convexUser?.name || "Your profile"}
            </h1>
            {memberSince && (
              <p className="text-muted-foreground text-sm">Member since {memberSince}</p>
            )}
            {location && (
              <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-sm">
                <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="break-words">{location}</span>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {stats.tripsCount >= 10 && (
                <Badge variant="secondary">
                  <Trophy aria-hidden="true" className="mr-1 size-3.5" />
                  Experienced driver
                </Badge>
              )}
              {stats.averageRating >= 4.5 && stats.totalReviews >= 3 && (
                <Badge variant="secondary">Top rated</Badge>
              )}
            </div>
          </div>
          <Button
            aria-controls="profile-details"
            aria-expanded={isEditing}
            className="min-h-11"
            disabled={isEditing}
            onClick={handleEdit}
            variant="outline"
          >
            <Pencil aria-hidden="true" className="size-4" />
            {isEditing ? "Editing profile" : "Edit Profile"}
          </Button>
        </div>
      </header>

      <dl
        aria-label="Profile activity"
        className="grid grid-cols-3 gap-3 border-b py-5 sm:gap-6 sm:py-6"
      >
        <div className="min-w-0">
          <dd className="font-bold text-2xl tabular-nums">{stats.tripsCount}</dd>
          <dt className="mt-1 text-muted-foreground text-xs sm:text-sm">Trips completed</dt>
        </div>
        <div className="min-w-0">
          <dd className="font-bold text-2xl tabular-nums">
            {stats.averageRating > 0 ? stats.averageRating.toFixed(1) : "—"}
          </dd>
          <dt className="mt-1 text-muted-foreground text-xs sm:text-sm">
            {stats.totalReviews > 0
              ? `${stats.totalReviews} review${stats.totalReviews !== 1 ? "s" : ""}`
              : "No reviews yet"}
          </dt>
        </div>
        <div className="min-w-0">
          <dd className="font-bold text-2xl tabular-nums">{stats.favoritesCount}</dd>
          <dt className="mt-1 text-muted-foreground text-xs sm:text-sm">Saved vehicles</dt>
        </div>
      </dl>

      <div className="grid min-w-0 items-start gap-8 py-6 sm:py-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-12">
        <section aria-labelledby="profile-details-heading" className="min-w-0" id="profile-details">
          <h2 className="mb-5 font-semibold text-xl" id="profile-details-heading">
            {isEditing ? "Edit your profile" : "About me"}
          </h2>
          {isEditing ? (
            <form
              aria-label="Edit your profile"
              className="space-y-6"
              onSubmit={(event) => {
                event.preventDefault()
                void handleSave()
              }}
            >
              <fieldset className="min-w-0 space-y-6" disabled={isSaving}>
                <div className="space-y-2">
                  <Label htmlFor="bio">Bio</Label>
                  <Textarea
                    className="min-h-36"
                    id="bio"
                    onChange={(event) => setBio(event.target.value)}
                    placeholder="Tell us about yourself and your track day experience..."
                    value={bio}
                  />
                  <p className="text-muted-foreground text-xs">{bio.length} characters</p>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="location">Location</Label>
                    <Input
                      className="min-h-11"
                      id="location"
                      onChange={(event) => setLocation(event.target.value)}
                      placeholder="City, State or Country"
                      value={location}
                    />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="experience">Experience level</Label>
                    <Select onValueChange={setExperience} value={experience}>
                      <SelectTrigger className="min-h-11 w-full" id="experience">
                        <SelectValue placeholder="Select experience level" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Beginner">Beginner</SelectItem>
                        <SelectItem value="Intermediate">Intermediate</SelectItem>
                        <SelectItem value="Advanced">Advanced</SelectItem>
                        <SelectItem value="Professional">Professional</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="interest-input">Interests</Label>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      className="min-h-11 min-w-0"
                      id="interest-input"
                      onChange={(event) => setInterestInput(event.target.value)}
                      onKeyDown={handleInterestKeyDown}
                      placeholder="e.g. GT3 cars, drifting"
                      value={interestInput}
                    />
                    <Button
                      className="min-h-11"
                      disabled={!interestInput.trim()}
                      onClick={addInterest}
                      type="button"
                      variant="outline"
                    >
                      Add
                    </Button>
                  </div>
                  {interests.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {interests.map((interest) => (
                        <Badge
                          className="max-w-full gap-1 py-0 pr-0 pl-3"
                          key={interest}
                          variant="secondary"
                        >
                          <span className="min-w-0 whitespace-normal break-words">{interest}</span>
                          <button
                            aria-label={`Remove ${interest}`}
                            className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted"
                            onClick={() => removeInterest(interest)}
                            type="button"
                          >
                            <X aria-hidden="true" className="size-3.5" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-3 border-t pt-5">
                <Button className="min-h-11" disabled={isSaving} type="submit">
                  {isSaving && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
                  {isSaving ? "Saving…" : "Save changes"}
                </Button>
                <Button
                  className="min-h-11"
                  disabled={isSaving}
                  onClick={handleCancel}
                  type="button"
                  variant="outline"
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-6">
              {bio ? (
                <p className="whitespace-pre-wrap break-words text-foreground/80 leading-relaxed">
                  {bio}
                </p>
              ) : (
                <div className="border-primary border-l-2 pl-4">
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    Tell vehicle owners about your driving background and what brings you to the
                    track.
                  </p>
                  <Button className="mt-3 min-h-11" onClick={handleEdit} variant="outline">
                    Add a bio
                  </Button>
                </div>
              )}
              <dl className="grid gap-5 border-t pt-5 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-muted-foreground text-xs">Location</dt>
                  <dd className="mt-1 break-words font-medium text-sm">{location || "Not set"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-muted-foreground text-xs">Experience</dt>
                  <dd className="mt-1 break-words font-medium text-sm">
                    {experience || "Not set"}
                  </dd>
                </div>
              </dl>
              {interests.length > 0 && (
                <div className="space-y-3 border-t pt-5">
                  <h3 className="font-medium text-sm">Interests</h3>
                  <div className="flex flex-wrap gap-2">
                    {interests.map((interest) => (
                      <Badge
                        className="max-w-full whitespace-normal break-words"
                        key={interest}
                        variant="secondary"
                      >
                        {interest}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {hasReviewCategories && (
            <section
              aria-labelledby="review-breakdown-heading"
              className="mt-8 space-y-5 border-t pt-6"
            >
              <div>
                <h2 className="font-semibold text-xl" id="review-breakdown-heading">
                  Review breakdown
                </h2>
                <div
                  aria-label={`Rated ${stats.averageRating.toFixed(1)} out of 5`}
                  className="mt-2"
                  role="img"
                >
                  <StarRating rating={stats.averageRating} />
                </div>
              </div>
              <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <CategoryBar
                  label="Communication"
                  value={reviewStats.categoryAverages.communication}
                />
                <CategoryBar
                  label="Vehicle Condition"
                  value={reviewStats.categoryAverages.vehicleCondition}
                />
                <CategoryBar
                  label="Professionalism"
                  value={reviewStats.categoryAverages.professionalism}
                />
                <CategoryBar
                  label="Overall Experience"
                  value={reviewStats.categoryAverages.overallExperience}
                />
              </div>
            </section>
          )}
        </section>

        <aside
          aria-label="Profile details and completion"
          className="min-w-0 space-y-6 lg:sticky lg:top-24"
        >
          {profileCompletion.percentage < 100 && (
            <section aria-labelledby="completion-heading" className="rounded-xl border p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-sm" id="completion-heading">
                  Complete your profile
                </h2>
                <span className="font-medium text-muted-foreground text-sm">
                  {profileCompletion.percentage}%
                </span>
              </div>
              <div
                aria-label="Profile completion"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={profileCompletion.percentage}
                className="my-4 h-1.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
              >
                <div
                  className="h-full bg-primary"
                  style={{ width: `${profileCompletion.percentage}%` }}
                />
              </div>
              <ul className="space-y-2 text-muted-foreground text-sm">
                {profileCompletion.missing.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="contact-details-heading" className="space-y-4 border-t pt-5">
            <h2 className="font-semibold text-sm" id="contact-details-heading">
              Contact details
            </h2>
            <dl className="space-y-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">Email</dt>
                <dd>{hasEmail ? "Added" : "Not added"}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">Phone</dt>
                <dd>{hasPhone ? "Added" : "Not added"}</dd>
              </div>
            </dl>
            <Button asChild className="min-h-11" variant="outline">
              <Link href="/settings">Account settings</Link>
            </Button>
          </section>
        </aside>
      </div>
    </div>
  )
}

export default function ProfilePage() {
  return (
    <AccountAuthBoundary
      loadingLabel="Loading your profile…"
      signedOutAction={
        <Button asChild className="min-h-11">
          <Link href="/sign-in?redirect_url=%2Fprofile">Sign in</Link>
        </Button>
      }
      signedOutDescription="Sign in to view and edit your profile."
    >
      {() => <ProfileContent />}
    </AccountAuthBoundary>
  )
}
