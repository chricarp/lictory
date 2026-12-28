import { Component, type ReactNode } from "react";
import { Panel } from "@lictory/platform/components/shell/panel";
import { tr } from "@lictory/core/i18n/text";

// A module's card failing never takes Home down with it.
export class HomeCardBoundary extends Component<
  { name: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <Panel
          title={this.props.name}
          empty={tr("Couldn’t show this card. Reload to try again.")}
        />
      );
    return this.props.children;
  }
}
