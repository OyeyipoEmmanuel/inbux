/**
 * Uses the website like a person would, in a real Chrome with a virtual fingerprint reader:
 * practice mode from opening an account to cancelling a thief's recovery.
 * Start the server first. Usage: node scripts/website-flow.ts [folder for screenshots] [part]
 * The parts are pages, pay, deal and follow. They can run at the same time; without one, all run in turn.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const base = process.env.INBUX_URL ?? "http://localhost:4321";
const [folder, part] = process.argv.slice(2);
const runs = (name: "pages" | "pay" | "deal" | "follow") => !part || part === name;
if (folder) mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const problems: string[] = [];
page.on("console", (m) => m.type() === "error" && !m.text().includes("status of 400") && problems.push(m.text()));
page.on("pageerror", (e) => problems.push(String(e)));
// Proofs wait in line on a small server.
page.setDefaultTimeout(180_000);

const devtools = await page.context().newCDPSession(page);
await devtools.send("WebAuthn.enable");
const reader = {
  protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
} as const;
const { authenticatorId } = await devtools.send("WebAuthn.addVirtualAuthenticator", { options: reader });
const finger = (isUserVerified: boolean) => devtools.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });

const started = Date.now();
const done = async (text: string, name?: string) => {
  console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s  ${text}`);
  if (folder && name) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: true });
};
const button = (name: string | RegExp) => page.getByRole("button", { name });
const heading = (name: string | RegExp) => page.getByRole("heading", { name }).first().waitFor();
const send = () => button("Send").click();

/** Nothing may stick out of a phone's screen. */
const phone = async (path: string, name: string, title: RegExp) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + path);
  await heading(title);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} is too wide for a phone`);
  const outside = await page.evaluate(() => [...document.querySelectorAll("h1, h2")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.left < 0 || r.right > innerWidth;
  }).map((e) => e.textContent));
  assert.deepEqual(outside, [], "titles outside the screen");
  await done(`${path} fits a phone`, `phone-${name}`);
  await page.setViewportSize({ width: 1280, height: 900 });
};

try {
  if (runs("pages")) {
    await page.goto(base);
    await heading("Send money from your Gmail");
    // The page sends one email by itself, then the visitor sends another.
    await page.getByText("joanne@gmail.com got $20").waitFor();
    await button("Send again").waitFor();
    await page.getByLabel("Amount in dollars").fill("35");
    await page.getByLabel("Gmail name").fill("ada");
    await button("Send again").click();
    await page.getByText("ada@gmail.com got $35").waitFor();
    // The other way to pay, which locks the money first.
    await button("Pay when it’s done").click();
    await page.locator(".slip.out", { hasText: "logo" }).waitFor();
    await done("home page", "1-home");

    await phone("/", "home", /^Send money/);
    // The real-email pages, as they are once a mailbox is connected.
    // Some computers call themselves a phone. Gmail must open on them too.
    await devtools.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15" });
    await page.route("**/api/config", (r) => r.fulfill({ json: { address: "pay@inbux.app", open: true, delay: 604800, deadline: 604800, examples: {} } }));
    await page.goto(`${base}/open`);
    await page.getByLabel("Your Gmail address").fill("not an address");
    await button("Create my passkey").click();
    await page.getByText("Please enter a Gmail address").waitFor();
    await page.getByLabel("Your Gmail address").fill("maria@gmail.com");
    await button("Create my passkey").click();
    await heading("Now send one email");
    await page.evaluate(() => { window.open = (url) => ((window.name = String(url)), null); });
    await button("Write it in Gmail").click();
    await heading("Waiting for your email");
    const url = new URL(await page.evaluate(() => window.name));
    assert.equal(url.origin + url.pathname, "https://mail.google.com/mail/");
    assert.equal(url.searchParams.get("to"), "pay@inbux.app");
    assert.match(url.searchParams.get("su")!, /^open account [0-9a-f]{32}$/);
    await done("real email: Gmail opens with the email written", "13-real-open");
    await page.unroute("**/api/config");
  }

  if (runs("pay") || runs("deal") || runs("follow")) {
    await page.goto(`${base}/practice`);
    await done("practice page", "2-practice");
    await page.getByRole("link", { name: "Open a practice account" }).click();
    await button("Create my passkey").click();
    await heading("Now send one email");
    assert.match(await page.getByLabel("Subject").inputValue(), /^open account [0-9a-f]{32}$/);
    await done("passkey made, email ready", "3-open");
    await send();
    await heading("We got your email");
    await done("the page noticed the email", "4-working");
    await heading("Your account is open");
    await page.waitForTimeout(900);
    await done("account opened", "4-opened");
    await button("See my account").click();
    await heading("Balance $50");
    await done("signed in: $50");
    await button("Add $50").click();
    await heading("Balance $100");
    await done("added money: $100");
  }

  if (runs("pay")) {
    await page.getByLabel("Dollars").fill("20");
    await page.getByLabel("To", { exact: true }).fill("joanne.practice@gmail.com");
    await done("account page", "5-account");
    await button("Put it in the mailbox").click();
    await heading("Waiting for your email");
    await send();
    await heading("We got your email");
    await done("the account page follows the payment", "5-following");
    await page.getByRole("link", { name: "Approve" }).click();
    await heading("Send $20?");
    await done("approve page", "6-approve");

    await finger(false);
    await button("Approve with my passkey").click();
    await page.getByText("The fingerprint prompt was closed").waitFor();
    await done("wrong finger: nothing sent");
    await finger(true);
    await button("Approve with my passkey").click();
    await heading("Sending…");
    await done("sending", "7-sending");
    await heading("$20 sent");
    await page.waitForTimeout(400);
    await done(`paid: ${await page.getByRole("link", { name: "See it on Stellar" }).getAttribute("href")}`, "8-paid");

    for (const [name, reason, shot] of [
      ["Ask for 100 times more", "The email says something else", "9-cheat-amount"],
      ["Send it to a thief", "The email says something else", "10-cheat-thief"],
      ["Pay it twice", "This email was already used", "11-cheat-twice"],
    ] as const) {
      await button(name).click();
      await page.getByText(reason).waitFor();
      await button(name).waitFor();
      await page.waitForTimeout(300);
      await done(`${name}: refused, ${await page.getByRole("link", { name: "See the refusal" }).getAttribute("href")}`, shot);
      // The two reasons that read the same must come from two different tries.
      await page.evaluate(() => document.querySelector("[aria-live=polite]:not(h1)")?.replaceChildren());
    }

    await page.getByRole("link", { name: "My account" }).click();
    await heading("Balance $80");
    await button("Take back").click();
    await heading("Balance $100");
    await page.getByText("You took it back").waitFor();
    await done("money taken back: $100", "12-account");
  }

  if (runs("deal")) {
    const before = Number((await page.locator(".balance").getAttribute("aria-label"))!.split("$")[1]);
    await button("Pay when it’s done").click();
    await page.getByLabel("Dollars").fill("40");
    await page.getByLabel("What for").fill("Logo design");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("[name=to]")!.value.startsWith("joanne"));
    const deadline = page.getByLabel("Deadline");
    const local = (ms: number) => page.evaluate((t) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16), ms);
    await deadline.fill(await local(Date.now() - 3_600_000));
    await button("Put it in the mailbox").click();
    await page.getByText("Pick a deadline that is still ahead.").waitFor();
    const due = new Date(Date.now() + 3 * 86_400_000).setSeconds(0, 0);
    await deadline.fill(await local(due));
    await done("a deal, ready to write", "20-deal-form");
    await button("Put it in the mailbox").click();
    assert.match(await page.getByLabel("Subject").inputValue(), /^Hold \$40 for joanne[0-9a-f]+@gmail\.com: Logo design$/);
    await send();
    await heading("Approve $40");
    // The deadline came along, also to a page that never saw the form.
    assert.equal(await deadline.inputValue(), await local(due));
    await page.reload();
    await heading("Approve $40");
    assert.equal(await deadline.inputValue(), await local(due));
    await done("ready to approve, with the deadline from the form", "21-deal-approve");
    await button("Approve with my passkey").click();
    await heading("$40 is held for joanne");
    await heading(`Balance $${before - 40}`);
    await page.waitForTimeout(900);
    await done("the money is locked", "22-deal-held");
    await page.getByRole("link", { name: "See the deal" }).first().click();
    await page.getByText("No reply that says").waitFor();
    const day = await page.evaluate((t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short" }), due);
    await page.locator(".lines").getByText(day).waitFor();
    await done("the deal's page", "23-deal");

    await button("Give more time").click();
    const later = due + 2 * 86_400_000;
    await page.getByLabel("New deadline").fill(await local(due - 86_400_000));
    await button("Approve the new deadline").click();
    await page.getByText("Pick a later deadline than the one you have.").waitFor();
    await page.getByLabel("New deadline").fill(await local(later));
    await done("asking for more time", "23-deal-more");
    await button("Approve the new deadline").click();
    await page.getByText("More time given").waitFor();
    await page.getByText("The new deadline is saved.").waitFor();
    await page.getByLabel("New deadline").waitFor({ state: "detached", timeout: 10_000 });
    const newDay = await page.evaluate((t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short" }), later);
    await page.locator(".lines").getByText(newDay).waitFor();
    await done(`more time given: ${await page.getByRole("link", { name: "See the transaction" }).last().getAttribute("href")}`, "23-deal-later");

    for (const [name, reason, shot] of [
      ["Reply as a stranger", "not from the person the money is held for", "24-deal-stranger"],
      ["Use Joanne’s reply to another email", "not a reply to the one that made the deal", "25-deal-elsewhere"],
    ] as const) {
      await button(name).click();
      await page.getByText(reason).waitFor();
      await button(name).waitFor();
      await done(`${name}: refused, ${await page.getByRole("link", { name: "See the refusal" }).getAttribute("href")}`, shot);
    }

    await button("Reply “Done” as Joanne").click();
    await heading("Is it what you asked for?");
    await page.waitForTimeout(500);
    await done("Joanne delivered by reply", "26-deal-delivered");
    await button("Pay $40").click();
    await heading("$40 paid to joanne");
    await page.waitForTimeout(900);
    await done(`paid: ${await page.getByRole("link", { name: "See the transaction" }).last().getAttribute("href")}`, "27-deal-paid");
    await phone(new URL(page.url()).pathname, "deal", /paid to joanne/);
    await phone("/practice/account", "account-deals", /^Balance/);
  }

  if (runs("follow")) {
    // The same without leaving the account page, which keeps itself up to date.
    await page.getByLabel("Dollars").fill("5");
    await page.getByLabel("To", { exact: true }).fill("joanne.practice@gmail.com");
    await button("Put it in the mailbox").click();
    await send();
    await heading("Approve $5");
    await done("ready to approve on the account page", "13-approve-here");
    await button("Approve with my passkey").click();
    await heading("$5 sent");
    await heading("Balance $95");
    await page.waitForTimeout(900);
    await done("paid from the account page, new balance shown: $95", "13-sent-here");
    await button("Send another").click();
    await page.getByLabel("Dollars").waitFor();

    // Someone in this Gmail asks for a new passkey, and the current one cancels it.
    await page.goto(`${base}/practice/recover`);
    await heading("Lost your passkey?");
    await page.getByText("takes over after 2 minutes").waitFor();
    await done("recovery page", "14-recover");
    await button("Create a new passkey").click();
    await heading("Now send one email");
    await send();
    await heading("Your new passkey is waiting");
    await done("new passkey is waiting", "15-waiting");
    await page.goto(`${base}/practice/account`);
    await heading("Someone asked to replace your passkey");
    await done("the owner is warned", "16-warning");
    await button("Cancel it").click();
    await page.getByRole("heading", { name: "Someone asked to replace" }).waitFor({ state: "detached" });
    await done("cancelled");
    await phone("/practice/account", "account", /^Balance/);
  }
  assert.deepEqual(problems, []);
  console.log("everything worked");
} catch (e) {
  if (folder) await page.screenshot({ path: join(folder, "failed.png"), fullPage: true });
  console.error("browser problems:", problems);
  throw e;
} finally {
  await browser.close();
}
