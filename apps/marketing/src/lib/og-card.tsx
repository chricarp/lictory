import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { CSSProperties } from "react";

import { drawings, type SceneName } from "@lictory/ui/scenes/drawings";
import { Stage } from "@lictory/ui/scenes/stage";

export const ogCardSize = { width: 1200, height: 630 };

const shared = join(process.cwd(), "../../packages/ui/src");
const orange = "#ea6a2f";
const ink = "#111214";

/**
 * A scene as an image. The renderer knows no CSS variables, so the colors the
 * scene has on orange are read from its stylesheet and written in.
 */
async function scenePicture(name: SceneName) {
  const css = await readFile(join(shared, "scenes/scenes.css"), "utf8");
  const colors = new Map<string, string>();
  for (const field of ["light", "orange"]) {
    const from = css.indexOf(`.scene[data-field="${field}"] {`);
    const block = css.slice(from, css.indexOf("}", from));
    for (const [, key, value] of block.matchAll(/(--scene-[\w-]+): ([^;]+);/g))
      colors.set(key!, value!);
  }
  const scene = drawings[name];
  const { width, height, k, origin } = scene;
  const stage = new Stage(name, k, ...origin);
  const markup = stage
    .svg(scene.draw(stage))
    .replace(/var\((--scene-[\w-]+)\)/g, (_, key: string) => {
      const color = colors.get(key);
      if (!color) throw new Error(`scenes.css sets no ${key}.`);
      return color;
    })
    .replace(/calc\(([\d.]+)\*([\d.]+)\)/g, (_, a: string, b: string) =>
      String(Number(a) * Number(b)),
    );
  // On a page a scene may reach over its edge; an image is cut there.
  const over = 40;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-over} ${width} ${height + over}">${markup}</svg>`;
  return { src: svgUrl(svg), width, height: height + over };
}

const svgUrl = (svg: string) =>
  `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

function Picture(props: {
  src: string;
  alt: string;
  width: number;
  height: number;
  style?: CSSProperties;
}) {
  // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders the SVG directly; Next Image is for browsers.
  return <img {...props} alt={props.alt} />;
}

/** The 1200×630 social card: words and a scene, on the brand's orange. */
export async function ogCard({
  title,
  subtitle,
  footer,
  scene,
  headers,
}: {
  title: string;
  subtitle?: string;
  footer: string;
  scene: SceneName;
  headers?: Record<string, string>;
}) {
  const [logo, font, picture] = await Promise.all([
    readFile(join(process.cwd(), "public/brand/lictory-logo.svg"), "utf8"),
    readFile(join(shared, "fonts/special-gothic-latin-600.woff")),
    scenePicture(scene),
  ]);
  // The line runs across the whole card; other scenes stand on its right.
  const across = scene === "line";
  const width = across ? 1200 : 520;
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        padding: "52px 60px",
        background: orange,
        color: ink,
        fontFamily: "Special Gothic",
      }}
    >
      <Picture
        src={picture.src}
        alt=""
        width={width}
        height={(width * picture.height) / picture.width}
        style={{
          position: "absolute",
          ...(across ? { left: 0, bottom: -72 } : { right: 28, bottom: 64 }),
        }}
      />
      <Picture
        src={svgUrl(logo.replaceAll("#FFFFFF", ink))}
        alt="Lictory"
        width={170}
        height={42}
      />
      <div
        style={{
          display: "flex",
          marginTop: across ? 24 : 52,
          maxWidth: across ? 640 : 660,
          fontSize: across ? 82 : title.length > 40 ? 68 : 84,
          lineHeight: 0.94,
          letterSpacing: "-0.032em",
        }}
      >
        {title}
      </div>
      {subtitle ? (
        <div
          style={{
            display: "flex",
            marginTop: 24,
            maxWidth: 560,
            fontSize: 28,
            lineHeight: 1.25,
          }}
        >
          {subtitle}
        </div>
      ) : null}
      <div
        style={{
          display: "flex",
          marginTop: "auto",
          fontSize: 26,
          ...(across ? { position: "absolute", top: 58, right: 60 } : {}),
        }}
      >
        {footer}
      </div>
    </div>,
    {
      ...ogCardSize,
      headers,
      fonts: [
        { name: "Special Gothic", data: font, weight: 600, style: "normal" },
      ],
    },
  );
}
