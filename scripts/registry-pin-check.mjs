#!/usr/bin/env node
// Compares package.json version, the pushed vX.Y.Z tag, and the Paseo Registry pin.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createKeepAliveAgent, requestHttps } from "./lib/https-json.mjs";

const REGISTRY_ORIGIN = "https://plugins.paseo.sh";
const REGISTRY_PLUGIN_ID = "codevai-cc/quick-tools";
const EXIT_PIN_LAG = 2;

function fail(message, exitCode = 1) {
  console.error(`registry:check: ${message}`);
  process.exit(exitCode);
}

function git(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch (error) {
    return fail(
      `git ${args.join(" ")} failed: ${error.stderr?.toString().trim() ?? error.message}`,
    );
  }
}

function normalizeRemote(url) {
  return url
    .replace(/^git@([^:]+):/, "https://$1/")
    .replace(/\.git$/, "")
    .toLowerCase();
}

function short(sha) {
  return sha.slice(0, 7);
}

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const tag = `v${pkg.version}`;

const tagRefs = new Map(
  git(["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha, ref] = line.split("\t");
      return [ref, sha];
    }),
);
const tagCommit = tagRefs.get(`refs/tags/${tag}^{}`) ?? tagRefs.get(`refs/tags/${tag}`);
if (!tagCommit) fail(`tag ${tag} is not pushed to origin (run: git push origin ${tag})`);

let registry;
const agent = createKeepAliveAgent();
try {
  const res = await requestHttps(`${REGISTRY_ORIGIN}/plugins/${REGISTRY_PLUGIN_ID}.json`, {
    agent,
    headers: { Accept: "application/json", "User-Agent": "paseo-quick-tools-registry-check" },
  });
  if (!res.ok) fail(`registry returned HTTP ${res.status} for ${REGISTRY_PLUGIN_ID}`);
  registry = JSON.parse(res.text);
} catch (error) {
  fail(`cannot reach registry ${REGISTRY_ORIGIN}: ${error.message}`);
} finally {
  agent.destroy();
}

const pinned = registry?.artifact?.commit;
if (!pinned)
  fail(`registry entry has no artifact.commit (got ${JSON.stringify(registry?.artifact)})`);

console.log(`package.json   ${pkg.version}`);
console.log(`${tag.padEnd(14)} ${short(tagCommit)}  (origin)`);
console.log(
  `${"registry".padEnd(14)} ${short(pinned)}  (kind=${registry.artifact.kind}, updated ${registry.updatedAt})`,
);

const origin = normalizeRemote(git(["remote", "get-url", "origin"]));
const pinnedRemote = normalizeRemote(registry.artifact.remote ?? "");
if (pinnedRemote && pinnedRemote !== origin) {
  fail(`registry pins ${registry.artifact.remote} but origin is ${origin}`);
}

if (pinned !== tagCommit) {
  fail(
    `registry pin ${short(pinned)} does not match ${tag} ${short(tagCommit)}; run 'npm run registry:sync -- --tag ${tag}' or request a re-pin in getpaseo/plugins with ref ${tag} (RELEASING.md §5)`,
    EXIT_PIN_LAG,
  );
}

console.log(`OK: registry pin matches ${tag}`);
