/** The one Node function tests need for fixtures; Node's full types stay out of shared code. */
declare module "node:fs" {
  export function readFileSync(path: URL): Uint8Array<ArrayBuffer>;
}
