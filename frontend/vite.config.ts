import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// COOP/COEP let the Zama SDK run FHE encryption multithreaded (SharedArrayBuffer).
// "credentialless" keeps third-party wallet icons loading; browsers that don't support it
// fall back to single-threaded encryption, which still works.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

export default defineConfig({
  plugins: [react()],
  server: { headers: isolation },
  preview: { headers: isolation },
});
