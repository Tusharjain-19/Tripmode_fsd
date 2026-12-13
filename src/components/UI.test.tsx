import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toast } from "./UI";

describe("Toast", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("auto-dismisses after 4 seconds even when parent re-renders with new onClose references", () => {
    vi.useFakeTimers();
    const firstClose = vi.fn();
    const secondClose = vi.fn();

    const { rerender } = render(<Toast message="Saved" onClose={firstClose} />);

    vi.advanceTimersByTime(2500);
    rerender(<Toast message="Saved" onClose={secondClose} />);

    vi.advanceTimersByTime(1600);
    expect(secondClose).toHaveBeenCalledTimes(1);
    expect(firstClose).not.toHaveBeenCalled();
  });
});
