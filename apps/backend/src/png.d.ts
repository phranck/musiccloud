/** tsup inlines the first-party wordmark with esbuild's binary loader. */
declare module "*.png" {
  const bytes: Uint8Array;
  export default bytes;
}
