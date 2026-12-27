#!/bin/sh
# Served by Lictory. Only the machine gets the socket. Each attempt uses
# its own volume and the same sandbox runtime as a machine on a server.
set -eu
URL=@
SERVICE=@
IMAGE=@

fail() { echo "$*" >&2; exit 1; }

main() {
  name=${LICTORY_MACHINE_CONTAINER:-lictory-machine}
  case "$name" in '' | [!a-z]* | *[!a-z0-9-]*) fail "Invalid machine container name." ;; esac
  [ "${#name}" -le 40 ] || fail "Use at most 40 characters for the container name."
  state=$name-state
  owner=sh.lictory.machine.install
  action=${1:-}
  case "$action" in
    --help) echo "Usage: docker.sh <token> | --update | --remove"; return ;;
    lrt_* | --update | --remove | --stop | --token-stdin) ;;
    *) fail "Use the command from Machines, or specify --update or --remove." ;;
  esac
  docker version >/dev/null 2>&1 || fail "Start Docker and try again."
  service=${LICTORY_MACHINE_SERVICE_IMAGE:-$SERVICE}
  existing=$(docker container inspect -f "{{index .Config.Labels \"$owner\"}}" "$name" 2>/dev/null || true)
  volume=$(docker volume inspect -f "{{index .Labels \"$owner\"}}" "$state" 2>/dev/null || true)
  if [ -z "$existing" ] && docker container inspect "$name" >/dev/null 2>&1; then fail "Another container uses $name."; fi
  if [ -z "$volume" ] && docker volume inspect "$state" >/dev/null 2>&1; then fail "Another volume uses $state."; fi
  for label in "$existing" "$volume"; do
    [ -z "$label" ] || [ "$label" = "$name" ] || fail "Another installation uses $name."
  done
  if [ "$action" = --stop ]; then
    [ "$existing" != "$name" ] || docker stop "$name"
    return
  fi
  if [ "$action" = --remove ]; then
    if [ "$existing" = "$name" ]; then
      service=$(docker inspect -f '{{.Image}}' "$name")
      stop
    fi
    if [ "$volume" = "$name" ]; then
      # Read the id from the state even after a failed update.
      id=$(docker run --rm --network none --mount "type=volume,src=$state,dst=/machine,readonly" \
        --entrypoint node "$service" -p 'require("fs").existsSync("/machine/machine.json") ? require("/machine/machine.json").nodeId : ""')
      if [ -n "$id" ]; then
        for item in $(docker ps -aq --filter "label=sh.lictory.machine.node=$id"); do docker rm -fv "$item"; done
        for item in $(docker network ls -q --filter "label=sh.lictory.machine.node=$id"); do docker network rm "$item"; done
        for kind in node holder; do
          for item in $(docker volume ls -q --filter "label=sh.lictory.machine.$kind=$id"); do docker volume rm "$item"; done
        done
        for item in $(docker image ls --format '{{.Repository}}:{{.Tag}}' --filter "label=sh.lictory.machine.node=$id"); do
          case "$item" in "$name-own:"*) docker image rm "$item" ;; esac
        done
      fi
      docker volume rm "$state"
    fi
    echo "Removed $name. Remove it from Machines in Lictory to revoke its access."
    return
  fi
  engine=${LICTORY_MACHINE_IMAGE:-$IMAGE}
  [ -n "$service" ] || fail "No machine image was configured. Set LICTORY_MACHINE_SERVICE_IMAGE."
  socket=/var/run/docker.sock
  endpoint=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
  case "$endpoint" in
    unix://*) if docker info --format '{{.SecurityOptions}}' | grep -q rootless; then socket=${endpoint#unix://}; fi ;;
    npipe://*) ;;
    *) fail "Choose a local Docker context and try again." ;;
  esac
  url=${LICTORY_MACHINE_URL:-$URL}
  network=${LICTORY_MACHINE_NETWORK:-bridge}
  case "$url" in
    http://localhost* | http://127.0.0.1*)
      if [ "$(uname -s)" = Linux ] && ! docker info --format '{{.OperatingSystem}}' | grep -q 'Docker Desktop'; then
        network=host
      else
        url=$(printf '%s' "$url" | sed -E 's#^http://(localhost|127[.]0[.]0[.]1)(:.*)?$#http://host.docker.internal\2#')
      fi ;;
  esac
  for image in "$service" "$engine"; do
    docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
  done
  if [ "$action" = --update ]; then
    [ "$volume" = "$name" ] || fail "Connect this machine first."
    [ "$existing" != "$name" ] || stop
  else
    [ -z "$existing" ] || fail "$name is already installed. Use --update or --remove."
    docker volume create --label "$owner=$name" "$state" >/dev/null
    if [ "$action" = --token-stdin ]; then
      join
    else
      printf '%s\n' "$action" | join
    fi
  fi
  machine --detach --restart unless-stopped --stop-timeout 130 "$service" start >/dev/null
  echo "Started $name. Check it in Machines or run docker logs $name."
}

stop() {
  docker stop "$name" >/dev/null
  docker rm "$name" >/dev/null
}

machine() {
  docker run --init --name "$name" --label "$owner=$name" --network "$network" \
    --mount "type=bind,src=$socket,dst=/var/run/docker.sock" \
    --mount "type=volume,src=$state,dst=/machine" \
    -e "LICTORY_MACHINE_NAME=${LICTORY_MACHINE_NAME:-$(hostname)}" \
    -e "LICTORY_MACHINE_IMAGE=$engine" -e "LICTORY_MACHINE_PREFIX=$name" \
    -e LICTORY_MACHINE_SLOTS -e LICTORY_MACHINE_MEMORY_MB -e LICTORY_MACHINE_CPUS \
    -e LICTORY_MACHINE_MIN_DISK_MB -e LICTORY_MACHINE_PIDS \
    -e LICTORY_MACHINE_EGRESS -e LICTORY_MACHINE_EGRESS_ALLOW "$@"
}

join() {
  machine --rm -i "$service" connect --url "$url" --token-stdin >/dev/null
}

main "$@"
