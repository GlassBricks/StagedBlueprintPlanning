declare module "factorio-test-cli/factorio-process.js" {
  export function autoDetectFactorioPath(): string
  export function getFactorioVersion(factorioPath: string): Promise<string>
  export function getHeadlessSavePath(): string
}

declare module "factorio-test-cli/factorio-setup.js" {
  export function readDataPath(): string
}
