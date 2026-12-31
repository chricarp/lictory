import { BookOpen, Boxes, Check, Columns3, MessagesSquare } from "lucide-react";
import { Thread } from "../scenes/channels";
import {
  Activity,
  Approval,
  History,
  Question,
  Ready,
  Revisions,
} from "../scenes/review";

const views = {
  message: [
    "Dev promotes Lena’s message in #payments to proposal BIL-42.",
    <Thread compact key="message" />,
  ],
  question: [
    "Lena’s question about “a few times” blocks BIL-42.",
    <Question key="question" />,
  ],
  approval: [
    "BIL-41, Send a receipt. Engineering approved revision 2. QA’s approval of revision 1 is outdated.",
    <Approval key="approval" />,
  ],
  ready: [
    "Three checks pass for BIL-42. QA still needs to approve revision 3.",
    <Ready key="ready" />,
  ],
  diff: [
    "Revision 3 changes “a few” to “three” in the payment retry limit.",
    <Revisions key="diff" />,
  ],
  agent: [
    "Forge works with Reviewer and Tester on studio-01 and opens pull request #128.",
    <Activity key="agent" />,
  ],
  history: [
    "The history of BIL-42, from Dev accepting Lena’s suggestion to Dev merging pull request #128.",
    <History key="history" />,
  ],
} as const;
export type ViewName = keyof typeof views;
export function ProductView({ name }: { name: ViewName }) {
  const [label, picture] = views[name];
  return (
    <div className="product-view view" role="img" aria-label={label}>
      {picture}
    </div>
  );
}

/** The parts of Lictory, with the app's own icons. */
export const partIcons = {
  factory: Boxes,
  work: Columns3,
  spaces: BookOpen,
  channels: MessagesSquare,
} as const;

/** A tick in a circle: "yes" in tables and lists. */
export function Tick() {
  return (
    <span className="tick" aria-hidden>
      <Check />
    </span>
  );
}
