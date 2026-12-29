// PR evidence (screenshots, recordings) belongs on the pull request, not in the
// repository. Reject media committed outside the directories that ship it.
import { execFileSync } from "node:child_process";

const media = /\.(png|jpe?g|gif|webp|mp4|mov|webm)$/i;
// Shipped assets live in each workspace's public/static directories, the
// website's file-convention icons, and the websites' dot pictures.
const allowed = [
  /^(apps|packages)\/[^/]+\/(public|static)\//,
  /^apps\/marketing\/src\/app\//,
  /^apps\/marketing\/src\/lib\/card-art\//,
  /^packages\/ui\/src\/dots\//,
  /^tests\//,
  /^\.agents\/skills\//,
];

const offenders = execFileSync("git", ["ls-files"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => media.test(file))
  .filter((file) => !allowed.some((pattern) => pattern.test(file)));

if (offenders.length) {
  console.error(
    "Media files outside the directories that ship them. Attach PR evidence to the pull request instead of committing it:\n" +
      offenders.join("\n"),
  );
  process.exit(1);
}
