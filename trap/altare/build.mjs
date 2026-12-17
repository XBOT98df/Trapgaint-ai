import { resolve } from "node:path";

export async function buildLogin(output) {
  const client = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "client.tsx")],
    target: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    // The standalone account page has no Next router. Use native navigation for its links.
    plugins: [
      {
        name: "standalone-links",
        setup(build) {
          build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "anchor", namespace: "account" }));
          build.onLoad({ filter: /.*/, namespace: "account" }, () => ({
            contents: 'export default "a";',
            loader: "js",
          }));
        },
      },
    ],
  });
  if (!client.success) throw new AggregateError(client.logs);
  const js = await client.outputs.find((file) => file.path.endsWith(".js")).text();
  const css = await client.outputs.find((file) => file.path.endsWith(".css")).text();
  const server = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "index.mjs")],
    target: "bun",
    minify: true,
    define: { ACCOUNT_SCRIPT: JSON.stringify(js), ACCOUNT_STYLES: JSON.stringify(css) },
  });
  if (!server.success || server.outputs.length !== 1) throw new AggregateError(server.logs);
  await Bun.write(output, server.outputs[0]);
}

if (import.meta.main) await buildLogin(resolve(import.meta.dir, "../build/index.js"));
