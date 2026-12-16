import { useParams } from "@lictory/platform/lib/navigation";
import { ItemPage } from "@lictory/platform/components/items/item-page";

// One item: its own chunk (the specification editor, review and discussions),
// so the lists beside and before it load none of that.
export function ItemRoute() {
  const { id } = useParams<{ id: string }>();
  return <ItemPage key={id} identifier={id ?? ""} />;
}
