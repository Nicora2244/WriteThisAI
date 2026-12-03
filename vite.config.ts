import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so the built site works from any sub-path
  // (e.g. https://<user>.github.io/<repo>/) as well as from the root.
  base: './',
  // transformers.js ships its own WASM/ONNX loaders; pre-bundling breaks them.
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022' },
});
