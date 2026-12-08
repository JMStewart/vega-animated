# Vega Animated workspace

The [vega-animated package](packages/vega-animated/) contains the Vega transition engine and
its [existing demo](packages/vega-animated/demo/).

From the workspace root, run `pnpm install`, then `pnpm dev` to open the demo.
Run `pnpm dev:playground` to open the [playground](apps/playground/) and edit an animated Vega spec
with a live preview. Run `pnpm build` to build the library, demo, and playground, or `pnpm preview`
to serve the built demo.

See the [package README](packages/vega-animated/README.md) for the API and the
[implementation plan](docs/vega-transitions-plan.md) for the roadmap.

## License

Original project code is [MIT-licensed](LICENSE). The
[library's third-party notices](packages/vega-animated/THIRD_PARTY_NOTICES.txt) cover the
code adapted from Vega. The demo and playground builds include license and notice files
alongside their browser assets.
