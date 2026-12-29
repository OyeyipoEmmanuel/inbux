/**
 * The one start command. The first time it builds everything, makes this copy's own proving
 * keys and secrets, and puts its own contracts on Stellar's test network. After that it only
 * starts the website. Nothing is downloaded from us, and no secret of ours is needed.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dirname;
const at = (...path: string[]) => join(root, ...path);
const windows = process.platform === "win32";

function stop(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}
function run(command: string, args: string[], folder = root) {
  // On Windows npm is a script, which only a shell can start.
  const shell = windows && command === "npm";
  const { status, error } = spawnSync(command, args, { cwd: folder, stdio: "inherit", shell });
  if (error) stop(`Could not start ${command}. Is it installed? See "How to run" in README.md.`);
  if (status !== 0) stop(`This step failed: ${command} ${args.join(" ")}`);
}
let steps = 0;
const step = (text: string) => console.log(`\n${++steps}. ${text}`);

if (Number(process.versions.node.split(".")[0]) < 24) stop(`Inbux needs Node 24 or newer. This is ${process.version}.`);

const prover = at("target/release", windows ? "inbux-prover.exe" : "inbux-prover");
// Built with `stellar contract build`. README.md says how to compare it with the one on Stellar.
const wasm = at("contracts/inbux.wasm");
if (!existsSync(prover)) {
  step("Building the prover (a few minutes, only the first time)");
  run("cargo", ["build", "--release", "--locked", "-p", "inbux-prover"]);
}
if (!existsSync(at("app/node_modules"))) {
  step("Installing the website's libraries");
  run("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], at("app"));
}
// A contract works only with the keys it was made with.
const newKeys = !["pay.key", "own.key", "pay.vk.json", "own.vk.json"].every((name) => existsSync(at("keys/2", name)));
if (newKeys) {
  step("Making proving keys (about 15 seconds)");
  run(prover, ["setup", at("keys/2")]);
}
for (const kind of ["simulated", "gmail"]) {
  if (!newKeys && existsSync(at("deployments/localhost", `${kind}.json`))) continue;
  step(`Putting the contract for ${kind === "gmail" ? "real Gmail" : "practice mode"} on Stellar's test network`);
  run(process.execPath, ["scripts/deploy.ts", kind, wasm], at("app"));
}

step("Starting the website. Stop it with Ctrl+C.");
const env = existsSync(at(".env")) ? [`--env-file=${at(".env")}`] : [];
run(process.execPath, ["--disable-warning=ExperimentalWarning", ...env, "src/main.ts"], at("app"));
