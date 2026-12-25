/**
 * Practice mode: a mailbox on the website that stands in for Gmail, for people who do not
 * want to use their own. It has its own contract, which accepts only our stand-in's
 * signature. Passkeys, proofs and Stellar are the same as in the real thing.
 */
import type { Letter } from "./letters.ts";
import { Expiring } from "./session.ts";
import { SimulatedGmail } from "./simulated.ts";

interface Received {
  to: string;
  subject: string;
  time: number;
  parts: Letter["parts"];
}

export class Practice {
  readonly gmail = new SimulatedGmail();
  private letters = new Expiring<Received[]>(24 * 60 * 60 * 1000);

  /** A mailbox is named by a random number that only its visitor knows. */
  addresses(box: string) {
    return { you: `you${box}@gmail.com`, friend: `joanne${box}@gmail.com` };
  }
  deliver = async ({ to, subject, parts }: Letter) => {
    this.letters.set(to, [...(this.letters.get(to) ?? []), { to, subject, parts, time: Date.now() }].slice(-30));
  };
  write(box: string, subject: string): Buffer {
    return this.gmail.send(`You <${this.addresses(box).you}>`, subject).raw;
  }
  read(box: string): Received[] {
    const { you, friend } = this.addresses(box);
    return [you, friend].flatMap((a) => this.letters.get(a) ?? []).sort((a, b) => b.time - a.time);
  }
}
