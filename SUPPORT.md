# Getting help

Start with the [README](README.md), [documentation](https://docs.lictory.com)
and [development runbook](docs/operations/development.md). For a self-hosted
installation, see the
[self-hosting guide](https://docs.lictory.com/self-hosting) and
[troubleshooting](https://docs.lictory.com/self-hosting/troubleshooting).

Search [existing issues](https://github.com/chricarp/lictory/issues) first.
Use the bug form for a reproducible defect, the proposal form for intentional
behavior changes, or the help form for setup and usage questions. Include the
commit or release, installation method, relevant redacted output and what you
already tried. Never include customer content, credentials or database dumps.
Open-ended questions and early ideas can start in
[Discussions](https://github.com/chricarp/lictory/discussions) instead.

On a self-hosted server, run `lictory doctor` first: it names most problems
and how to fix them. `sudo lictory support-bundle` writes one archive with
versions, status, doctor, masked settings and recent logs, with secrets,
email addresses and tokens removed. Logs can still contain your
organization's content, so read it and paste only the relevant lines.

Community support is best effort, with no response-time guarantee. Security
reports belong in [the security channel](.github/SECURITY.md). Conduct concerns
follow [the code of conduct](CODE_OF_CONDUCT.md).
