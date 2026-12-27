/*
 * Pictures of the real product (public/pictures), taken from the sample project
 * with fictional people and a scripted model. Plain images: they work without
 * scripts, and a hidden variant is lazy, so the browser never downloads it.
 */

type Picture = {
  src: string;
  width: number;
  height: number;
  alt: string;
  /** Another crop below the tablet breakpoint, where the whole is illegible. */
  phone?: { src: string; width: number; height: number };
};

/** One picture for both themes, or one for each. */
type Pictures = { light: Picture; dark?: Picture };

export const workspacePictures: Pictures = {
  light: {
    src: "/pictures/workspace.webp",
    width: 1920,
    height: 1100,
    alt: "The Workspace of a task: the lead agent Forge with Reviewer and Tester below it, Forge’s conversation, and the changes it made to two files",
    phone: { src: "/pictures/workspace-phone.webp", width: 952, height: 1430 },
  },
  dark: {
    src: "/pictures/workspace-dark.webp",
    width: 1920,
    height: 1100,
    alt: "The Workspace tab of a work item: the conversation of the lead agent Forge, who handed two parts to other agents, beside the files it changed",
    phone: {
      src: "/pictures/workspace-phone-dark.webp",
      width: 952,
      height: 1019,
    },
  },
};

export const startPicture: Pictures = {
  light: {
    src: "/pictures/start-agent.webp",
    width: 1040,
    height: 698,
    alt: "Start agent: words for the agent, a button to attach files, the agent Forge, and a list of the organization’s models",
  },
};

export const crewPicture: Pictures = {
  light: {
    src: "/pictures/crew.webp",
    width: 1490,
    height: 1000,
    alt: "The activity of a task: Forge handed parts to Reviewer and Tester, and the Crew list shows all three agents at work, each with its model and a Stop button",
    phone: { src: "/pictures/crew-phone.webp", width: 515, height: 765 },
  },
};

export function ProductPicture({ pictures }: { pictures: Pictures }) {
  const variants = pictures.dark
    ? ([
        ["light", pictures.light],
        ["dark", pictures.dark],
      ] as const)
    : ([["any", pictures.light]] as const);
  return variants.map(([theme, picture]) => (
    <picture key={theme} className="product-picture" data-theme-only={theme}>
      {picture.phone ? (
        <source
          media="(max-width: 767px)"
          srcSet={picture.phone.src}
          width={picture.phone.width}
          height={picture.phone.height}
        />
      ) : null}
      <img
        src={picture.src}
        width={picture.width}
        height={picture.height}
        alt={picture.alt}
        loading="lazy"
        decoding="async"
      />
    </picture>
  ));
}
