// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PILL_SHAPES } from "@/lib/domain/constants";
import { EmptyState } from "@/components/ui/empty-state";
import { PillVisual } from "@/components/ui/pill-visual";

describe("Dozync UI Primitives", () => {
  it("renders all 10 Android pill shapes cleanly", () => {
    for (const shape of PILL_SHAPES) {
      const { container, unmount } = render(
        <PillVisual shape={shape} color="#6339B5" size={48} />,
      );
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });

  it("renders accessible EmptyState component", () => {
    render(
      <EmptyState
        icon={<span data-testid="empty-icon">*</span>}
        title="No medications yet"
        description="Add a synthetic fixture medication to begin."
      />,
    );
    expect(screen.getByText("No medications yet")).toBeInTheDocument();
    expect(screen.getByTestId("empty-icon")).toBeInTheDocument();
  });
});
