import { defineConfig } from 'vite';

const CDN_MAP = {
  'firebase/app': 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js',
  'firebase/auth': 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js',
  'firebase/firestore': 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js',
  'tesseract.js': 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/+esm'
};

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      external: Object.keys(CDN_MAP),
      output: {
        paths: CDN_MAP
      }
    }
  },
  server: {
    port: 5173
  }
});
