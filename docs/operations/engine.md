# The engine

Sessions run in one image, and the API serves their live workspace from the
same one. It is [T3 Code](https://github.com/pingdotgg/t3code) at the commit in
`engine/upstream.json`. We keep no fork: `engine/` holds what we add, and the
build takes the rest from upstream.

| In `engine/`         | What it does                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `dependencies.patch` | Dependency fixes that upstream does not have yet. It may touch only `pnpm-workspace.yaml` and `pnpm-lock.yaml`                 |
| `brand/`             | Makes Lictory's workspace out of the web client: name and look, task navigation, paths below `/_workspace`, no hosted services |
| `Dockerfile`         | The system an agent works on. Everything of ours is below `/opt/lictory`, a session's volume is `/lictory`, uid 10001          |
| `pnpm-lock.yaml`     | What the server loads from disk in the image                                                                                   |

`apps/machine/src/engine/upstream.ts` changes a few places of the server when it
starts, for example what it tells its agents. Every change of ours names the
text it replaces, and a build or start fails when that text is gone or there
twice. That failure is the check after an upgrade.

## Build and try it

It needs Docker with Buildx and pnpm 12. The first build downloads and builds
T3 Code in `~/.cache/lictory/engine`, which takes a few minutes; later builds
only repeat our part.

```sh
bun run engine lictory-engine:dev --load
bun run workspace:client lictory-engine:dev
LICTORY_E2E_IMAGE=lictory-engine:dev node --import tsx --test tests/machine/sample.test.ts
WORKSPACE_IMAGE=lictory-engine:dev bun test packages/core/src/factory/workspaces/browser.test.ts
```

Set `LICTORY_MACHINE_IMAGE=lictory-engine:dev` for a machine that should use it.

## Publish and pin it

1. Push the change to `engine/` on any branch of this repository. The **Engine**
   workflow builds both architectures, runs whole sessions in the image and
   publishes `ghcr.io/chricarp/lictory-engine` under a tag with T3 Code's
   version and the content of `engine/`.
2. Its summary ends with a command: `bun run engine:pin <image>`. Run it and
   commit. It writes the digest where machines (`apps/machine/src/release.ts`)
   and the API image (`Dockerfile`) read it.

CI fails until the pinned image is the one of the folder
(`bun run engine:pin --check`), so a change cannot merge without its image. Machines download a new engine with their
next update; sessions that run keep theirs.

`gh attestation verify oci://ghcr.io/chricarp/lictory-engine@<digest> --repo chricarp/lictory`
proves where an image comes from.

## Move to a newer T3 Code

1. Change the tag and the full commit in `engine/upstream.json`.
2. Build it. Take out of `dependencies.patch` what upstream has reached, and
   change the places in `brand/build.mjs`, `brand/below.mjs` and
   `apps/machine/src/engine/upstream.ts` that the build and the drills name.
   When the image's own packages changed, run `bun run engine --lock`.
3. Open a workspace and look: `brand/verify.mjs` finds old names and marks, not
   a crowded header.

`brand/boot.js` shares an origin with Lictory, so it keeps what the client
stores per tab and session. New storage that upstream starts to use has to go
through it too.
