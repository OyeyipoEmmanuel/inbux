# Inbux

**Send money from your Gmail.** Paying someone in digital dollars normally means a wallet app, 12 secret words and a 56-character address, for both people. With Inbux, Maria emails `Send $20 to joanne@gmail.com`, approves with her fingerprint, and Joanne has the money, even if she has never heard of us.

**[Watch the demo](https://youtu.be/Fcg3OIcHK6Y)** (3 min 36 s): a whole deal, start to finish, and two tries at cheating it that Stellar refuses.

**Try it now: [useinbux.vercel.app](https://useinbux.vercel.app)** (Stellar testnet, test dollars). No Gmail, or rather not use yours? [Practice mode](https://useinbux.vercel.app/practice) has a stand-in mailbox.

![The Inbux home page: an email that reads "Send $20 to joanne@gmail.com" and its receipt](docs/home.png)

**Not sure they will do the work? Make a deal.** Maria emails `Hold $200 for joanne@gmail.com: logo`. The money is locked on Stellar. Joanne delivers by replying to that email with the word Done, and Maria pays with one fingerprint. No escrow company, and no contract to sign.

A Soroban contract holds the money and checks two things itself before any of it moves:

1. **Gmail's own signature** on the email (DKIM, RSA-2048). Nobody can change a word of it.
2. **The owner's passkey** (fingerprint, face or device PIN), for that exact email, whatever the amount.

A zero-knowledge proof keeps both email addresses off the chain. Our server can refuse to help, but it cannot move anyone's money.

## See it for yourself in two minutes

1. Open [practice mode](https://useinbux.vercel.app/practice) and press **Open a practice account**. Save the passkey, then press **Send** in the mailbox. You get $50.
2. Send $20 to any Gmail address. Approve it with your passkey.
3. Press **See the receipt**, then **Try to cheat**. We change your payment and really send it to Stellar. The contract refuses it, with a link to prove it.
4. Back in your account, choose **Pay when it's done** and make a deal. The practice mailbox lets you answer as Joanne, too. On the deal's page, try to deliver with a stranger's reply, or with Joanne's reply to another email.

Making the private proof takes about 20 seconds on our small server. Once you approve, a payment usually settles in about 5 seconds.

| The money moves | The forgery does not |
|---|---|
| ![A $20 payment with a green check and the new balance](docs/paid.png) | ![A payment changed to $2,000, marked Refused by Stellar](docs/refused.png) |

## Proof on Stellar testnet

| What | Where |
|---|---|
| Contract for real Gmail | [`CCHFBQFXSCXD6WQ4K4QTG4WROD7X4OTP24IYZBPV6KOOBG7I6475IQA3`](https://stellar.expert/explorer/testnet/contract/CCHFBQFXSCXD6WQ4K4QTG4WROD7X4OTP24IYZBPV6KOOBG7I6475IQA3) |
| Contract for practice mode (same code, accepts only our stand-in's signature) | [`CA5T2XKFFSEX4BGIF4O64PIV6RGD5V3TVJSKIWVXNG5GJVB3GXYNTK5W`](https://stellar.expert/explorer/testnet/contract/CA5T2XKFFSEX4BGIF4O64PIV6RGD5V3TVJSKIWVXNG5GJVB3GXYNTK5W) |
| An account opened by a **real Gmail message** | [`5a7a8339…4ae82`](https://stellar.expert/explorer/testnet/tx/5a7a83397c41a5069808bd3aed0e0c7c99a65ef0bdae45ed95a73de47ef4ae82) |
| **A real deal between two Gmail accounts:** $20 locked by email | [`5ca0066e…938e5`](https://stellar.expert/explorer/testnet/tx/5ca0066e3cbedfb388704f47c206b928876877bc5b7242e5ad1f2c295b5938e5) |
| …the payer gives more time | [`9927839e…e84b1`](https://stellar.expert/explorer/testnet/tx/9927839edbabd09f2a63053366862af190b168747a844ab3b2af66e04bde84b1) |
| …delivered by a **real Gmail reply** that says Done | [`7f268744…703d8`](https://stellar.expert/explorer/testnet/tx/7f268744b31c0b1d7ed066415a35a06dc5e022b28d6ba192ab556bae96f703d8) |
| …paid with a real passkey | [`f501b56e…f0f18`](https://stellar.expert/explorer/testnet/tx/f501b56ee5a97e4b077798161ce835956e4d12f4a406d48ddf4a93a249ef0f18) |
| Refused: a payment changed to 100 times more | [`1bcd3527…5dc03`](https://stellar.expert/explorer/testnet/tx/1bcd3527bc53d099c9b721dc052ab553876f885053e0519b279753da4925dc03) |
| Refused: a stranger replies Done | [`b72f661b…b3fa5`](https://stellar.expert/explorer/testnet/tx/b72f661bf9fc2a1b1a8cf05f7547606f1990dcf25e450fc15f302c3c16bb3fa5) |
| Refused: a real reply, but to another email | [`f10e0869…ef2b9`](https://stellar.expert/explorer/testnet/tx/f10e08692f1338f793b042ae2e3c738a8f97b355d8ab76ef2ff4918c4a8ef2b9) |
| Refused: a thief inside Maria's Gmail, with their own fingerprint | [`3ce3ed7a…b6598`](https://stellar.expert/explorer/testnet/tx/3ce3ed7ac2500ca33f8ab9e803f3221b5c55eb4c49c6efdef3f744e976eb6598) |

The first three refusals ran on the practice contract above. The last one ran on an earlier copy, with a simulated Gmail and simulated phones. All steps of that run are in [first-payment.json](deployments/first-payment.json).

## How to run

One command. It needs only [Docker](https://docs.docker.com/get-docker/):

```
docker compose up
```

Or, with [Node 24+](https://nodejs.org) and [Rust](https://rustup.rs):

```
npm start
```

Then open **http://localhost:4321/practice**. The first start takes several minutes: it builds the prover, makes your copy's own keys, and puts your copy's own contracts on Stellar's test network. You need no account, key or password. Later starts take seconds.

To read real email too, copy `.env.example` to `.env` and fill in a Gmail address with an [app password](https://support.google.com/accounts/answer/185833).

If Stellar resets its test network, delete `deployments/localhost` (with Docker: `docker compose down -v`) and start again.

### Tests

| Command | What it checks |
|---|---|
| `cargo test --release` | The contract and the proofs: forged amounts, wrong passkeys, replays, late emails, recovery, and every way we found to cheat in a deal |
| `npm --prefix app test` | Email reading, sign-in, and hostile requests to the server |
| `cd app && npm ci && npm run website-flow` | The whole website in a real Chrome with a virtual fingerprint reader. Needs the site running and Chrome installed |

`npm test` runs the first two, once `npm start` has installed the libraries.

## How it works

```mermaid
sequenceDiagram
    actor Maria
    participant Gmail
    participant Server as Inbux server
    participant Contract as Contract on Stellar
    Maria->>Gmail: "Send $20 to joanne@gmail.com"
    Gmail->>Server: The email, signed by Gmail (DKIM)
    Server->>Server: Make a private proof
    Server->>Maria: Link to approve
    Maria->>Server: Passkey signature over this exact email
    Server->>Contract: Gmail's signature + proof + passkey signature
    Contract->>Contract: Check all three, and that the email is unused
    Contract->>Contract: Move $20 from Maria to Joanne
    Server->>Maria: "Sent"
    Server->>Joanne: "You have $20"
```

**Checking Gmail.** Gmail signs the headers of every email it sends. The contract verifies that RSA-2048 signature itself, against Gmail's public key. A new Gmail key starts working only after a public 7-day wait.

**Hiding the addresses.** The contract needs the addresses to be right, but should not publish them. A Groth16 proof over BLS12-381 shows that the hidden first part of the signed header names these two account ids and this amount. The contract hashes the public rest itself. Only the ids and the amount are public.

**The passkey.** Its signature (secp256r1) covers the network, the contract, the action, this email's hash and a time limit. An approval cannot be used for anything else.

**Joanne has no account yet?** The money waits in the contract under her id. She collects it by opening an account. Until then Maria can take it back.

**Lost your phone?** Make a new passkey and send one email. It takes over after 7 days, and the old passkey can cancel it until then.

**If we disappear.** [`npm run rescue`](app/scripts/rescue.ts) moves your money to any Stellar wallet with your Gmail and your recovery code, and none of our servers. For an account on the live site, take a fresh copy of this repository, put the four files from [the keys release](https://github.com/OyeyipoEmmanuel/inbux/releases/tag/keys-2) in `keys/2/`, and run `npm start` once to build everything. For an account on your own copy, use the keys it already has and set `INBUX_DEPLOYMENT=deployments/localhost/gmail.json`.

### Why Stellar

- The contract can check an RSA signature, a BLS12-381 proof and a passkey **in one ordinary transaction**. The last two use Stellar's built-in BLS12-381 and secp256r1 functions; the RSA check is our own code.
- Fees are small enough for us to pay them. A payment uses about 0.09 XLM of resources on testnet, at most.
- Dollars already live there. The contract works with any 7-decimal Stellar asset, and can pay out to any Stellar address.

## How a deal works

| What happens | What the contract does |
|---|---|
| Maria's email and passkey | Locks the money for Joanne until a deadline Maria picks (90 days at most) |
| Joanne needs longer | Maria can move the deadline later with her passkey, until it passes. Never earlier |
| Nothing arrives by the deadline | The money goes back to Maria |
| Joanne replies in time | Maria has 7 days to look (2 minutes in practice mode) |
| Maria approves | Joanne is paid at once |
| Maria says nothing | Joanne is paid after those 7 days |
| Maria objects | The money stays locked until she pays or Joanne gives it back |

When time runs out, anyone may ask the contract to carry on. Our server does it, but nobody depends on us for it.

**How a reply counts as a delivery.** Gmail also signs the list of earlier emails that a reply belongs to. The contract keeps the id of the email that made the deal, and looks for exactly that id in the signed list. A proof shows that the hidden sender is the person the money is held for. So a stranger's reply is refused, and so is Joanne's own reply to any other email.

**What it cannot know.** The contract sees that a reply came, not what it says or whether the work is good. Our server checks the word Done, and that the text is what Gmail signed. Maria's 7 days are there for the rest.

## How people cash out

**Today, on testnet:** put a Stellar address in the subject instead of a Gmail (`Send $20 to G...`) and approve. The money leaves Inbux for that wallet. The contract does this itself, so there is nobody to ask.

**With real money, not built yet:**

1. **Hold USDC.** The contract already works with any 7-decimal Stellar asset, and [Circle issues USDC on Stellar](https://developers.circle.com/stablecoins/usdc-contract-addresses). People could then move it to a wallet or an exchange and sell it there.
2. **A Withdraw button.** Stellar has [anchors](https://developers.stellar.org/docs/learn/fundamentals/anchors): companies that swap digital dollars for local money, many through one shared standard, [SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md). [MoneyGram](https://developer.moneygram.com/moneygram-developer/docs/integrate-moneygram-ramps) does it too. The anchor pays out and does its own identity checks, so Joanne would never need an exchange.

Before that: an audit, a public ceremony for the proving keys, and an agreement with an anchor.

## What is in this repository

| Folder | What | Language |
|---|---|---|
| [contracts/inbux](contracts/inbux/src) | The contract: accounts, payments, deals, gifts, recovery, and the RSA, proof and passkey checks | Rust, `no_std` |
| [prover](prover/src) | The circuit that hides the addresses, and the process that makes proofs | Rust, arkworks |
| [app/src](app/src) | Reads email, checks DKIM, sends transactions, serves the website | TypeScript on Node, no build step |
| [app/web](app/web) | The website | TypeScript, no framework |
| [server](server) | How the live site is hosted and backed up | |

`contracts/inbux.wasm` is the exact file that runs on Stellar. Its SHA-256 is the one the explorer shows for both contracts:

```
c41c61a8f1c903c511ed806dfa4b913f4250bc5a249abda8af6ffca6684bc1e6
```

You can build it yourself with `stellar contract build` (Stellar CLI 30.0.1, Rust 1.100.1). Your file will have another SHA-256, because Rust writes paths of the computer it runs on into it.

## What it does not do yet

- **Testnet only.** The dollars are our own test token, not Circle's USDC. Nobody outside the project has audited the code.
- **Only `@gmail.com` addresses.**
- **The proving keys were made by one person.** Whoever makes them could keep a secret that forges proofs. With it they could claim money that waits for someone without an account, or start a recovery, which the owner can cancel. They could not spend from an open account, because that needs its passkey. Real money needs a ceremony with many people.
- **Our server knows who is who.** It reads the emails sent to it, and holds the secret that turns addresses into ids. If that leaked, privacy would be lost, but not money.
- **Visits are counted** with Vercel Web Analytics. It sets no cookies, and we remove payment ids from the addresses it sees.
- **Amounts are public**, and so are payments between the same two ids.
- **Nobody judges a deal.** If two people never agree, the money stays locked. We chose that over a judge who could be bribed, or us.
- **A deal shows its email's id on the chain**, a random code that only the people in that conversation can recognise. What the deal is for stays off the chain.
- **The rescue tool does not cover deals yet.** Deadlines still work without us, but paying early or objecting needs our website.
- **You trust our website to show what you approve**, as with any web wallet.
- **Someone who controls your Gmail can start a recovery.** You have 7 days to cancel it with your passkey, and we email you a warning.

## Built on, and what came before

[ZK Email](https://github.com/zkemail) showed that DKIM signatures can control money on a blockchain, and its [Email Wallet](https://docs.zk.email/email-wallet/) did it on Ethereum first. Inbux shares that idea and none of its code. What is different here: the contract on Stellar checks Gmail's signature directly instead of inside the proof, every payment also needs a passkey, a reply in the same conversation can complete a deal, and a rescue tool works without us.

[Sendzz](https://sendzz.io) sends USDC to email addresses on Stellar and other chains, through its own app. There the email address says who to pay. In Inbux the email itself is the payment order: you write it in your own Gmail, and the contract checks it.

Also: [arkworks](https://github.com/arkworks-rs), [Soroban SDK](https://github.com/stellar/rs-soroban-sdk), [stellar-sdk](https://github.com/stellar/js-stellar-sdk), [ImapFlow](https://github.com/postalsys/imapflow), [Nodemailer](https://github.com/nodemailer/nodemailer), [GSAP](https://gsap.com), and the fingerprint icon from [Lucide](https://lucide.dev).

Made for Stellar Hacks: Full Orbit, December 2026. All of the code was written during the event.
