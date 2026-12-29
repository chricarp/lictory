# Operate a Lictory server

Select the intended environment with `--env` on each applicable command. Use the [CLI reference](https://docs.lictory.com/self-hosting/commands.md) and installed help. Never send raw logs, settings or support archives to chat.

## Diagnose first

```sh
sudo lictory version --json
sudo lictory status --json
sudo lictory doctor --json
sudo lictory admin status --json
sudo lictory ai status --json
sudo lictory upgrade --check --json
```

Check the public origin's `/readyz`, service states and `healthy`. Read each doctor warning and failure. If an installation model is configured and a live request is authorized, run `sudo lictory ai check --json`.

| You see            | Do this                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DNS or TLS failure | Check A and AAAA records, the certificate chain and [proxy forwarding](https://docs.lictory.com/self-hosting/reverse-proxy.md). Keep verification enabled.                           |
| A service fails    | Inspect `sudo lictory logs api --since 30m --tail 100` privately, substituting the failing service. Check disk and `sudo lictory database check --json`.                             |
| Deployment failed  | Check the active version first. Inspect the installer log path and [diagnostics](https://docs.lictory.com/self-hosting/troubleshooting.md). Confirm partial changes before retrying. |
| No administrator   | Have a person complete `sudo lictory admin setup`.                                                                                                                                   |

## Protect the data

With approval, for bundled PostgreSQL use the operator's private identity file path, never its contents.

```sh
sudo lictory backup
sudo lictory backup list --json
sudo lictory restore /secure/identity.txt latest --drill
```

Confirm off-host storage, scheduled backups, a successful drill, separate custody of settings and the recovery key, and independent attachment backups. External PostgreSQL uses provider backups and recovery. Follow the [restore procedure](https://docs.lictory.com/self-hosting/backups.md). A live restore replaces the database. Require explicit authorization for the target, downtime and exact recovery point before running `sudo lictory restore /secure/identity.txt "$BACKUP_KEY"` with a person present.

## Upgrade

Review the [upgrade procedure](https://docs.lictory.com/self-hosting/upgrades.md), release notes, backup and maintenance window. After approval run `sudo lictory upgrade "$VERSION"`. Verify the active release, health and sign-in afterwards. For an approved rollback use `sudo lictory rollback`. This switches images and leaves migrations applied.

## Exit codes

0 means the command succeeded. Check health separately. 1 means failure. 3 means an administrator already exists. 10 from upgrade check means an update exists. 64 means bad or incomplete input. 65 protects settings. 75 means a deployment or settings lock is busy. 130 means interrupted. Inspect actual state before repeating any write.
