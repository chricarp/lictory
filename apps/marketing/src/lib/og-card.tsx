import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { CSSProperties } from "react";

export const ogCardSize = { width: 1200, height: 630 };

const blue = "#1b3df0";
const ink = "#0c0e16";
const ground = "#f3f4f4";

/** The pictures in card-art/ and where they go. They are PNG copies of
 * packages/ui/src/dots, because ImageResponse cannot draw WebP. */
const pictures = {
  /** A hand sets the parts of Lictory on top of each other. */
  parts: { file: "place", size: [650, 272], at: { right: -20, bottom: 134 } },
  /** The end of every page: two hands. */
  together: { file: "clasp", size: [700, 339], at: { right: -50, bottom: 40 } },
  guide: { file: "scroll", size: [530, 327], at: { right: -46, bottom: 34 } },
  choice: { file: "scale", size: [500, 467], at: { right: 44, bottom: 52 } },
} as const;
export type CardPicture = keyof typeof pictures;

const dataUrl = (type: string, data: Buffer | string) =>
  `data:image/${type};base64,${Buffer.from(data).toString("base64")}`;

function Picture(props: {
  src: string;
  alt: string;
  width: number;
  height: number;
  style?: CSSProperties;
}) {
  // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders it directly; Next Image is for browsers.
  return <img {...props} alt={props.alt} />;
}

/** The 1200×630 social card: words and a picture made of dots. */
export async function ogCard({
  title,
  subtitle,
  footer,
  picture,
  headers,
}: {
  title: string;
  subtitle?: string;
  footer: string;
  picture: CardPicture;
  headers?: Record<string, string>;
}) {
  const { file, size, at } = pictures[picture];
  const [logo, font, art] = await Promise.all([
    readFile(join(process.cwd(), "public/brand/lictory-logo.svg"), "utf8"),
    readFile(
      join(
        process.cwd(),
        "../../packages/ui/src/fonts/hanken-grotesk-latin-600.woff",
      ),
    ),
    readFile(join(process.cwd(), `src/lib/card-art/${file}.png`)),
  ]);
  const parts = picture === "parts";
  const onBlue = parts || picture === "together";
  const color = onBlue ? "#ffffff" : ink;
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        padding: "54px 60px",
        background: onBlue ? blue : ground,
        color,
        fontFamily: "Hanken Grotesk",
        letterSpacing: "-0.02em",
      }}
    >
      <Picture
        src={dataUrl("png", art)}
        alt=""
        width={size[0]}
        height={size[1]}
        style={{ position: "absolute", ...at }}
      />
      <Picture
        src={dataUrl("svg+xml", logo.replaceAll("#FFFFFF", color))}
        alt="Lictory"
        width={170}
        height={42}
      />
      <div
        style={{
          display: "flex",
          marginTop: 48,
          maxWidth: parts ? 760 : 660,
          fontSize: title.length > 40 ? 66 : 82,
          lineHeight: 1.02,
          letterSpacing: "-0.055em",
        }}
      >
        {title}
      </div>
      {subtitle ? (
        <div
          style={{
            display: "flex",
            marginTop: 22,
            maxWidth: 520,
            fontSize: 28,
            lineHeight: 1.3,
          }}
        >
          {subtitle}
        </div>
      ) : null}
      {parts ? (
        <div
          style={{
            position: "absolute",
            right: 60,
            bottom: 54,
            left: 60,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: 112,
            padding: "0 40px",
            borderRadius: 18,
            background: "#ffffff",
            color: ink,
            fontSize: 38,
            letterSpacing: "-0.045em",
          }}
        >
          <span style={{ color: blue }}>Factory</span>
          <span>Work</span>
          <span>Spaces</span>
          <span>Channels</span>
        </div>
      ) : null}
      {parts ? (
        // The picture again, only its thumb: it lies over the bar.
        <div
          style={{
            position: "absolute",
            ...at,
            display: "flex",
            justifyContent: "flex-end",
            overflow: "hidden",
            width: size[0] * 0.715,
            height: size[1],
          }}
        >
          <Picture
            src={dataUrl("png", art)}
            alt=""
            width={size[0]}
            height={size[1]}
            style={{ flexShrink: 0 }}
          />
        </div>
      ) : null}
      <div
        style={{
          display: "flex",
          fontSize: 25,
          ...(parts
            ? { position: "absolute", top: 60, right: 60 }
            : { marginTop: "auto" }),
        }}
      >
        {footer}
      </div>
    </div>,
    {
      ...ogCardSize,
      headers,
      fonts: [
        { name: "Hanken Grotesk", data: font, weight: 600, style: "normal" },
      ],
    },
  );
}
