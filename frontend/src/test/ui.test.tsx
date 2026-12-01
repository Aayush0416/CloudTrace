import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button, DataTable, Modal, Tabs } from "../components/ui";
import ErrorBoundary from "../components/ErrorBoundary";
import { storage } from "../lib/storage";

describe("Modal", () => {
  it("is labelled, moves focus inside, closes on Escape and restores focus", () => {
    const onClose = vi.fn();
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>open</button>
          {open && (
            <Modal title="Accept risk" onClose={() => { onClose(); setOpen(false); }}>
              <input aria-label="why" />
            </Modal>
          )}
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByText("open");
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Accept risk" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(screen.getByLabelText("why"));
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps Tab inside the dialog", () => {
    render(
      <Modal title="T" onClose={() => {}}>
        <input aria-label="a" />
        <button>last</button>
      </Modal>,
    );
    const last = screen.getByText("last");
    last.focus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });
});

describe("DataTable", () => {
  const rows = [{ id: "a", n: 2 }, { id: "b", n: 1 }];
  const cols = [{ key: "n", header: "N", sort: (r: { n: number }) => r.n, cell: (r: { n: number }) => String(r.n) }];
  it("rows are keyboard operable and headers expose sort state", () => {
    const click = vi.fn();
    render(<DataTable rows={rows} cols={cols} rowKey={(r) => r.id} onRowClick={click} initialSort={{ key: "n", dir: 1 }} />);
    expect(screen.getByRole("columnheader").getAttribute("aria-sort")).toBe("ascending");
    const row = screen.getAllByRole("row")[1];
    expect(row.textContent).toBe("1");
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(click).toHaveBeenCalledWith(rows[1]);
  });
});

describe("Tabs", () => {
  it("moves with arrow keys", () => {
    const onChange = vi.fn();
    render(<Tabs tabs={[{ id: "a", label: "A" }, { id: "b", label: "B" }]} value="a" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "A" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("b");
    expect(screen.getByRole("tab", { name: "B" }).getAttribute("tabindex")).toBe("-1");
  });
});

describe("Button", () => {
  it("does not submit forms unless asked to", () => {
    const submit = vi.fn((e) => e.preventDefault());
    render(<form onSubmit={submit}><Button>plain</Button><Button type="submit">go</Button></form>);
    fireEvent.click(screen.getByText("plain"));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("go"));
    expect(submit).toHaveBeenCalled();
  });
});

describe("ErrorBoundary", () => {
  it("shows a recovery screen instead of a blank page", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const Boom = () => { throw new Error("boom"); };
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
    spy.mockRestore();
  });
});

describe("storage", () => {
  it("never throws when storage is blocked", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(storage.get("x")).toBeNull();
    expect(() => storage.set("x", "1")).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});
