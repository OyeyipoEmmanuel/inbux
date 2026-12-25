/** Starts everything: the prover, the mailbox and the website's API. */
import { Keypair } from "@stellar/stellar-sdk";
import { join } from "node:path";
import { Inbux } from "./contract.ts";
import { readJson, ROOT, secret, type Deployment } from "./files.ts";
import { api } from "./http.ts";
import { mailSettings, sender, watch } from "./mailbox.ts";
import { Prover } from "./prover.ts";
import { Service } from "./service.ts";
import { Store } from "./store.ts";

const missing = () => {
  throw new Error("Run `npm run deploy` first");
};
const port = Number(process.env.PORT ?? 8080);
const deployment = readJson<Deployment>(process.env.INBUX_DEPLOYMENT ?? "deployments/gmail.json");
const mail = mailSettings();
const store = new Store(join(ROOT, ".secrets/inbux.db"));
const prover = new Prover();
await prover.ready;

const address = mail?.address ?? "pay@inbux.app";
const service = new Service({
  inbux: await Inbux.connect(deployment, Keypair.fromSecret(secret("relayer", missing))),
  prover,
  store,
  pepper: secret("pepper", missing),
  url: process.env.INBUX_URL ?? `http://localhost:${port}`,
  address,
  send: mail ? sender(mail) : async (l) => console.log(`no mailbox set up; would send "${l.subject}"`),
});
setInterval(() => service.settle().catch(console.error), 30_000).unref();
api(service, store, address).listen(port, () => console.log(`listening on http://localhost:${port}`));
if (mail) await watch(mail, async (raw) => console.log("email", await service.receive(raw)));
else console.log("No mailbox set up. Fill in .env to read real email.");
