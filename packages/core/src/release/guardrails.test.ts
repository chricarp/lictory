import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  GitHubFixture,
  images,
  nightly,
  registry,
  stable,
} from "@lictory/core/release/fixtures.test-helper";
import {
  assertImages,
  bakeEnvironment,
  imageNames,
  imagesFromBakeMetadata,
  releaseFile,
} from "@lictory/core/release/images";
import { nightlyEvents } from "@lictory/core/release/plan";
import { latestDesktopInstallers } from "@lictory/core/release/downloads";
import { ENGINE_IMAGE } from "@lictory/machine/release";
import { assertBuildVersion } from "@lictory/core/release/version";

void test("releases are pinned by digest in the configured registry", () => {
  assert.deepEqual(assertImages(images(), registry), images());
  assert.throws(
    () =>
      assertImages(
        { ...images(), api: `${registry}/lictory-api:1.5.0` },
        registry,
      ),
    /not a digest/,
  );
  assert.throws(
    () => assertImages(images("a", "ghcr.io/other"), registry),
    /not a digest/,
  );
  const metadata = Object.fromEntries(
    Object.entries(images()).map(([name, reference]) => [
      name,
      {
        "containerimage.digest": reference.split("@")[1],
        "image.name": `${registry}/lictory-${name}:1.5.0,${registry}/lictory-${name}:sha-x-stable`,
      },
    ]),
  );
  assert.deepEqual(imagesFromBakeMetadata(metadata, registry), images());
  assert.throws(
    () => imagesFromBakeMetadata({ ...metadata, ops: undefined }, registry),
    /ops/,
  );
  assert.throws(
    () =>
      imagesFromBakeMetadata(
        {
          ...metadata,
          api: { ...metadata.api!, "image.name": "docker.io/x/lictory-api:1" },
        },
        registry,
      ),
    /unexpected repository/,
  );
  const file = releaseFile(stable(), images());
  assert.match(file, /^LICTORY_VERSION=1\.5\.0$/m);
  assert.match(file, /^LICTORY_CHANNEL=stable$/m);
  assert.ok(file.includes(`MACHINE_IMAGE=${images().machine}\n`));
  assert.equal(file.trim().split("\n").length, 9);
});

void test("builds embed the release version and no installation origins", () => {
  const config = {
    registry,
    sourceUrl: "https://github.com/example/lictory",
  };
  const environment = bakeEnvironment(stable(), config);
  assert.equal(environment.VERSION, "1.5.0");
  assert.equal(environment.CHANNEL, "stable");
  assert.equal(environment.PREVIOUS_PROXY_IMAGE, "no-previous-assets");
  assert.equal(environment.VERSION, bakeEnvironment(stable(), config).VERSION);
  assert.match(bakeEnvironment(nightly(), config).VERSION!, /-nightly\./);
  // Domains and analytics are runtime settings: one image runs anywhere.
  for (const name of ["SITE_URL", "PLATFORM_URL", "POSTHOG_PROJECT_TOKEN"])
    assert.equal(environment[name], undefined);
  assert.throws(
    () =>
      bakeEnvironment(stable(), { ...config, previousProxyImage: "caddy:2" }),
    /not a digest/,
  );
});

void test("manual production intent remains frozen when retries happen after a newer nightly", async () => {
  const fixture = new GitHubFixture();
  const selected = stable();
  await fixture.github.keepReleaseIntent(2000, selected);
  fixture.add(nightly("c".repeat(40), 143));
  const recorded = await fixture.github.releaseIntent("stable", 2000);
  assert.equal(recorded?.sourceNightly, selected.sourceNightly);
  assert.equal(recorded?.sha, selected.sha);
  const writes = fixture.writes.length;
  await fixture.github.keepReleaseIntent(2000, selected);
  assert.equal(fixture.writes.length, writes);
  await assert.rejects(
    fixture.github.keepReleaseIntent(
      2000,
      stable(nightly("c".repeat(40), 143)),
    ),
    /collision/,
  );
});

type Step = {
  if?: string;
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
type Workflow = {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency?: { "cancel-in-progress": boolean | string; queue?: string };
  jobs: Record<
    string,
    {
      name?: string;
      if?: string;
      needs?: string[];
      uses?: string;
      secrets?: "inherit" | Record<string, string>;
      with?: Record<string, string>;
      environment?: string | { name: string; url?: string };
      permissions?: Record<string, string>;
      env?: Record<string, string>;
      outputs?: Record<string, string>;
      steps?: Step[];
    }
  >;
};
function workflow(name: string): Workflow {
  return yaml(`.github/workflows/${name}.yml`) as Workflow;
}
function compositeAction(name: string): { runs: { steps: Step[] } } {
  return yaml(`.github/actions/${name}/action.yml`) as {
    runs: { steps: Step[] };
  };
}
function yaml(file: string): unknown {
  const path = new URL(`../../../../${file}`, import.meta.url).pathname;
  // Bun's built-in parser avoids a new YAML dependency in the application.
  return JSON.parse(
    execFileSync(
      "bun",
      [
        "-e",
        "console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))",
        path,
      ],
      { encoding: "utf8" },
    ),
  ) as unknown;
}

void test("releases publish from the exact candidate source and hold no deployment credential", () => {
  const release = workflow("release");
  const nightly = workflow("nightly");
  assert.deepEqual(Object.keys(release.on), ["workflow_dispatch"]);
  assert.equal(release.concurrency?.queue, "max");
  assert.equal(release.concurrency?.["cancel-in-progress"], false);
  assert.equal(nightly.concurrency?.queue, "max");
  assert.equal(release.jobs.verify!.uses, "./.github/workflows/ci.yml");
  assert.equal(release.jobs.verify!.with?.ref, "${{ needs.plan.outputs.sha }}");
  assert.deepEqual(release.jobs.publish!.needs, [
    "plan",
    "verify",
    "build",
    "clients",
  ]);
  for (const flow of [release, nightly]) {
    const source = flow.jobs.publish!.steps!.find(
      (step) => step.with?.path === "source",
    );
    assert.equal(source?.with?.ref, "${{ needs.plan.outputs.sha }}");
    assert.equal(
      flow.jobs.plan!.permissions?.contents ?? flow.permissions.contents,
      "read",
    );
    assert.equal(flow.jobs.publish!.permissions?.contents, "write");
    assert.equal(flow.jobs.publish!.permissions?.packages, "write");
    // Nothing is hosted: no release reaches a server, a database or a secret.
    const text = JSON.stringify(flow);
    for (const forbidden of ["secrets.", "DATABASE_", "DEPLOY_SSH", "ssh "])
      assert.ok(!text.includes(forbidden), forbidden);
  }
  assert.ok(!Object.hasOwn(nightly.on, "pull_request"));
  // The workflows that deployed or migrated a hosted platform are gone.
  for (const name of [
    "deploy-production",
    "deploy-platform",
    "migrate",
    "backfill",
  ])
    assert.throws(() => workflow(name), name);
});

void test("release images are signed and attested before publication, and only the publishing job can sign", () => {
  for (const flow of [workflow("release"), workflow("nightly")]) {
    assert.equal(flow.permissions["id-token"], undefined);
    assert.equal(flow.permissions.attestations, undefined);
    for (const [name, job] of Object.entries(flow.jobs)) {
      const signs = name === "publish" ? "write" : undefined;
      assert.equal(job.permissions?.["id-token"], signs, name);
      assert.equal(job.permissions?.attestations, signs, name);
    }
    const steps = flow.jobs.publish!.steps!;
    const at = (found: (step: Step) => boolean | undefined) => {
      const index = steps.findIndex(found);
      assert.ok(index >= 0, String(found));
      return index;
    };
    const login = at((step) => step.uses?.startsWith("docker/login-action@"));
    const assemble = at((step) => step.id === "assemble");
    const sign = at(
      (step) => step.uses === "./control/.github/actions/sign-images",
    );
    const licenses = at((step) => step.run?.includes("license-report.ts"));
    const publish = at((step) => step.run?.includes("bun run release publish"));
    assert.match(steps[assemble]!.run!, /^bun run release assemble /);
    // Nothing is released before its images are signed: publish reserves
    // the tag and attaches release.env for exactly the signed digests.
    assert.ok(login < sign && assemble < sign && sign < publish);
    assert.equal(
      steps[sign]!.with?.subjects,
      "${{ steps.assemble.outputs.subjects }}",
    );
    assert.equal(
      steps[publish]!.env?.RELEASE_IMAGES,
      "${{ steps.assemble.outputs.images }}",
    );
    // The license report of the exact source, without running its
    // dependencies' install scripts or a source bunfig preload or .env in a
    // job that can sign, and without the job's tokens in the environment a
    // source registry configuration could expand.
    assert.ok(licenses < publish);
    // Every command of the step runs with only PATH and HOME.
    const commands = steps[licenses]!.run!.replaceAll(/\\\n\s+/g, "")
      .trim()
      .split("\n");
    const clean = 'env -i PATH="$PATH" HOME="$HOME" ';
    assert.deepEqual(commands, [
      `${clean}bun install --frozen-lockfile --ignore-scripts`,
      `${clean}bun --config=../control/bunfig.toml --no-env-file ../control/scripts/license-report.ts "$RUNNER_TEMP/licenses"`,
    ]);
    assert.equal(
      (steps[licenses] as { "working-directory"?: string })[
        "working-directory"
      ],
      "source",
    );
    assert.equal(
      steps[publish]!.env?.LICENSE_REPORT_DIRECTORY,
      "${{ runner.temp }}/licenses",
    );
  }
  // Every image index digest gets a keyless cosign signature and a GitHub
  // build provenance attestation, both stored next to the image.
  const action = compositeAction("sign-images").runs.steps;
  const cosign = action.find((step) => step.run?.includes("cosign sign"))!;
  assert.match(cosign.run!, /cosign sign --yes "\$reference"/);
  for (const name of imageNames) {
    assert.match(cosign.run!, new RegExp(`for name in .*\\b${name}\\b`));
    const attest = action.find(
      (step) =>
        step.uses?.startsWith("actions/attest@") &&
        step.with?.["subject-name"] ===
          `\${{ fromJSON(inputs.subjects).${name}.name }}`,
    );
    assert.ok(attest, name);
    assert.equal(
      attest.with?.["subject-digest"],
      `\${{ fromJSON(inputs.subjects).${name}.digest }}`,
    );
    assert.equal(attest.with?.["push-to-registry"], "true");
  }
  for (const step of action)
    if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/, step.uses);
  // BuildKit records an SBOM and full provenance in every image index.
  assert.match(
    readFileSync(
      new URL("../../../../deploy/docker-bake.hcl", import.meta.url),
      "utf8",
    ),
    /attest\s*=\s*\["type=sbom", "type=provenance,mode=max"\]/,
  );
});

void test("every release carries machine and desktop downloads, checked, signed and attested before publication", () => {
  for (const flow of [workflow("release"), workflow("nightly")]) {
    // Built from the candidate's exact source with its version, unprivileged.
    const clients = flow.jobs.clients!;
    assert.equal(clients.uses, "./.github/workflows/release-clients.yml");
    assert.deepEqual(clients.needs, "plan");
    assert.equal(clients.if, flow.jobs.build!.if);
    assert.deepEqual(clients.permissions, { contents: "read" });
    assert.equal(clients.with?.ref, "${{ needs.plan.outputs.sha }}");
    assert.equal(clients.with?.version, "${{ needs.plan.outputs.version }}");
    assert.equal(String(clients.with?.signing), "true");
    const steps = flow.jobs.publish!.steps!;
    const at = (found: (step: Step) => boolean | undefined) => {
      const index = steps.findIndex(found);
      assert.ok(index >= 0, String(found));
      return index;
    };
    const download = at((step) => step.with?.pattern === "clients-*");
    const check = at((step) => step.run?.includes("bun run release clients"));
    const sign = at(
      (step) => step.uses === "./control/.github/actions/sign-clients",
    );
    const publish = at((step) => step.run?.includes("bun run release publish"));
    // Checked by the control checkout's code, signed, then attached.
    assert.ok(download < check && check < sign && sign < publish);
    assert.equal(
      (steps[check] as { "working-directory"?: string })["working-directory"],
      "control",
    );
    assert.equal(steps[sign]!.with?.directory, "${{ runner.temp }}/clients");
    assert.equal(
      steps[publish]!.env?.CLIENT_ASSETS_DIRECTORY,
      "${{ runner.temp }}/clients",
    );
  }
  // The build jobs read the repository and nothing else; signing
  // certificates reach only the desktop packaging step, only when the caller
  // asks for signing, from an environment limited to protected branches.
  const build = workflow("release-clients");
  // CI's unsigned artifacts carry another prefix, so publishing can only find
  // the signed ones.
  const artifacts = "${{ inputs.artifacts || 'clients' }}";
  const inputs = (
    build.on.workflow_call as { inputs: Record<string, { default?: unknown }> }
  ).inputs;
  assert.equal(inputs.artifacts?.default, "clients");
  const unsigned = workflow("ci").jobs.clients!;
  assert.equal(unsigned.uses, "./.github/workflows/release-clients.yml");
  assert.equal(String(unsigned.with?.signing), "false");
  assert.ok(unsigned.with?.artifacts);
  assert.ok(!`${unsigned.with.artifacts}-machine`.startsWith("clients-"));
  assert.deepEqual(Object.keys(build.on).sort(), [
    "workflow_call",
    "workflow_dispatch",
  ]);
  assert.deepEqual(build.permissions, {});
  for (const [name, job] of Object.entries(build.jobs)) {
    assert.deepEqual(job.permissions, { contents: "read" }, name);
    const checkout = job.steps!.find((step) =>
      step.uses?.startsWith("actions/checkout@"),
    )!;
    assert.equal(checkout.with?.ref, "${{ inputs.ref || github.sha }}");
    assert.equal(String(checkout.with?.["persist-credentials"]), "false");
    const setup = job.steps!.find(
      (step) => step.uses === "./.github/actions/setup",
    )!;
    assert.equal(setup.with?.["release-version"], "${{ inputs.version }}");
    assert.equal(setup.with?.["bun-cache"], "false");
    for (const step of job.steps!) {
      if (step.uses?.startsWith("actions/upload-artifact@"))
        assert.ok(step.with!.name!.startsWith(`${artifacts}-`), name);
      for (const [variable, value] of Object.entries(step.env ?? {}))
        if (value.includes("secrets."))
          assert.equal(
            value,
            `\${{ inputs.signing && secrets.${variable} || '' }}`,
            variable,
          );
    }
  }
  // Every installer also goes out under its version-free contract name
  // (releases/latest/download/<name>, which lictory.com/download links to),
  // and the whole set is checked as the publishing job checks it.
  const collect = build.jobs
    .desktop!.steps!.find((step) => step.name === "Collect the downloads")!
    .run!.replaceAll("${VERSION}", "$VERSION");
  for (const [name, versioned] of Object.entries(latestDesktopInstallers))
    assert.ok(
      collect.includes(`latest "${versioned("$VERSION")}" ${name}\n`),
      name,
    );
  const check = build.jobs.check!;
  assert.deepEqual(check.needs, ["machine", "desktop"]);
  assert.ok(
    check.steps!.some(
      (step) =>
        step.uses?.startsWith("actions/download-artifact@") &&
        step.with?.pattern === `${artifacts}-*`,
    ),
  );
  assert.ok(
    check.steps!.some((step) =>
      step.run?.startsWith("bun scripts/check-client-downloads.ts "),
    ),
  );
  assert.equal(build.jobs.machine!.environment, undefined);
  assert.equal(
    build.jobs.desktop!.environment,
    "${{ inputs.signing && 'desktop-signing' || '' }}",
  );
  assert.ok(
    !JSON.stringify(build.jobs.machine).includes("secrets."),
    "the machine job holds no secret",
  );
  const sign = compositeAction("sign-clients").runs.steps;
  assert.match(
    sign.find((step) => step.run?.includes("cosign"))!.run!,
    /cosign sign-blob --yes \\\n\s+--bundle "\$DIRECTORY\/SHA256SUMS\.sigstore\.json" \\\n\s+"\$DIRECTORY\/SHA256SUMS"/,
  );
  const attest = sign.find((step) => step.uses?.startsWith("actions/attest@"))!;
  assert.equal(
    attest.with?.["subject-checksums"],
    "${{ inputs.directory }}/SHA256SUMS",
  );
});

void test("nightlies are scheduled, fully verified before publication and built for both architectures", () => {
  const ci = workflow("ci");
  const nightly = workflow("nightly");
  const production = workflow("release");
  assert.deepEqual(Object.keys(ci.on).sort(), [
    "pull_request",
    "workflow_call",
    "workflow_dispatch",
  ]);
  assert.deepEqual(Object.keys(nightly.on).sort(), [
    "push",
    "repository_dispatch",
    "schedule",
    "workflow_dispatch",
  ]);
  // Every way a nightly starts is accepted as its provenance when it is
  // published and later promoted.
  for (const event of Object.keys(nightly.on))
    assert.ok(nightlyEvents.includes(event), event);
  // main gets one candidate a day; maintenance branches release every fix.
  assert.deepEqual(nightly.on.push, { branches: ["release/*"] });
  // Nothing is published unless every browser workflow passed on the exact
  // candidate source with its embedded version.
  const verify = nightly.jobs.verify!;
  assert.equal(verify.uses, "./.github/workflows/ci.yml");
  assert.equal(verify.with?.ref, "${{ needs.plan.outputs.sha }}");
  assert.equal(
    verify.with?.release_version,
    "${{ needs.plan.outputs.version }}",
  );
  assert.equal(verify.with?.suite, "full");
  assert.deepEqual(nightly.jobs.publish!.needs, [
    "plan",
    "verify",
    "build",
    "clients",
  ]);
  // The published candidate runs the laptop trial; its failure fails the
  // run, which keeps the nightly from being promoted.
  const trial = nightly.jobs.trial!;
  assert.deepEqual(trial.needs, ["plan", "publish"]);
  assert.equal(
    trial.if,
    "${{ !cancelled() && needs.publish.result == 'success' }}",
  );
  assert.deepEqual(trial.permissions, { contents: "read" });
  // Default-branch context: only the workflow's own commit runs, and no cached
  // Bun binary is restored (CodeQL cache poisoning).
  const checkout = trial.steps!.find((step) =>
    step.uses?.startsWith("actions/checkout@"),
  )!;
  assert.equal(checkout.with?.ref, undefined);
  assert.equal(
    trial.steps!.find((step) => step.uses === "./.github/actions/setup")!
      .with?.["bun-cache"],
    "false",
  );
  assert.ok(
    trial.steps!.some(
      (step) =>
        step.uses === "./.github/actions/trial" &&
        step.with?.version === "${{ needs.plan.outputs.version }}",
    ),
  );
  // Days without merges publish nothing.
  for (const job of ["verify", "build", "clients"])
    assert.equal(
      nightly.jobs[job]!.if,
      "needs.plan.outputs.due == 'true'",
      job,
    );
  for (const flow of [nightly, production]) {
    const matrix = (
      flow.jobs.build as { strategy?: { matrix?: { include?: unknown[] } } }
    ).strategy?.matrix?.include as { architecture: string }[];
    assert.deepEqual(
      matrix.map((entry) => entry.architecture),
      ["amd64", "arm64"],
    );
  }
  assert.equal(
    production.jobs.verify!.with?.release_version,
    "${{ needs.plan.outputs.version }}",
  );
});

void test("only release managers can release or deploy a website", () => {
  const release = workflow("release");
  const check = {
    uses: "./.github/actions/release-manager",
    with: {
      managers: "${{ vars.RELEASE_MANAGERS || github.repository_owner }}",
    },
  };
  assert.deepEqual(
    release.jobs.authorize!.steps!.find((step) => step.uses === check.uses),
    check,
  );
  assert.equal(release.jobs.plan!.needs, "authorize");
  // Every other job waits for the gate, directly or through its needs.
  const needs = (name: string): string[] => {
    const direct = release.jobs[name]!.needs ?? [];
    const list = typeof direct === "string" ? [direct] : direct;
    return [...list, ...list.flatMap(needs)];
  };
  for (const name of Object.keys(release.jobs))
    if (name !== "authorize")
      assert.ok(needs(name).includes("authorize"), name);
  // Run alone or from Release, a website deployment checks too, before its
  // Cloudflare token can be used.
  for (const name of ["deploy-marketing", "deploy-docs"]) {
    const steps = workflow(name).jobs.deploy!.steps!;
    const gate = steps.findIndex((step) => step.uses === check.uses);
    const token = steps.findIndex((step) =>
      JSON.stringify(step).includes("secrets."),
    );
    assert.ok(gate >= 0 && gate < token, name);
  }
  // The person who clicked (also on a re-run), on main.
  const script = JSON.stringify(compositeAction("release-manager"));
  assert.match(script, /github\.triggering_actor/);
  assert.match(script, /refs\/heads\/main/);
});

void test("nightly pruning never runs on forks, queues with nightlies and deletes only when asked", () => {
  const prune = workflow("prune-nightlies");
  assert.deepEqual(Object.keys(prune.on).sort(), [
    "schedule",
    "workflow_dispatch",
  ]);
  const dryRun = (
    prune.on.workflow_dispatch as {
      inputs: Record<string, { type: string; default: boolean }>;
    }
  ).inputs.dry_run!;
  assert.deepEqual([dryRun.type, dryRun.default], ["boolean", true]);
  assert.deepEqual(prune.permissions, {});
  // The same queue as nightly publication, never cancelled.
  assert.equal(
    (prune.concurrency as { group?: string }).group,
    (workflow("nightly").concurrency as { group?: string }).group,
  );
  assert.equal(prune.concurrency?.["cancel-in-progress"], false);
  const job = prune.jobs.prune!;
  assert.equal(job.if, "github.repository == 'chricarp/lictory'");
  assert.deepEqual(job.permissions, {
    contents: "write",
    deployments: "read",
  });
  // Schedules prune; a manual run previews unless a release manager unchecks it.
  assert.equal(
    job.env?.DRY_RUN,
    "${{ github.event_name == 'workflow_dispatch' && inputs.dry_run }}",
  );
  const steps = job.steps!;
  const gate = steps.findIndex(
    (step) => step.uses === "./.github/actions/release-manager",
  );
  const run = steps.findIndex((step) =>
    step.run?.includes("scripts/prune-nightlies.ts"),
  );
  assert.ok(gate >= 0 && gate < run);
  assert.equal(
    (steps[gate] as { if?: string }).if,
    "github.event_name == 'workflow_dispatch' && !inputs.dry_run",
  );
  // Only the pruning step holds the token.
  assert.deepEqual(
    steps.flatMap((step, index) =>
      JSON.stringify(step).includes("github.token") ? [index] : [],
    ),
    [run],
  );
});

void test("PR title enforcement never checks out or runs untrusted PR code", () => {
  const title = workflow("pr-title");
  assert.ok(Object.hasOwn(title.on, "pull_request"));
  assert.ok(!Object.hasOwn(title.on, "pull_request_target"));
  const steps = title.jobs.title!.steps!;
  assert.ok(steps.every((step) => !step.uses?.includes("checkout")));
  assert.match(
    steps[0]!.uses!,
    /^amannn\/action-semantic-pull-request@[a-f0-9]{40}$/,
  );
  assert.equal(title.permissions.contents, "read");
  assert.equal(title.permissions["pull-requests"], "read");
});

void test("websites deploy only from Release or a release manager, with the token in one step", () => {
  for (const name of ["deploy-marketing", "deploy-docs"]) {
    const flow = workflow(name);
    assert.deepEqual(
      Object.keys(flow.on).sort(),
      ["workflow_call", "workflow_dispatch"],
      name,
    );
    assert.deepEqual(flow.permissions, { contents: "read" });
    assert.equal(flow.concurrency?.["cancel-in-progress"], false);
    const jobs = Object.values(flow.jobs);
    assert.equal(jobs.length, 1, name);
    const job = jobs[0]!;
    assert.equal(job.if, "github.repository == 'chricarp/lictory'");
    assert.equal(
      typeof job.environment === "object" ? job.environment.name : null,
      "websites",
    );
    assert.deepEqual(job.permissions, {
      contents: "read",
      deployments: "write",
    });
    assert.ok(!JSON.stringify(job.env ?? {}).includes("secrets."), name);
    const withSecrets = job.steps!.filter((step) =>
      JSON.stringify(step).includes("secrets."),
    );
    assert.equal(withSecrets.length, 1, name);
    assert.deepEqual(
      Object.keys(withSecrets[0]!.env!)
        .filter((key) => key.startsWith("CLOUDFLARE_"))
        .sort(),
      ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
    );
    // Deploy, then journal the deployed commit for the next Release.
    assert.equal(withSecrets[0], job.steps!.at(-2));
    assert.match(job.steps!.at(-1)!.run!, /-site/);
    for (const step of job.steps!)
      if (step.uses?.startsWith("actions/checkout@"))
        assert.equal(String(step.with?.["persist-credentials"]), "false");
  }
  // Release deploys a website only when the platform release succeeded or
  // was not needed.
  const release = workflow("release");
  for (const [job, file] of [
    ["marketing", "deploy-marketing"],
    ["docs", "deploy-docs"],
  ] as const) {
    assert.equal(release.jobs[job]!.uses, `./.github/workflows/${file}.yml`);
    // Environment-scoped secrets resolve empty in a called workflow unless
    // the caller passes them; inherit keeps Release from naming any.
    assert.equal(release.jobs[job]!.secrets, "inherit", job);
    assert.match(
      release.jobs[job]!.if!,
      /needs\.plan\.outputs\.platform != 'true' \|\| needs\.publish\.result == 'success'/,
    );
  }
  // Nothing serves the platform any more.
  assert.ok(
    !existsSync(
      new URL("../../../../apps/platform/wrangler.jsonc", import.meta.url),
    ),
  );
});

void test("third-party actions are pinned to commits", async () => {
  // Every workflow, including ones added later.
  const names = (
    await readdir(new URL("../../../../.github/workflows/", import.meta.url))
  )
    .filter((file) => file.endsWith(".yml"))
    .map((file) => file.slice(0, -4));
  assert.ok(names.includes("nightly") && names.includes("ci"));
  for (const name of names)
    for (const job of Object.values(workflow(name).jobs))
      for (const step of job.steps ?? [])
        if (step.uses && !step.uses.startsWith("./"))
          assert.match(step.uses, /@[a-f0-9]{40}$/, `${name}: ${step.uses}`);
  for (const name of [
    "setup",
    "services",
    "release-manager",
    "sign-images",
    "sign-clients",
  ])
    for (const step of compositeAction(name).runs.steps)
      if (step.uses)
        assert.match(step.uses, /@[a-f0-9]{40}$/, `${name}: ${step.uses}`);
});

void test("base images are pinned by digest", async () => {
  const root = new URL("../../../../", import.meta.url);
  const references: string[] = [];
  const dockerfile = await readFile(new URL("Dockerfile", root), "utf8");
  for (const [, image] of dockerfile.matchAll(
    /^FROM\s+(?:--platform=\S+\s+)?(\S+)/gm,
  ))
    references.push(image!);
  for (const file of [
    "compose.yaml",
    "deploy/compose.production.yaml",
    "deploy/compose.restore-drill.yaml",
  ]) {
    const compose = await readFile(new URL(file, root), "utf8");
    for (const [, image] of compose.matchAll(/^\s+image:\s*(\S+)/gm))
      references.push(image!);
  }
  // Exempt: earlier stages, release images (deployed by digest) and the
  // previous proxy image chosen by release automation.
  const stages = new Set(
    [...dockerfile.matchAll(/\sAS\s+(\S+)$/gm)].map(([, stage]) => stage!),
  );
  const external = references.filter(
    (image) => !stages.has(image) && !/^\$\{[A-Z_]+(:\?)?\}$/.test(image),
  );
  assert.ok(external.length >= 8);
  for (const image of external)
    assert.match(
      image,
      /^(\$\{[A-Z_]+:-)?[\w./-]+:[\w.-]+@sha256:[a-f0-9]{64}\}?$/,
      image,
    );
});

void test("the workspace's page comes from the engine that machines run", async () => {
  const dockerfile = await readFile(
    new URL("../../../../Dockerfile", import.meta.url),
    "utf8",
  );
  assert.equal(/^ARG ENGINE_IMAGE=(.*)$/m.exec(dockerfile)?.[1], ENGINE_IMAGE);
});

void test("pull requests get layered checks behind one required Verify gate", () => {
  const ci = workflow("ci");
  const jobs = ci.jobs;
  assert.deepEqual(Object.keys(jobs), [
    "changes",
    "static",
    "domain",
    "browser",
    "trial",
    "clients",
    "verify",
  ]);
  const runs = (job: string) =>
    jobs[job]!.steps!.flatMap((step) => (step.run ? [step.run] : []));
  // The static jobs together run everything `bun run check` runs: types, the
  // remaining checks and lint over paths that cover the whole repository.
  const scripts = (
    JSON.parse(
      readFileSync(
        new URL("../../../../package.json", import.meta.url),
        "utf8",
      ),
    ) as { scripts: Record<string, string> }
  ).scripts;
  assert.equal(scripts.check, "bun scripts/check.ts");
  const check = readFileSync(
    new URL("../../../../scripts/check.ts", import.meta.url),
    "utf8",
  );
  for (const command of [
    '["bun", "scripts/check-toolchain.ts"]',
    '["bun", "run", "typecheck"]',
    '["bun", "run", "lint"]',
    '["bun", "run", "check:rest"]',
  ])
    assert.ok(check.includes(command), `bun run check runs ${command}`);
  for (const run of [
    "bun scripts/check-toolchain.ts",
    "bun run typecheck",
    "bun run check:rest",
    "bun run db:check",
  ])
    assert.ok(runs("static").includes(run), run);
  const groups = (
    jobs.static as {
      strategy?: {
        matrix?: { check?: { group: string; paths?: string }[] };
      };
    }
  ).strategy!.matrix!.check!;
  const lint = groups.filter((group) => group.group === "lint");
  // A group lints one directory without what a group inside it lints; the
  // last one is everything the others do not lint.
  const roots = lint.flatMap((group) => {
    const root = group.paths!.split(" ")[0]!;
    return root === "." ? [] : [root];
  });
  const without = (root: string, inside: string[]) =>
    [root, ...inside.map((path) => `--ignore-pattern ${path}/**`)].join(" ");
  const inside = (path: string, root: string) => path.startsWith(`${root}/`);
  assert.deepEqual(
    lint.map((group) => group.paths),
    [
      ...roots.map((root) =>
        without(
          root,
          roots.filter((path) => inside(path, root)),
        ),
      ),
      without(
        ".",
        roots.filter((path) => !roots.some((root) => inside(path, root))),
      ),
    ],
    "together the lint groups lint every file once",
  );
  assert.ok(runs("static").some((run) => run.includes("eslint $LINT_PATHS")));
  // Every domain test file runs, in parallel; browser shards split the suite.
  assert.ok(runs("domain").includes("bun run db:migrate"));
  assert.ok(
    runs("domain").some((run) => /^bun test --parallel\b.* src$/.test(run)),
  );
  assert.ok(!runs("domain").some((run) => run.includes("--shard")));
  assert.ok(runs("browser").some((run) => run.includes("--grep @smoke")));
  // Static checks are never skipped, not even on a draft; the gate waits for
  // every job and accepts only success or a deliberate skip.
  assert.equal(jobs.changes!.if, undefined);
  assert.equal(jobs.static!.if, undefined);
  assert.ok(
    (ci.on.pull_request as { types: string[] }).types.includes(
      "ready_for_review",
    ),
    "marking a draft ready starts the tiers it deferred",
  );
  assert.equal(
    jobs.changes!.outputs?.draft,
    "${{ steps.state.outputs.draft == 'true' }}",
  );
  // Every tier beyond the static checks waits for ready for review.
  for (const job of Object.keys(jobs).filter(
    (job) => !["changes", "static", "verify"].includes(job),
  ))
    assert.match(
      jobs[job]!.if ?? "",
      / && needs\.changes\.outputs\.draft != 'true'$/,
      job,
    );
  assert.deepEqual(jobs.verify!.needs, [
    "changes",
    "static",
    "domain",
    "browser",
    "trial",
    "clients",
  ]);
  assert.equal(jobs.verify!.if, "always()");
  assert.equal(
    jobs.verify!.name,
    "Verify",
    "branch protection requires the Verify check",
  );
  // Release candidates embed their version in every job that builds.
  for (const job of ["static", "domain", "browser"])
    assert.ok(
      jobs[job]!.steps!.some(
        (step) =>
          step.uses === "./.github/actions/setup" &&
          step.with?.["release-version"] === "${{ inputs.release_version }}",
      ),
      job,
    );
  assert.match(
    JSON.stringify(compositeAction("setup")),
    /inject-release-version/,
  );
  // Pull requests build every client download exactly as releases do (the
  // same reusable workflow, on macOS, Windows and Linux), unsigned and
  // without secrets, with a version the injection accepts.
  const clients = jobs.clients!;
  assert.equal(clients.uses, "./.github/workflows/release-clients.yml");
  assert.deepEqual(clients.permissions, { contents: "read" });
  assert.equal(clients.secrets, undefined);
  assert.equal(clients.with?.ref, "${{ inputs.ref || github.sha }}");
  assert.equal(String(clients.with?.signing), "false");
  const ciVersion = /^\$\{\{ inputs\.release_version \|\| '([^']+)' \}\}$/.exec(
    clients.with?.version ?? "",
  )?.[1];
  assert.ok(ciVersion, `CI builds clients with ${clients.with?.version}`);
  assertBuildVersion(ciVersion);
  // CI never holds credentials beyond its read-only token.
  assert.ok(!JSON.stringify(ci).includes("secrets."));
  assert.equal(ci.permissions.contents, "read");
});

void test("a run reads whether the pull request is a draft when it starts, not from its event", (t) => {
  const changes = workflow("ci").jobs.changes!;
  const step = changes.steps!.find((step) => step.id === "state")!;
  assert.equal(step.if, "github.event_name == 'pull_request'");
  assert.equal(step.env!.EVENT_DRAFT, "${{ github.event.pull_request.draft }}");
  // gh answers what GitHub says now, or fails.
  const bin = mkdtempSync(join(tmpdir(), "ci-draft-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(
    join(bin, "gh"),
    '#!/bin/sh\n[ -n "$FAKE_DRAFT" ] || exit 1\nprintf "%s\\n" "$FAKE_DRAFT"\n',
    { mode: 0o755 },
  );
  const state = (now: string, event: string) => {
    const output = join(bin, "output");
    writeFileSync(output, "");
    execFileSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!],
      {
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: "chricarp/lictory",
          PR: "370",
          EVENT_DRAFT: event,
          FAKE_DRAFT: now,
        },
        encoding: "utf8",
      },
    );
    return readFileSync(output, "utf8").trim();
  };
  // Pushed as a draft, marked ready before the run started: the tiers run.
  assert.equal(state("false", "true"), "draft=false");
  assert.equal(state("true", "false"), "draft=true");
  // When GitHub cannot answer, the event decides, as before.
  assert.equal(state("", "true"), "draft=true");
  assert.equal(state("", "false"), "draft=false");
  assert.equal(state("null", "true"), "draft=true");
});

void test("CI leaves the client packages and the laptop trial to the release that calls it", (t) => {
  const step = workflow("ci").jobs.changes!.steps!.find(
    (step) => step.id === "detect",
  )!;
  assert.equal(step.env!.RELEASE_VERSION, "${{ inputs.release_version }}");
  // CI's skipped jobs never decide whether to publish: publishing names every
  // result it needs.
  for (const flow of ["nightly", "release"] as const) {
    const publish = workflow(flow).jobs.publish!;
    assert.match(publish.if!, /^!cancelled\(\) && /);
    for (const job of publish.needs!)
      assert.ok(publish.if!.includes(`needs.${job}.result == 'success'`), job);
  }
  const directory = mkdtempSync(join(tmpdir(), "ci-detect-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  // A called workflow sees its caller's event, never "workflow_call".
  const detect = (event: string, version: string) => {
    const output = join(directory, "output");
    writeFileSync(output, "");
    execFileSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!],
      {
        env: {
          PATH: process.env.PATH,
          GITHUB_OUTPUT: output,
          EVENT: event,
          RELEASE_VERSION: version,
        },
      },
    );
    return readFileSync(output, "utf8").trim().split("\n");
  };
  const every = ["unit=true", "e2e=true", "audit=true", "docs=true"];
  assert.deepEqual(detect("schedule", "1.2.3-nightly.20260101.1"), [
    ...every,
    "trial=false",
    "clients=false",
  ]);
  // Run by hand on a branch, CI builds and tries everything itself.
  assert.deepEqual(detect("workflow_dispatch", ""), [
    ...every,
    "trial=true",
    "clients=true",
  ]);
});

void test("Verify never reports success for a draft whose selected tiers did not run", () => {
  const verify = workflow("ci").jobs.verify!;
  const step = verify.steps!.find((step) => step.run)!;
  // Runs the gate's script as Actions does (bash -eo pipefail).
  const gate = (
    results: string,
    selection: {
      draft: boolean;
      unit: boolean;
      e2e: boolean;
      trial?: boolean;
      clients?: boolean;
    },
  ) => {
    try {
      const output = execFileSync(
        "bash",
        ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!],
        {
          env: {
            PATH: process.env.PATH,
            GITHUB_STEP_SUMMARY: "/dev/null",
            RESULTS: results,
            DRAFT: String(selection.draft),
            UNIT: String(selection.unit),
            E2E: String(selection.e2e),
            TRIAL: String(selection.trial ?? false),
            CLIENTS: String(selection.clients ?? false),
          },
          encoding: "utf8",
        },
      );
      return { passed: true, output };
    } catch (error) {
      return { passed: false, output: (error as { stdout: string }).stdout };
    }
  };
  for (const variable of ["DRAFT", "UNIT", "E2E", "TRIAL", "CLIENTS"])
    assert.match(step.env![variable]!, /^\$\{\{ needs\.changes\.outputs\./);
  const staticOnly = "success success skipped skipped skipped";

  // A ready pull request: skips chosen by the changed paths are fine.
  assert.ok(gate(staticOnly, { draft: false, unit: false, e2e: false }).passed);
  assert.ok(
    gate("success success success success success", {
      draft: false,
      unit: true,
      e2e: true,
    }).passed,
  );
  assert.ok(
    !gate("success failure success success skipped", {
      draft: false,
      unit: true,
      e2e: true,
    }).passed,
  );
  // A draft that needs nothing beyond the static checks has run everything.
  assert.ok(gate(staticOnly, { draft: true, unit: false, e2e: false }).passed);
  // A draft whose tiers were deferred fails and says which ones and why.
  const deferred = gate(staticOnly, { draft: true, unit: true, e2e: true });
  assert.ok(!deferred.passed);
  assert.match(
    deferred.output,
    /::error .*Draft: domain tests and browser smoke workflows have not run\. They run when the pull request is marked ready for review/,
  );
  const browserOnly = gate(staticOnly, { draft: true, unit: false, e2e: true });
  assert.ok(!browserOnly.passed);
  assert.match(browserOnly.output, /Draft: browser smoke workflows have not/);
  // The laptop trial waits for ready for review like the other tiers.
  const trialOnly = gate(staticOnly, {
    draft: true,
    unit: false,
    e2e: false,
    trial: true,
  });
  assert.ok(!trialOnly.passed);
  assert.match(trialOnly.output, /Draft: the laptop trial has not run/);
  const clientsOnly = gate(staticOnly, {
    draft: true,
    unit: true,
    e2e: false,
    clients: true,
  });
  assert.ok(!clientsOnly.passed);
  assert.match(
    clientsOnly.output,
    /Draft: domain tests and machine and desktop packages have not run/,
  );
  // A failed static check on a draft still fails.
  assert.ok(
    !gate("success failure skipped skipped skipped", {
      draft: true,
      unit: false,
      e2e: false,
    }).passed,
  );
});

void test("pull request suite selection fails open", () => {
  const select = (...paths: string[]) =>
    Object.fromEntries(
      execFileSync("bash", [".github/scripts/ci-changes.sh"], {
        cwd: new URL("../../../../", import.meta.url).pathname,
        input: paths.join("\n"),
        encoding: "utf8",
      })
        .trim()
        .split("\n")
        .map((line) => line.split("=")),
    ) as Record<string, string>;
  const none = {
    unit: "false",
    e2e: "false",
    audit: "false",
    docs: "false",
    trial: "false",
    clients: "false",
  };
  assert.deepEqual(select("README.md", "docs/operations/releases.md"), none);
  // Documentation pages need their site built, not the application suites.
  assert.deepEqual(select("apps/docs/content/docs/index.mdx"), {
    ...none,
    docs: "true",
  });
  assert.deepEqual(select("deploy/deploy.sh"), { ...none, unit: "true" });
  for (const path of [
    "apps/platform/src/main.tsx",
    "apps/marketing/src/content/guide.md",
    "packages/core/src/domain/approval.ts",
    "tests/platform/sync.spec.ts",
    "drizzle/0042_change.sql",
    ".github/workflows/ci.yml",
    "an/unknown/path",
  ])
    assert.deepEqual(
      select("README.md", path),
      { ...none, unit: "true", e2e: "true" },
      path,
    );
  assert.equal(select("bun.lock").audit, "true");
  assert.equal(select("packages/ui/src/theme.css").docs, "true");
  // The laptop trial runs when what it consists of changes; the release's
  // compose file reaches it through the nightly candidate instead.
  assert.deepEqual(select("deploy/try.sh"), {
    ...none,
    unit: "true",
    trial: "true",
  });
  assert.equal(select("tests/try/trial.spec.ts").trial, "true");
  assert.equal(select(".github/actions/trial/action.yml").trial, "true");
  assert.equal(select("deploy/compose.production.yaml").trial, "false");
  // The desktop shell needs its unit tests and package, not the browser
  // workflows; the machine has its own integration drills.
  assert.deepEqual(select("apps/desktop/src/main/index.ts"), {
    ...none,
    unit: "true",
    clients: "true",
  });
  assert.deepEqual(select("apps/machine/install.sh"), {
    ...none,
    unit: "true",
    e2e: "true",
    clients: "true",
  });
  assert.deepEqual(select(".github/workflows/release-clients.yml"), {
    ...none,
    unit: "true",
    clients: "true",
  });
  // So does the contract the build is checked against.
  for (const path of [
    "packages/core/src/release/clients.ts",
    "packages/core/src/release/downloads.ts",
    "scripts/check-client-downloads.ts",
  ])
    assert.equal(select(path).clients, "true", path);
});

void test("the released version display is preserved", async () => {
  // The SPA account menu and the website show the release version.
  const root = new URL("../../../../", import.meta.url);
  const dockerfile = await readFile(new URL("Dockerfile", root), "utf8");
  const bake = await readFile(new URL("deploy/docker-bake.hcl", root), "utf8");
  assert.match(bake, /APP_VERSION\s*=\s*VERSION/);
  assert.match(dockerfile, /VITE_APP_VERSION=\$APP_VERSION/);
  assert.match(dockerfile, /NEXT_PUBLIC_APP_VERSION=\$APP_VERSION/);
  // The platform bundle reads its origins and analytics at runtime.
  assert.doesNotMatch(dockerfile, /VITE_SITE_URL|VITE_POSTHOG/);
});
