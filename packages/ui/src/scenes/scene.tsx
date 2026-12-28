import { cn } from "@lictory/core/lib/utils";
import { drawings, type SceneName } from "@lictory/ui/scenes/drawings";
import { Stage } from "@lictory/ui/scenes/stage";

export type { SceneName };

/**
 * An illustration of the websites: isometric SVG, rendered on the server.
 * Without `title` it is decoration, hidden from assistive technology; with
 * `title` it is a picture with that description (`true`: the scene's own).
 *
 * The art has no background. Its paper, ink and shadows follow the theme of
 * the page (`.dark`); `field` fixes them for a colored or an always-dark one.
 * Styles: `@lictory/ui/scenes/scenes.css`.
 */
export function Scene({
  name,
  title,
  field,
  className,
}: {
  name: SceneName;
  title?: string | true;
  field?: "light" | "dark" | "orange";
  className?: string;
}) {
  const scene = drawings[name];
  const { width, height, k, origin, title: own } = scene;
  const stage = new Stage(`scene-${name}`, k, ...origin);
  const markup = stage.svg(scene.draw(stage));
  const label = title === true ? own : title;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={cn("scene", className)}
      data-field={field}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
      focusable="false"
      // The markup is this module's own drawing: no input reaches it.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
