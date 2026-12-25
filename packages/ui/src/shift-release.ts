import { shift } from "./shift";

// The files of Lictory Shift's newest stable release and the commands that
// use them, for lictory.com/shift/download and the documentation. Shift's own
// release workflow (.github/workflows/shift-release.yml there) publishes them
// under these version-free names, so nothing here names a version.

const latest = `${shift.repositoryUrl}/releases/latest`;
const download = `${latest}/download`;
const repository = new URL(shift.repositoryUrl).pathname.slice(1);

export const shiftReleaseUrl = latest;

const file = (name: string, label: string, detail: string) => ({
  file: name,
  label,
  detail,
  href: `${download}/${name}`,
});

export const shiftFiles = {
  installation: [
    file(
      "lictory-shift.tar.gz",
      "Installation for a Linux server",
      "The setup, update and backup scripts. The setup downloads the images, x64 or arm64.",
    ),
    file("try.sh", "Trial", "The script behind the one-line trial."),
  ],
  proof: [
    file("SHA256SUMS", "Checksums", "SHA-256 of the two files above."),
    file(
      "attestation.json",
      "Attestation",
      "Signed proof that Shift’s release workflow built the files.",
    ),
    file(
      "lictory-shift.spdx.json",
      "Contents of the hub’s image",
      "The packages in the x64 image, as SPDX.",
    ),
    file(
      "lictory-shift-engine.spdx.json",
      "Contents of the image jobs run in",
      "The packages in the x64 image, as SPDX.",
    ),
  ],
} as const;

const verify = (name: string) =>
  `gh attestation verify ${name} --bundle attestation.json \\
  --repo ${repository} \\
  --signer-workflow ${repository}/.github/workflows/shift-release.yml`;

/** Shell commands, to copy as they are. */
export const shiftCommands = {
  try: `curl -fsSL ${download}/try.sh | sh`,
  "try-remove": `curl -fsSL ${download}/try.sh | sh -s -- --remove`,
  install: `from=${download}
curl -fsSL --fail-early --remote-name-all "$from/lictory-shift.tar.gz" "$from/attestation.json" &&
${verify("lictory-shift.tar.gz")} &&
  sudo tar xzf lictory-shift.tar.gz -C /opt &&
  cd /opt/lictory-shift &&
  sudo sh setup.sh https://shift.example.com --proxy`,
  checksums: "sha256sum --check --ignore-missing SHA256SUMS",
  verify: verify("try.sh"),
} as const;

export type ShiftCommandName = keyof typeof shiftCommands;
