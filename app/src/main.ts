/** Starts everything: the prover, the mailbox and the website. */
import { Keypair } from "@stellar/stellar-sdk";
import { join } from "node:path";
import { Inbux, Sender } from "./contract.ts";
import { readJson, ROOT, secret, type Deployment } from "./files.ts";
import { site } from "./http.ts";
import { mailSettings, sender as mailer, watch } from "./mailbox.ts";
import { Practice } from "./practice.ts";
import { Prover } from "./prover.ts";
import { Service } from "./service.ts";
import { Store } from "./store.ts";

const [MINUTE, DAY] = [60, 24 * 60 * 60];
/** The first is what most people want. In practice mode people should see one pass. */
const DEADLINES = { real: [7, 1, 3, 14, 30, 90].map((n) => n * DAY), practice: [60 * MINUTE, 3 * MINUTE, DAY] };

const missing = () => {
  throw new Error("Run `npm start` in the main folder first");
};
const port = Number(process.env.PORT ?? 4321);
const url = process.env.INBUX_URL || `http://localhost:${port}`;
const { origin, hostname } = new URL(url);
const deployment = (kind: string) => readJson<Deployment>(`deployments/${hostname}/${kind}.json`);
const mail = mailSettings();
const pepper = secret("pepper", missing);
const keypair = Keypair.fromSecret(secret("relayer", missing));
const prover = new Prover();
await prover.ready;
// Nothing works without it. Whatever keeps us running starts both again.
prover.stopped.then(() => {
  console.error("The prover stopped.");
  process.exit(1);
});

const [real, simulated] = [deployment("gmail"), deployment("simulated")];
const sender = new Sender(real.rpc, real.passphrase, keypair);
const store = (d: Deployment) => new Store(join(ROOT, ".secrets", `${d.contract.slice(0, 8)}.db`));

const address = mail?.address ?? "pay@inbux.app";
const realStore = store(real);
const service = new Service({
  inbux: await Inbux.connect(real, keypair, sender), prover, store: realStore, pepper, url: origin, address, deadlines: DEADLINES.real,
  send: mail ? mailer(mail) : async () => {},
});

const practice = new Practice();
const practiceStore = store(simulated);
const practiceService = new Service({
  inbux: await Inbux.connect(simulated, keypair, sender), prover, store: practiceStore, pepper,
  url: `${origin}/practice`, address, deadlines: DEADLINES.practice, send: practice.deliver, lookup: practice.gmail.lookup,
});

for (const s of [service, practiceService]) {
  s.resume().catch(console.error);
  setInterval(() => s.settle().catch(console.error), 15_000).unref();
}
site(
  { service, store: realStore, address, open: !!mail, delay: real.delay },
  { service: practiceService, store: practiceStore, address, open: true, delay: simulated.delay, practice },
  origin,
).listen(port, process.env.HOST, () => console.log(`Inbux is running: ${origin}`));
if (mail) {
  await watch(mail, async (raw) => {
    const request = await service.accept(raw);
    if (typeof request === "string") return console.log("email", request);
    // Remembered now, so the next email need not wait for this one's proof.
    service.handle(request).then((outcome) => console.log("email", outcome), console.error);
  }, () => service.expecting);
}
else console.log("No mailbox set up, so only practice mode works. Fill in .env to read real email.");
