import { defineConfig } from "vite";
import path from "node:path";

const isPureEdition = process.env.VITE_EDITION === "pure";

const rollupInputs: Record<string, string> = {
  main: path.resolve(__dirname, "src-ui/index.html"),
  menu: path.resolve(__dirname, "src-ui/menu.html"),
};

if (!isPureEdition) {
  rollupInputs.drop = path.resolve(__dirname, "src-ui/drop.html");
}

export default defineConfig({
  root: path.resolve(__dirname, "src-ui"),
  publicDir: path.resolve(__dirname, "src-ui/public"),
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1421,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, "src-ui/dist"),
    emptyOutDir: true,
    target: ["es2022", "chrome110"],
    rollupOptions: {
      input: rollupInputs,
    },
  },
});
