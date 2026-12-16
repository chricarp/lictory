import type { RunnerClient } from "@lictory/runner/client";

type SessionApi = ReturnType<RunnerClient["session"]>;

// What a test fakes: some of a session's calls, each answering with a
// promise. The answers' shapes are the test's business.
type FakeSession = Partial<
  Record<keyof SessionApi, (...args: never[]) => Promise<unknown>>
>;

const unstubbed = (name: string) => () =>
  Promise.reject(new Error(`The fake session has no ${name}.`));

// A client whose every session is `session`, for tests that run a session
// without a server. Calls the test leaves out reject.
export function fakeClient(session: FakeSession): RunnerClient {
  const calls: FakeSession = {
    start: unstubbed("start"),
    events: unstubbed("events"),
    inputs: unstubbed("inputs"),
    workspace: unstubbed("workspace"),
    complete: unstubbed("complete"),
    release: unstubbed("release"),
    model: unstubbed("model"),
    ...session,
  };
  const client: Pick<RunnerClient, "session"> = {
    session: () => calls as SessionApi,
  };
  // A session reads only `session`; the rest of the class stays unset.
  return client as RunnerClient;
}
