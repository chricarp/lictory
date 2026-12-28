// Copy buttons on the server-rendered markup (components/marketing/
// copy-button.tsx): each names the element whose text it copies. The button
// says so with a tick, and a status line of the page tells screen readers. Where
// the clipboard is closed (no permission, plain HTTP) the text is selected
// instead, ready for the visitor's own copy command.

const shown = 2000;

async function copy(source: HTMLElement) {
  try {
    await navigator.clipboard.writeText(source.textContent.trim());
    return "Copied";
  } catch {
    // Another tab of the box may hide it: open the one that holds it.
    const tab = source.closest<HTMLElement>("[data-start]")?.dataset.start;
    const choice = document.querySelector<HTMLInputElement>(
      `input[name="start"][value="${tab}"]`,
    );
    if (choice) choice.checked = true;
    const range = document.createRange();
    range.selectNodeContents(source);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    source.scrollIntoView({ block: "nearest" });
    return "Selected. Press Ctrl or ⌘ and C.";
  }
}

export function enhanceCopyButtons(root: Document) {
  const timers = new Map<HTMLElement, number>();
  // Present before it speaks: a live region is only read when it changes.
  const status = root.createElement("p");
  status.setAttribute("role", "status");
  status.className = "sr-only";
  root.body.append(status);
  const onClick = async (event: MouseEvent) => {
    const button = (event.target as Element | null)?.closest?.<HTMLElement>(
      "[data-copy]",
    );
    const source = button && root.getElementById(button.dataset.copy!);
    if (!button || !source) return;
    const result = await copy(source);
    button.toggleAttribute("data-copied", result === "Copied");
    status.textContent = result;
    window.clearTimeout(timers.get(button));
    timers.set(
      button,
      window.setTimeout(() => {
        button.removeAttribute("data-copied");
        status.textContent = "";
      }, shown),
    );
  };
  const listener = (event: MouseEvent) => void onClick(event);
  root.addEventListener("click", listener);
  return () => {
    root.removeEventListener("click", listener);
    for (const timer of timers.values()) window.clearTimeout(timer);
    status.remove();
  };
}
