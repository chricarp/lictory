# Install an approved plan

Use [the playbook](adopt.md) for trial and server commands. The server CLI runs on the target Linux host. It cannot install a remote host from a laptop. Review any downloaded script before execution. Keep trial output private, including on failure.

1. Check `uname -sm`, `docker version`, `docker compose version`, `free -h` and `df -h`. Confirm the target hostname, available ports, DNS and off-host backup destination with the operator.
2. If `command -v lictory` succeeds, inspect `sudo lictory version --json` first. Use `--env production` only if that is the intended environment. Never reconfigure a discovered installation without authorization.
3. Bootstrap only when needed. Run `sudo lictory install --help`. For supported releases use `sudo lictory install --plan --json` with the intended inputs. Resolve missing values and host failures. A preview cannot verify remote services, certificates, release availability or account creation.
4. Use the approved settings with `sudo lictory install --yes`. The [CLI reference](https://docs.lictory.com/self-hosting/commands.md) lists flags and secret variable names. Supply secrets to the privileged process, since sudo may drop inherited variables. Do not preserve the whole environment.
5. Check `sudo lictory admin status --json`. If needed, a person runs `sudo lictory admin setup` privately. Verify the [sign-in policy](https://docs.lictory.com/self-hosting/configuration.md) before invitations.
6. For an installation model, choose an ID from `sudo lictory ai providers`. For example, with an approved Anthropic model in MODEL_ID and LICTORY_AI_API_KEY injected privately, run `sudo lictory ai setup --yes --provider anthropic --model "$MODEL_ID" --dictation none`. Live checks may cost money.
7. Run the [operating checks](operate.md), then [connect](connect.md). Report unfinished steps even if the installer exits successfully.

## Settings for common cases

Add only the approved options to the preview and installation. Substitute the actual addresses.

- Same-host proxy terminating TLS: `--tls proxy --host lictory.example.com --public-url https://lictory.example.com --bind 127.0.0.1 --http-port 8080`. Set `--trusted-proxies` to the source addresses the gateway sees. Preserve WebSockets and streaming.
- Private ACME: `--tls internal --host lictory.example.com --acme-ca https://ca.example.com/acme/acme/directory --acme-email ops@example.com`. Omitting the directory uses the gateway's own CA. Verify trust from every client and machine.
- Okta: register `https://lictory.example.com/api/auth/callback/oidc`, then use `--oidc yes --oidc-issuer https://example.okta.com --oidc-client-id "$CLIENT_ID"` with LICTORY_OIDC_CLIENT_SECRET.
- External PostgreSQL: `--database external --database-host db.example.com --database-sslmode verify-full`. Supply LICTORY_DATABASE_ADMIN_URL privately for initial roles. Verify with `sudo lictory database check --json`. Changing database type requires a data migration.
