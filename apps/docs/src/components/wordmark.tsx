// The supplied Lictory artwork as a mask, so it takes the text color in light
// and dark themes (docs/internals/design.md).
export function Wordmark() {
  return (
    <span className="docs-wordmark">
      <span aria-hidden="true" />
      <span className="sr-only">Lictory </span>
      <span>Docs</span>
    </span>
  );
}
