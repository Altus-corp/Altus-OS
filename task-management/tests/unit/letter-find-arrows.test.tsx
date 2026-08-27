/**
 * THE ARROWS THEMSELVES — the real component, real buttons, real clicks.
 *
 * `letter-find-navigation.test.ts` proves the search/step logic is correct in
 * isolation. That is exactly why this test exists: if the logic is right but
 * the arrows do nothing in the app, the fault is in the wiring between the two,
 * and only mounting the actual toolbar can catch it.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, beforeAll } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { act } from "react";

// The editor imports a server action and a toast helper; neither is under test.
vi.mock("@/app/(app)/hr/candidate-actions", () => ({
  uploadLetterImage: vi.fn(async () => ({ ok: true, path: "/x.png" })),
}));
vi.mock("@/lib/toast", () => ({ fireToast: vi.fn() }));

// jsdom ships neither of these; the editor uses ResizeObserver for pagination
// and ProseMirror touches scrollIntoView on the selected node.
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => ({ length: 0, item: () => null }) as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }) as DOMRect;
  }
});

const { RichLetterEditor } = await import("@/components/hr/letters/rich-letter-editor");

const LETTER =
  "<p>Shreya joined us in April.</p>" +
  "<p>We wrote to Shreya about the terms.</p>" +
  "<p>Regards, Shreya Sharma.</p>";

async function mountEditor() {
  const utils = render(<RichLetterEditor entity="altus" initialHtml={LETTER} />);
  // TipTap mounts with immediatelyRender:false, so wait for the toolbar.
  await waitFor(() => expect(screen.getByLabelText("Find and replace (Ctrl+F)")).toBeTruthy());
  return utils;
}

const click = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

const typeFind = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("Find & Replace arrows (mounted component)", () => {
  it("opens the panel, counts matches, and both arrows step the active match", async () => {
    await mountEditor();

    await click(screen.getByLabelText("Find and replace (Ctrl+F)"));
    const input = screen.getByLabelText("Find") as HTMLInputElement;
    await typeFind(input, "Shreya");

    const counter = () => screen.getByLabelText("Find").closest(".rle-find-row")!.querySelector(".rle-find-count")!.textContent;
    await waitFor(() => expect(counter()).toBe("1/3"));

    const next = screen.getByLabelText("Next match") as HTMLButtonElement;
    const prev = screen.getByLabelText("Previous match") as HTMLButtonElement;

    // With matches present the arrows must be live, not greyed out.
    expect(next.disabled).toBe(false);
    expect(prev.disabled).toBe(false);

    await click(next);
    await waitFor(() => expect(counter()).toBe("2/3"));
    await click(next);
    await waitFor(() => expect(counter()).toBe("3/3"));
    await click(next);
    await waitFor(() => expect(counter()).toBe("1/3")); // wraps

    await click(prev);
    await waitFor(() => expect(counter()).toBe("3/3")); // wraps back
    await click(prev);
    await waitFor(() => expect(counter()).toBe("2/3"));

    cleanup();
  });

  it("marks exactly one match as the active one in the document", async () => {
    const { container } = await mountEditor();

    await click(screen.getByLabelText("Find and replace (Ctrl+F)"));
    await typeFind(screen.getByLabelText("Find") as HTMLInputElement, "Shreya");

    await waitFor(() => expect(container.querySelectorAll(".rle-hit").length).toBe(3));
    expect(container.querySelectorAll(".rle-hit--on").length).toBe(1);

    const activeIndexNow = () =>
      Array.from(container.querySelectorAll(".rle-hit")).findIndex((el) =>
        el.classList.contains("rle-hit--on"),
      );
    expect(activeIndexNow()).toBe(0);

    await click(screen.getByLabelText("Next match"));
    await waitFor(() => expect(activeIndexNow()).toBe(1));

    await click(screen.getByLabelText("Next match"));
    await waitFor(() => expect(activeIndexNow()).toBe(2));

    await click(screen.getByLabelText("Previous match"));
    await waitFor(() => expect(activeIndexNow()).toBe(1));

    cleanup();
  });

  it("the arrows are disabled only when there is nothing to step to", async () => {
    await mountEditor();
    await click(screen.getByLabelText("Find and replace (Ctrl+F)"));

    const next = () => screen.getByLabelText("Next match") as HTMLButtonElement;
    expect(next().disabled).toBe(true); // empty term

    await typeFind(screen.getByLabelText("Find") as HTMLInputElement, "Bengaluru");
    await waitFor(() => expect(next().disabled).toBe(true)); // no matches

    await typeFind(screen.getByLabelText("Find") as HTMLInputElement, "Shreya");
    await waitFor(() => expect(next().disabled).toBe(false));

    cleanup();
  });
});
