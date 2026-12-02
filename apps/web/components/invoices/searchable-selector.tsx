"use client"

import { Input } from "@workspace/ui/components/input"
import { ChevronDown } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

export type InvoiceSelectorOption = {
  value: string
  label: string
  description?: string
}

/** One searchable field; changing its text always clears the previous selection. */
export function InvoiceSearchableSelector({
  id,
  label,
  value,
  selectedLabel,
  options,
  search,
  onSearchChange,
  onSelect,
  loading = false,
  disabled = false,
  placeholder = "Search…",
  emptyMessage = "No matches found.",
}: {
  id: string
  label: string
  value: string
  selectedLabel?: string
  options: InvoiceSelectorOption[]
  search: string
  onSearchChange: (value: string) => void
  onSelect: (value: string) => void
  loading?: boolean
  disabled?: boolean
  placeholder?: string
  emptyMessage?: string
}) {
  const listId = useId()
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  useEffect(() => {
    setActive(-1)
  }, [options, search, loading, disabled])
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [open])
  useEffect(() => {
    if (open && !loading && !disabled && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" })
    }
  }, [active, open, loading, disabled, listId])
  const choose = (option: InvoiceSelectorOption) => {
    onSelect(option.value)
    onSearchChange("")
    setOpen(false)
    setActive(-1)
  }
  return (
    <div className="relative min-w-0" ref={root}>
      <div className="relative">
        <Input
          aria-activedescendant={
            open && !loading && !disabled && active >= 0 && options[active]
              ? `${listId}-${active}`
              : undefined
          }
          aria-autocomplete="list"
          aria-controls={open && !disabled ? listId : undefined}
          aria-expanded={open && !disabled}
          aria-label={label}
          autoComplete="off"
          className="min-h-11 pr-9"
          disabled={disabled}
          id={id}
          onBlur={(event) => {
            if (!root.current?.contains(event.relatedTarget)) setOpen(false)
          }}
          onChange={(event) => {
            onSelect("")
            onSearchChange(event.target.value)
            setOpen(true)
          }}
          onFocus={() => {
            setOpen(true)
            if (value) onSearchChange("")
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Escape") {
              event.preventDefault()
              setOpen(false)
              return
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              setOpen(true)
              if (loading) {
                setActive(-1)
                return
              }
              setActive((index) =>
                options.length
                  ? event.key === "ArrowDown"
                    ? (index + 1) % options.length
                    : index <= 0
                      ? options.length - 1
                      : index - 1
                  : -1
              )
            }
            if (event.key === "Enter" && open) {
              event.preventDefault()
              const option = !loading && options[active >= 0 ? active : 0]
              if (option) choose(option)
            }
          }}
          placeholder={placeholder}
          role="combobox"
          value={value && !open ? (selectedLabel ?? "") : search}
        />
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </div>
      {open && !disabled && (
        <div
          aria-label={`${label} results`}
          className="absolute z-50 mt-1 max-h-72 w-full overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
          id={listId}
          role="listbox"
        >
          {loading ? (
            <div className="p-3 text-muted-foreground text-sm" role="presentation">
              Searching…
            </div>
          ) : options.length === 0 ? (
            <div className="p-3 text-muted-foreground text-sm" role="presentation">
              {emptyMessage}
            </div>
          ) : (
            options.map((option, index) => (
              <button
                aria-selected={value === option.value}
                className={`w-full cursor-pointer rounded-md px-3 py-3 text-left text-sm ${active === index ? "bg-accent" : "hover:bg-accent"}`}
                id={`${listId}-${index}`}
                key={option.value}
                onClick={() => choose(option)}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                role="option"
                tabIndex={-1}
                type="button"
              >
                <span className="block break-words font-medium">{option.label}</span>
                {option.description && (
                  <span className="mt-1 block break-words text-muted-foreground text-xs">
                    {option.description}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
