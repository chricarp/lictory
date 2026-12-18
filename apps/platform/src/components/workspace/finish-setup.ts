import { createContext, useContext } from "react";

// Setup tells the organization layout it is done; until then the setup flow
// stays in place even after its project exists (invitations come next). Its
// own module: the setup flow loads on demand and would otherwise import the
// whole organization layout.
export const SetupContext = createContext<() => void>(() => undefined);
export function useFinishSetup() {
  return useContext(SetupContext);
}
