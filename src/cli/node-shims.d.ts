declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}
declare module "node:path" {
  export function resolve(...paths: string[]): string;
  export function dirname(path: string): string;
}
declare const process: { argv: string[]; exitCode?: number; exit(code?: number): never };
