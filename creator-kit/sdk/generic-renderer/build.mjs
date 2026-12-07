// npm install && npm run build → app/src/renderer/stage/generic/kei-generic-stage.js (readable, with a source map).
import { build } from "esbuild";
await build({
    entryPoints: ["src/index.js"], bundle: true, format: "esm", target: "chrome130", minifySyntax: true,
    outfile: "../../app/src/renderer/stage/generic/kei-generic-stage.js", sourcemap: "linked", legalComments: "eof",
    banner: { js: "// Kei generic renderer. Source: sdk/generic-renderer/src (npm run build). three r184, @pixiv/three-vrm 3.5.4." },
});
