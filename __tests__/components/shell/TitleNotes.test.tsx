// Site revamp R2: every hover note (a `title`) opens on a tap on a phone, and in the app's note
// style with a mouse.
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import TitleNotes from "@/components/shell/TitleNotes";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function renderPage() {
  return render(
    <>
      <span title="Max PF: your best lineup every week">1,650</span>
      <button type="button" title="Sort the table">Sort</button>
      <TitleNotes />
    </>,
  );
}

describe("TitleNotes", () => {
  it("opens a note on a tap and closes it on the next tap elsewhere", () => {
    renderPage();
    const value = screen.getByText("1,650");
    fireEvent.pointerDown(value, { pointerType: "touch" });
    fireEvent.click(value);
    expect(screen.getByRole("tooltip").textContent).toBe("Max PF: your best lineup every week");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    fireEvent.click(document.body);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("leaves a tap on a button to the button", () => {
    renderPage();
    const button = screen.getByRole("button", { name: "Sort" });
    fireEvent.pointerDown(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the note after a moment's hover with a mouse, holding the browser's tooltip back", () => {
    vi.useFakeTimers();
    renderPage();
    const value = screen.getByText("1,650");
    fireEvent.pointerOver(value, { pointerType: "mouse" });
    expect(value.getAttribute("title")).toBeNull();
    act(() => { vi.advanceTimersByTime(400); });
    expect(screen.getByRole("tooltip").textContent).toBe("Max PF: your best lineup every week");
    fireEvent.pointerOut(value, { pointerType: "mouse", relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(value.getAttribute("title")).toBe("Max PF: your best lineup every week");
  });
});
