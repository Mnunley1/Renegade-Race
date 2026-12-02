import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import {
  InvoiceSearchableSelector,
  type InvoiceSelectorOption,
} from "@/components/invoices/searchable-selector"

const CAYMAN_OPTION = /Porsche Cayman/

const options: InvoiceSelectorOption[] = [
  { value: "booking-a", label: "BMW E46", description: "Morgan · May 3–5" },
  { value: "booking-b", label: "Porsche Cayman", description: "Alex · May 10–12" },
]

function Harness({
  initialValue = "",
  loading = false,
  disabled = false,
  rows = options,
  onSelect = () => undefined,
  onSubmit = () => undefined,
}: {
  initialValue?: string
  loading?: boolean
  disabled?: boolean
  rows?: InvoiceSelectorOption[]
  onSelect?: (value: string) => void
  onSubmit?: () => void
}) {
  const [value, setValue] = useState(initialValue)
  const [search, setSearch] = useState("")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <InvoiceSearchableSelector
        disabled={disabled}
        id="booking"
        label="Booking"
        loading={loading}
        onSearchChange={setSearch}
        onSelect={(next) => {
          setValue(next)
          onSelect(next)
        }}
        options={rows}
        search={search}
        selectedLabel={rows.find((option) => option.value === value)?.label}
        value={value}
      />
      <output aria-label="Selected booking">{value || "none"}</output>
      <button type="button">Outside selector</button>
    </form>
  )
}

afterEach(cleanup)

it("uses one searchable combobox and selects an exact option with the mouse while keeping input focus", async () => {
  const user = userEvent.setup()
  render(<Harness />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  expect(screen.getAllByRole("combobox")).toHaveLength(1)
  expect(input).toHaveAttribute("aria-expanded", "false")
  await user.click(input)
  expect(input).toHaveAttribute("aria-controls", screen.getByRole("listbox").id)
  await user.click(screen.getByRole("option", { name: CAYMAN_OPTION }))
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("booking-b")
  expect(input).toHaveValue("Porsche Cayman")
  expect(input).toHaveFocus()
  expect(input).toHaveAttribute("aria-expanded", "false")
  expect(screen.queryByRole("listbox")).toBeNull()
})

it("clears the selected ID immediately when typing a different search", async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  render(<Harness initialValue="booking-a" onSelect={onSelect} />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  expect(input).toHaveValue("BMW E46")
  await user.click(input)
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("booking-a")
  await user.type(input, "Porsche")
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("none")
  expect(onSelect).toHaveBeenCalledWith("")
  expect(input).toHaveValue("Porsche")
  await user.click(screen.getByRole("button", { name: "Outside selector" }))
  expect(input).toHaveValue("Porsche")
  expect(screen.queryByRole("listbox")).toBeNull()
})

it("moves through options with arrow keys, selects with Enter, and never submits the enclosing form", async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(<Harness onSubmit={onSubmit} />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  await user.click(input)
  await user.keyboard("{ArrowDown}{ArrowDown}")
  expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1]?.id)
  await user.keyboard("{Enter}")
  expect(input).toHaveValue("Porsche Cayman")
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("booking-b")
  expect(onSubmit).not.toHaveBeenCalled()
  await user.keyboard("{ArrowUp}")
  expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1]?.id)
  await user.keyboard("{Escape}")
  expect(input).toHaveAttribute("aria-expanded", "false")
  expect(input).not.toHaveAttribute("aria-activedescendant")
  expect(input).toHaveValue("Porsche Cayman")
  expect(onSubmit).not.toHaveBeenCalled()
})

it("keeps the keyboard-active result visible when navigating a long result list", async () => {
  const user = userEvent.setup()
  const rows = Array.from({ length: 25 }, (_, index) => ({
    value: `booking-${index}`,
    label: `Booking ${index}`,
  }))
  render(<Harness rows={rows} />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  await user.click(input)
  const ninth = screen.getAllByRole("option")[8]
  const scroll = vi.fn()
  Object.defineProperty(ninth, "scrollIntoView", { configurable: true, value: scroll })
  await user.keyboard("{ArrowDown}".repeat(9))
  expect(input).toHaveAttribute("aria-activedescendant", ninth?.id)
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }))
})

it("cannot select stale options while loading and exposes only a rendered active option", async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const view = render(<Harness onSelect={onSelect} />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  await user.click(input)
  await user.keyboard("{ArrowDown}")
  view.rerender(<Harness loading onSelect={onSelect} />)
  expect(screen.getByText("Searching…")).toBeVisible()
  expect(screen.queryByRole("option")).toBeNull()
  await user.keyboard("{ArrowDown}{Enter}")
  expect(onSelect).not.toHaveBeenCalled()
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("none")
  expect(input).not.toHaveAttribute("aria-activedescendant")
})

it("closes on keyboard blur and outside dismissal without discarding an existing selection", async () => {
  const user = userEvent.setup()
  render(<Harness initialValue="booking-a" />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  await user.click(input)
  await user.tab()
  expect(screen.getByRole("button", { name: "Outside selector" })).toHaveFocus()
  expect(input).toHaveValue("BMW E46")
  expect(screen.queryByRole("listbox")).toBeNull()
  await user.click(input)
  fireEvent.mouseDown(document.body)
  expect(screen.queryByRole("listbox")).toBeNull()
  expect(screen.getByLabelText("Selected booking")).toHaveTextContent("booking-a")
})

it("does not expose selectable options when disabled or empty, and ignores IME Enter", async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const view = render(<Harness disabled onSelect={onSelect} />)
  const input = screen.getByRole("combobox", { name: "Booking" })
  expect(input).toBeDisabled()
  await user.click(input)
  expect(screen.queryByRole("listbox")).toBeNull()
  view.rerender(<Harness onSelect={onSelect} rows={[]} />)
  await user.click(input)
  expect(screen.getByText("No matches found.")).toBeVisible()
  await user.keyboard("{ArrowDown}{Enter}")
  expect(onSelect).not.toHaveBeenCalled()
  view.rerender(<Harness onSelect={onSelect} />)
  await user.keyboard("{ArrowDown}")
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })
  expect(onSelect).not.toHaveBeenCalled()
})
