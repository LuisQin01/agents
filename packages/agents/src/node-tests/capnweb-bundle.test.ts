import { build } from "esbuild";
import { describe, expect, it } from "vitest";

describe("Cap'n Web transport", () => {
  it.each(["src/react.tsx", "src/client.ts"])(
    "%s loads capnweb only through a dynamic import",
    async (entry) => {
      // Keep the package external so the metafile exposes the import kind
      // even when it comes from a shared client module.
      const { metafile } = await build({
        entryPoints: [entry],
        bundle: true,
        external: ["capnweb"],
        format: "esm",
        metafile: true,
        platform: "browser",
        write: false
      });
      const imports = Object.values(metafile.outputs)
        .flatMap((output) => output.imports)
        .filter((item) => item.path === "capnweb");

      expect(imports.map((item) => item.kind)).toEqual(["dynamic-import"]);
    }
  );
});
